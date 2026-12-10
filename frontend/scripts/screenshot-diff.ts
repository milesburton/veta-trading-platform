// Compares PR screenshots with main's and writes the PR comment.
// Usage:
//   node scripts/screenshot-diff.ts diff <beforeDir> <afterDir>   -> JSON list of changes
//   node scripts/screenshot-diff.ts comment <changes.json>        -> Markdown (env: REPO, BASE_SHA, ASSETS_SHA, ASSETS_DIR, RUN_URL)
import fs from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";

export interface ScreenshotChange {
  file: string;
  status: "changed" | "added" | "removed";
  changedPixels: number;
}

// Fewer differing pixels than this is anti-aliasing noise, not a change.
export const NOISE_PIXELS = 50;

export function countChangedPixels(before: Buffer, after: Buffer): number {
  const a = PNG.sync.read(before);
  const b = PNG.sync.read(after);
  if (a.width !== b.width || a.height !== b.height) return Math.max(a.width * a.height, 1);
  let changed = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    if (
      a.data[i] !== b.data[i] ||
      a.data[i + 1] !== b.data[i + 1] ||
      a.data[i + 2] !== b.data[i + 2]
    ) {
      changed++;
    }
  }
  return changed;
}

const pngs = (dir: string): string[] =>
  fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .filter((f) => f.endsWith(".png"))
        .sort()
    : [];

export function diffDirs(beforeDir: string, afterDir: string): ScreenshotChange[] {
  const before = new Set(pngs(beforeDir));
  const after = new Set(pngs(afterDir));
  const files = [...new Set([...before, ...after])].sort();
  return files.flatMap((file): ScreenshotChange[] => {
    if (!before.has(file)) return [{ file, status: "added", changedPixels: 0 }];
    if (!after.has(file)) return [{ file, status: "removed", changedPixels: 0 }];
    const changedPixels = countChangedPixels(
      fs.readFileSync(path.join(beforeDir, file)),
      fs.readFileSync(path.join(afterDir, file))
    );
    return changedPixels > NOISE_PIXELS ? [{ file, status: "changed", changedPixels }] : [];
  });
}

export interface CommentContext {
  repo: string;
  baseSha: string;
  assetsSha: string | null;
  assetsDir: string;
  runUrl: string;
}

const raw = (repo: string, ref: string, file: string) =>
  `https://raw.githubusercontent.com/${repo}/${ref}/${file}`;

export function buildComment(changes: readonly ScreenshotChange[], ctx: CommentContext): string {
  const header = ["<!-- pr-screenshots-bot -->", "## 📸 UI screenshots", ""];
  const footer = ["", `<sub>Generated from screenshots.spec.ts · [run](${ctx.runUrl})</sub>`];
  if (changes.length === 0) {
    return [...header, "_No visible change against `main`._", ...footer].join("\n");
  }
  const intro = `**${changes.length} screenshot(s) differ from \`main\`.**`;
  if (!ctx.assetsSha) {
    const list = changes.map((c) => `- \`${c.file}\` (${c.status})`);
    return [
      ...header,
      intro,
      "",
      "Images could not be published for this run, so they are listed only.",
      "",
      ...list,
      ...footer,
    ].join("\n");
  }
  const img = (url: string) => `<img src="${url}" width="460">`;
  const sections = changes.flatMap((c) => {
    const before =
      c.status === "added"
        ? "_new_"
        : img(raw(ctx.repo, ctx.baseSha, `docs/screenshots/${c.file}`));
    const after =
      c.status === "removed"
        ? "_removed_"
        : img(raw(ctx.repo, ctx.assetsSha!, `${ctx.assetsDir}/${c.file}`));
    const detail =
      c.status === "changed" ? ` (${c.changedPixels.toLocaleString("en-GB")} pixels)` : "";
    return [
      `### \`${c.file}\`${detail}`,
      "",
      "| Before (`main`) | After (this PR) |",
      "| --- | --- |",
      `| ${before} | ${after} |`,
      "",
    ];
  });
  return [...header, intro, "", ...sections, ...footer].join("\n");
}

const [mode, a, b] = process.argv.slice(2);
if (mode === "diff" && a && b) {
  process.stdout.write(JSON.stringify(diffDirs(a, b)));
} else if (mode === "comment" && a) {
  const changes = JSON.parse(fs.readFileSync(a, "utf8")) as ScreenshotChange[];
  process.stdout.write(
    buildComment(changes, {
      repo: process.env.REPO ?? "",
      baseSha: process.env.BASE_SHA ?? "main",
      assetsSha: process.env.ASSETS_SHA || null,
      assetsDir: process.env.ASSETS_DIR ?? "",
      runUrl: process.env.RUN_URL ?? "",
    })
  );
}
