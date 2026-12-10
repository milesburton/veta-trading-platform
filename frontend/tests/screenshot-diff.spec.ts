import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { PNG } from "pngjs";
import { buildComment, diffDirs, NOISE_PIXELS } from "../scripts/screenshot-diff.ts";

function png(changedPixels: number): Buffer {
  const img = new PNG({ width: 20, height: 20 });
  img.data.fill(255);
  for (let p = 0; p < changedPixels; p++) img.data[p * 4] = 0;
  return PNG.sync.write(img);
}

function dirWith(files: Record<string, Buffer>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shots-"));
  for (const [name, data] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), data);
  return dir;
}

const ctx = {
  repo: "o/r",
  baseSha: "base1",
  assetsSha: "assets1",
  assetsDir: "pr-1/screenshots/9",
  runUrl: "https://run",
};

test.describe("screenshot-diff", () => {
  test("ignores noise and reports real, added and removed screenshots", () => {
    const before = dirWith({ "a.png": png(0), "b.png": png(0), "gone.png": png(0) });
    const after = dirWith({ "a.png": png(NOISE_PIXELS), "b.png": png(200), "new.png": png(0) });
    expect(diffDirs(before, after)).toEqual([
      { file: "b.png", status: "changed", changedPixels: 200 },
      { file: "gone.png", status: "removed", changedPixels: 0 },
      { file: "new.png", status: "added", changedPixels: 0 },
    ]);
  });

  test("embeds before and after images inline", () => {
    const body = buildComment([{ file: "b.png", status: "changed", changedPixels: 200 }], ctx);
    expect(body).toContain("https://raw.githubusercontent.com/o/r/base1/docs/screenshots/b.png");
    expect(body).toContain(
      "https://raw.githubusercontent.com/o/r/assets1/pr-1/screenshots/9/b.png"
    );
    expect(body).toContain("<!-- pr-screenshots-bot -->");
  });

  test("falls back to a list when images could not be published", () => {
    const body = buildComment([{ file: "b.png", status: "changed", changedPixels: 200 }], {
      ...ctx,
      assetsSha: null,
    });
    expect(body).not.toContain("<img");
    expect(body).toContain("- `b.png` (changed)");
  });

  test("says so when nothing changed", () => {
    expect(buildComment([], ctx)).toContain("No visible change");
  });
});
