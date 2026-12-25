import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "#veta/test";
import { assertEquals } from "#veta/test-assert";
// fallow-ignore-file unused-file
import {
  _internalForTests,
  createTicketForAlert,
  createTicketForUserReport,
  probeTicketingHealth,
} from "../notifications/ticketing.ts";

const REAL_TOKEN = process.env.GITHUB_TICKETING_TOKEN;
const REAL_REPO = process.env.GITHUB_TICKETING_REPO;
const realFetch = globalThis.fetch;
const VALID_GITHUB_ENV = {
  GITHUB_TICKETING_TOKEN: "ghp_aaaaaaaaaaaaaaaaaaaaaaaaaa",
  GITHUB_TICKETING_REPO: "foo/bar",
} as const;
const CRITICAL_ALERT = {
  severity: "CRITICAL",
  source: "src",
  message: "m",
} as const;

test("probeTicketingHealth reports an invalid credential without exposing it", async () => {
  await withValidGithubEnv(async () => {
    const f = captureFetch(
      () =>
        new Response("bad credentials", {
          status: 401,
          headers: { "x-github-request-id": "safe-request-id" },
        })
    );
    try {
      const health = await probeTicketingHealth();
      assertEquals(health.state, "unauthorised");
      assertEquals(health.healthy, false);
      assertEquals(health.statusCode, 401);
      assertEquals(JSON.stringify(health).includes(VALID_GITHUB_ENV.GITHUB_TICKETING_TOKEN), false);
    } finally {
      f.restore();
    }
  });
});

test("readTokenEnv prefers the mounted secret file", async () => {
  const file = join(await mkdtemp(join(tmpdir(), "ticketing-")), "token");
  await writeFile(file, "ghp_bbbbbbbbbbbbbbbbbbbbbbbbbb\n");
  try {
    await withEnv(
      {
        GITHUB_TICKETING_TOKEN: "ghp_aaaaaaaaaaaaaaaaaaaaaaaaaa",
        GITHUB_TICKETING_TOKEN_FILE: file,
      },
      async () => assertEquals(_internalForTests.readTokenEnv(), "ghp_bbbbbbbbbbbbbbbbbbbbbbbbbb")
    );
  } finally {
    await rm(file);
  }
});

function withEnv<T>(values: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> {
  const prev: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(values)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  return fn().finally(() => {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
}

function captureFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; method: string; body: string | null }[] = [];
  globalThis.fetch = ((url: string, init?: RequestInit) => {
    calls.push({
      url,
      method: init?.method ?? "GET",
      body: (init?.body as string | null) ?? null,
    });
    return Promise.resolve(handler(url, init));
  }) as typeof fetch;
  return {
    calls,
    restore: () => {
      globalThis.fetch = realFetch;
    },
  };
}

function withValidGithubEnv<T>(fn: () => Promise<T>): Promise<T> {
  return withEnv(VALID_GITHUB_ENV, fn);
}

for (const testCase of [
  {
    label: "createTicketForAlert skips non-CRITICAL severities",
    env: VALID_GITHUB_ENV,
    alert: { severity: "WARNING", message: "x" },
    expectedReason: "non-critical",
  },
  {
    label: "createTicketForAlert no-ops when token is missing",
    env: {
      GITHUB_TICKETING_TOKEN: undefined,
      GITHUB_TICKETING_REPO: "foo/bar",
    },
    alert: { severity: "CRITICAL", message: "x" },
    expectedReason: "no-token",
  },
  {
    label: "createTicketForAlert no-ops when repo is missing or invalid",
    env: {
      GITHUB_TICKETING_TOKEN: "ghp_aaaaaaaaaaaaaaaaaaaaaaaaaa",
      GITHUB_TICKETING_REPO: "",
    },
    alert: { severity: "CRITICAL", message: "x" },
    expectedReason: "no-repo",
  },
] as const) {
  test(testCase.label, async () => {
    await withEnv(testCase.env, async () => {
      const f = captureFetch(() => new Response(null, { status: 201 }));
      try {
        const r = await createTicketForAlert(testCase.alert, "u-1");
        assertEquals(r.created, false);
        assertEquals(r.reason, testCase.expectedReason);
        assertEquals(f.calls.length, 0);
      } finally {
        f.restore();
      }
    });
  });
}

test("createTicketForAlert creates an issue on first CRITICAL", async () => {
  await withValidGithubEnv(async () => {
    const f = captureFetch((url) => {
      if (url.includes("/search/issues")) {
        return new Response(JSON.stringify({ items: [] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          number: 99,
          html_url: "https://github.com/foo/bar/issues/99",
        }),
        { status: 201 }
      );
    });
    try {
      const r = await createTicketForAlert(
        {
          severity: "CRITICAL",
          source: "kill-switch",
          message: "fired",
          detail: "all-traders block",
          ts: 1_700_000_000_000,
        },
        "u-99"
      );
      assertEquals(r.created, true);
      assertEquals(r.issueNumber, 99);
      assertEquals(r.url, "https://github.com/foo/bar/issues/99");
      const create = f.calls.find((c) => c.method === "POST");
      assertEquals(create !== undefined, true);
      if (!create) throw new Error("expected POST call");
      if (!create.body) throw new Error("expected POST call body");
      const body = JSON.parse(create.body);
      assertEquals(body.title.startsWith("[CRITICAL]"), true);
      assertEquals(body.title.includes("kill-switch"), true);
      assertEquals(body.labels.includes("prod-issue"), true);
      assertEquals(body.labels.includes("auto-created"), true);
      assertEquals(body.labels.includes("severity:critical"), true);
    } finally {
      f.restore();
    }
  });
});

test("createTicketForAlert dedupes onto a recent open issue", async () => {
  await withValidGithubEnv(async () => {
    const recent = new Date(Date.now() - 60_000).toISOString();
    const f = captureFetch((url) => {
      if (url.includes("/search/issues")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                number: 42,
                html_url: "https://github.com/foo/bar/issues/42",
                state: "open",
                title: "[CRITICAL] kill-switch: fired",
                created_at: recent,
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(null, { status: 201 });
    });
    try {
      const r = await createTicketForAlert(
        { severity: "CRITICAL", source: "kill-switch", message: "fired" },
        "u-99"
      );
      assertEquals(r.created, false);
      assertEquals(r.issueNumber, 42);
      assertEquals(r.reason, "deduped-onto-existing");
      const commentCall = f.calls.find((c) => c.url.includes("/issues/42/comments"));
      assertEquals(commentCall !== undefined, true);
    } finally {
      f.restore();
    }
  });
});

test("createTicketForAlert opens a fresh issue once the prior one was closed", async () => {
  await withValidGithubEnv(async () => {
    const f = captureFetch((url) => {
      if (url.includes("/search/issues")) {
        // GitHub's `is:open` filter means a closed issue never appears
        // here, regardless of how recently it was created or closed.
        return new Response(JSON.stringify({ items: [] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          number: 43,
          html_url: "https://github.com/foo/bar/issues/43",
        }),
        { status: 201 }
      );
    });
    try {
      const r = await createTicketForAlert(
        { severity: "CRITICAL", source: "kill-switch", message: "fired" },
        "u-99"
      );
      assertEquals(r.created, true);
      assertEquals(r.issueNumber, 43);
      assertEquals(r.reason, null);
      const commentCall = f.calls.find((c) => c.url.includes("/comments"));
      assertEquals(commentCall, undefined);
      const search = f.calls.find((c) => c.url.includes("/search/issues"));
      assertEquals(search?.url.includes("is%3Aopen") ?? search?.url.includes("is:open"), true);
    } finally {
      f.restore();
    }
  });
});

test("createTicketForUserReport does not dedupe, every report opens its own issue", async () => {
  await withValidGithubEnv(async () => {
    const f = captureFetch((url) => {
      if (url.includes("/search/issues")) {
        throw new Error("createTicketForUserReport must not search for duplicates");
      }
      return new Response(
        JSON.stringify({ number: 200, html_url: "https://github.com/foo/bar/issues/200" }),
        { status: 201 }
      );
    });
    try {
      const r = await createTicketForUserReport(
        { kind: "bug", title: "Broken", description: "Something is broken here." },
        "u-1",
        "Unit Tester"
      );
      assertEquals(r.created, true);
      assertEquals(r.issueNumber, 200);
    } finally {
      f.restore();
    }
  });
});

test("buildTitle truncates long messages", () => {
  const title = _internalForTests.buildTitle({
    severity: "CRITICAL",
    source: "x",
    message: "a".repeat(500),
  });
  assertEquals(title.length < 200, true);
});

test("buildTitle and buildBody sanitise newlines in messages", () => {
  const title = _internalForTests.buildTitle({
    severity: "CRITICAL",
    source: "src",
    message: "first\nsecond\rthird",
  });
  assertEquals(title.includes("\n"), false);
  assertEquals(title.includes("\r"), false);
});

for (const testCase of [
  {
    label: "readTokenEnv rejects REPLACE_ME placeholder tokens",
    key: "GITHUB_TICKETING_TOKEN",
    value: "ghp_REPLACE_ME_with_real_token_here",
    read: () => _internalForTests.readTokenEnv(),
  },
  {
    label: "readRepoEnv rejects invalid repo formats",
    key: "GITHUB_TICKETING_REPO",
    value: "no-slash-here",
    read: () => _internalForTests.readRepoEnv(),
  },
] as const) {
  test(testCase.label, () => {
    const prev = process.env[testCase.key];
    process.env[testCase.key] = testCase.value;
    try {
      assertEquals(testCase.read(), null);
    } finally {
      if (prev !== undefined) process.env[testCase.key] = prev;
      else delete process.env[testCase.key];
    }
  });
}

test("readRepoEnv defaults to the production repo when unset", () => {
  const prev = process.env.GITHUB_TICKETING_REPO;
  delete process.env["GITHUB_TICKETING_REPO"];
  try {
    assertEquals(_internalForTests.readRepoEnv(), "milesburton/veta-trading-platform");
  } finally {
    if (prev !== undefined) process.env["GITHUB_TICKETING_REPO"] = prev;
    else delete process.env["GITHUB_TICKETING_REPO"];
  }
});

test("buildBody includes Correlation line when runId is provided", () => {
  const body = _internalForTests.buildBody(
    { severity: "CRITICAL", source: "src", message: "m" },
    "u-1",
    "run-abc"
  );
  assertEquals(body.includes("_Correlation: run-abc_"), true);
});

test("buildBody includes Detail block when detail is provided", () => {
  const body = _internalForTests.buildBody(
    {
      severity: "CRITICAL",
      source: "src",
      message: "m",
      detail: "stack trace here",
    },
    "u-1",
    null
  );
  assertEquals(body.includes("**Detail:**"), true);
  assertEquals(body.includes("stack trace here"), true);
});

test("createTicketForUserReport creates a labelled GitHub issue", async () => {
  await withValidGithubEnv(async () => {
    const f = captureFetch(() => {
      return new Response(
        JSON.stringify({
          number: 144,
          html_url: "https://github.com/foo/bar/issues/144",
        }),
        { status: 201 }
      );
    });
    try {
      const r = await createTicketForUserReport(
        {
          kind: "comment",
          title: "Love the new workspace",
          description: "The linked panel workflow feels much clearer now.",
          category: "ui",
          url: "/dashboard",
          userAgent: "UnitTest/1.0",
          ts: 1_700_000_000_000,
        },
        "u-1",
        "Unit Tester"
      );
      assertEquals(r.created, true);
      assertEquals(r.issueNumber, 144);
      const create = f.calls.find((c) => c.method === "POST");
      if (!create?.body) throw new Error("expected issue create body");
      const body = JSON.parse(create.body);
      assertEquals(body.title, "[comment] Love the new workspace");
      assertEquals(body.labels.includes("user-ticket"), true);
      assertEquals(body.labels.includes("type:comment"), true);
      assertEquals(body.labels.includes("category:ui"), true);
      assertEquals(body.body.includes("**Type:** comment"), true);
      assertEquals(body.body.includes("Unit Tester"), true);
    } finally {
      f.restore();
    }
  });
});

test("createTicketForUserReport no-ops when token is missing", async () => {
  await withEnv(
    {
      GITHUB_TICKETING_TOKEN: undefined,
      GITHUB_TICKETING_REPO: "foo/bar",
    },
    async () => {
      const f = captureFetch(() => new Response(null, { status: 201 }));
      try {
        const r = await createTicketForUserReport(
          { kind: "bug", title: "Broken", description: "Something is broken here." },
          "u-1",
          "Unit Tester"
        );
        assertEquals(r.created, false);
        assertEquals(r.reason, "no-token");
        assertEquals(f.calls.length, 0);
      } finally {
        f.restore();
      }
    }
  );
});

function searchHit(number: number, title: string, ageMs = 60_000) {
  return {
    number,
    html_url: `https://github.com/foo/bar/issues/${number}`,
    state: "open",
    title,
    created_at: new Date(Date.now() - ageMs).toISOString(),
  };
}

function githubWith(hits: ReturnType<typeof searchHit>[]) {
  return captureFetch((url) => {
    if (url.includes("/search/issues")) {
      return new Response(JSON.stringify({ items: hits }), { status: 200 });
    }
    if (url.includes("/comments")) return new Response(null, { status: 201 });
    return new Response(
      JSON.stringify({ number: 100, html_url: "https://github.com/foo/bar/issues/100" }),
      { status: 201 }
    );
  });
}

test("createTicketForAlert dedupes onto an open issue however old it is", async () => {
  await withValidGithubEnv(async () => {
    const f = githubWith([searchHit(7, "[CRITICAL] src: m", 3 * 24 * 60 * 60 * 1000)]);
    try {
      const r = await createTicketForAlert(CRITICAL_ALERT, "u-1");
      assertEquals(r.created, false);
      assertEquals(r.issueNumber, 7);
      assertEquals(r.reason, "deduped-onto-existing");
    } finally {
      f.restore();
    }
  });
});

test("createTicketForAlert only dedupes onto an exact title match", async () => {
  await withValidGithubEnv(async () => {
    const f = githubWith([searchHit(8, "[CRITICAL] src: m, symbol: AAPL")]);
    try {
      const r = await createTicketForAlert(CRITICAL_ALERT, "u-1");
      assertEquals(r.created, true);
      assertEquals(r.issueNumber, 100);
      assertEquals(
        f.calls.some((c) => c.url.includes("/issues/8/comments")),
        false
      );
    } finally {
      f.restore();
    }
  });
});

test("createTicketForAlert comments at most hourly and counts the skipped repeats", async () => {
  _internalForTests.resetCommentThrottle();
  await withValidGithubEnv(async () => {
    const f = githubWith([searchHit(9, "[CRITICAL] src: m")]);
    const realNow = Date.now;
    let now = realNow();
    Date.now = () => now;
    try {
      for (let i = 0; i < 5; i++) await createTicketForAlert(CRITICAL_ALERT, "u-1");
      const comments = () => f.calls.filter((c) => c.url.includes("/issues/9/comments"));
      assertEquals(comments().length, 1);

      now += 61 * 60 * 1000;
      await createTicketForAlert(CRITICAL_ALERT, "u-1");
      assertEquals(comments().length, 2);
      assertEquals(comments()[1].body?.includes("4 more since the last comment") ?? false, true);
    } finally {
      Date.now = realNow;
      f.restore();
    }
  });
});

for (const testCase of [
  {
    label: "createTicketForAlert returns github-api-failed when issue creation 5xx",
    handler: (url: string) => {
      if (url.includes("/search/issues")) {
        return new Response(JSON.stringify({ items: [] }), { status: 200 });
      }
      return new Response("upstream blew up", { status: 502 });
    },
    expectedCreated: false,
    expectedReason: "github-api-failed",
    expectedIssueNumber: null,
  },
  {
    label: "createTicketForAlert handles findOpenDuplicate non-OK by creating",
    handler: (url: string) => {
      if (url.includes("/search/issues")) {
        return new Response("auth bad", { status: 401 });
      }
      return new Response(
        JSON.stringify({
          number: 11,
          html_url: "https://github.com/foo/bar/issues/11",
        }),
        { status: 201 }
      );
    },
    expectedCreated: true,
    expectedReason: null,
    expectedIssueNumber: 11,
  },
] as const) {
  test(testCase.label, async () => {
    await withValidGithubEnv(async () => {
      const f = captureFetch((url) => {
        return testCase.handler(url);
      });
      try {
        const r = await createTicketForAlert(CRITICAL_ALERT, "u-1");
        assertEquals(r.created, testCase.expectedCreated);
        assertEquals(r.reason, testCase.expectedReason);
        assertEquals(r.issueNumber, testCase.expectedIssueNumber);
      } finally {
        f.restore();
      }
    });
  });
}

test("createTicketForAlert handles findOpenDuplicate fetch throw by creating", async () => {
  await withValidGithubEnv(async () => {
    let isSearch = true;
    globalThis.fetch = ((_url: string, _init?: RequestInit) => {
      if (isSearch) {
        isSearch = false;
        return Promise.reject(new Error("network down"));
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            number: 22,
            html_url: "https://github.com/foo/bar/issues/22",
          }),
          { status: 201 }
        )
      );
    }) as typeof fetch;
    try {
      const r = await createTicketForAlert(
        { severity: "CRITICAL", source: "src", message: "m" },
        "u-1"
      );
      assertEquals(r.created, true);
      assertEquals(r.issueNumber, 22);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

test("createTicketForAlert handles createIssue fetch throw", async () => {
  await withValidGithubEnv(async () => {
    let call = 0;
    globalThis.fetch = ((_url: string) => {
      call++;
      if (call === 1) {
        return Promise.resolve(new Response(JSON.stringify({ items: [] }), { status: 200 }));
      }
      return Promise.reject(new Error("connect ETIMEDOUT"));
    }) as typeof fetch;
    try {
      const r = await createTicketForAlert(
        { severity: "CRITICAL", source: "src", message: "m" },
        "u-1"
      );
      assertEquals(r.created, false);
      assertEquals(r.reason, "github-api-failed");
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

test("createTicketForAlert handles commentOnIssue throw silently while deduping", async () => {
  await withValidGithubEnv(async () => {
    const recent = new Date(Date.now() - 60_000).toISOString();
    let call = 0;
    globalThis.fetch = ((_url: string) => {
      call++;
      if (call === 1) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  number: 33,
                  html_url: "https://github.com/foo/bar/issues/33",
                  state: "open",
                  title: "[CRITICAL] src: m",
                  created_at: recent,
                },
              ],
            }),
            { status: 200 }
          )
        );
      }
      return Promise.reject(new Error("comment write fail"));
    }) as typeof fetch;
    try {
      const r = await createTicketForAlert(
        { severity: "CRITICAL", source: "src", message: "m" },
        "u-1"
      );
      assertEquals(r.created, false);
      assertEquals(r.issueNumber, 33);
      assertEquals(r.reason, "deduped-onto-existing");
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

test("buildUserTicketBody omits an Attachments section when there are none", () => {
  const body = _internalForTests.buildUserTicketBody(
    { title: "t", description: "d" },
    "u-1",
    "Test User"
  );
  assertEquals(body.includes("**Attachments:**"), false);
});

test("buildUserTicketBody renders an image attachment as a markdown image", () => {
  const body = _internalForTests.buildUserTicketBody(
    {
      title: "t",
      description: "d",
      attachments: ["http://localhost:3000/attachments/ticket-attachments/u-1/abc-screenshot.png"],
    },
    "u-1",
    "Test User"
  );
  assertEquals(
    body.includes(
      "![attachment](http://localhost:3000/attachments/ticket-attachments/u-1/abc-screenshot.png)"
    ),
    true
  );
});

test("buildUserTicketBody renders a non-image attachment as a plain link", () => {
  const body = _internalForTests.buildUserTicketBody(
    {
      title: "t",
      description: "d",
      attachments: ["http://localhost:3000/attachments/ticket-attachments/u-1/abc-clip.webm"],
    },
    "u-1",
    "Test User"
  );
  assertEquals(
    body.includes(
      "- [abc-clip.webm](http://localhost:3000/attachments/ticket-attachments/u-1/abc-clip.webm)"
    ),
    true
  );
  assertEquals(body.includes("!["), false);
});

test("buildUserTicketBody renders multiple attachments, image and non-image mixed", () => {
  const body = _internalForTests.buildUserTicketBody(
    {
      title: "t",
      description: "d",
      attachments: [
        "http://localhost:3000/attachments/ticket-attachments/u-1/a-shot.png",
        "http://localhost:3000/attachments/ticket-attachments/u-1/b-clip.mp4",
      ],
    },
    "u-1",
    "Test User"
  );
  assertEquals(body.includes("![attachment]"), true);
  assertEquals(body.includes("- [b-clip.mp4]"), true);
});

if (REAL_TOKEN !== undefined) {
  process.env["GITHUB_TICKETING_TOKEN"] = REAL_TOKEN;
}
if (REAL_REPO !== undefined) process.env["GITHUB_TICKETING_REPO"] = REAL_REPO;
