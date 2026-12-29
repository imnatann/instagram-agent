import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "ig-test-"));
const TEMP_HOME = path.join(TMP, "home");
fs.mkdirSync(TEMP_HOME, { recursive: true });
const originalEnv = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
process.env.HOME = TEMP_HOME;
process.env.USERPROFILE = TEMP_HOME;

function restoreEnv() {
  if (originalEnv.HOME === undefined) delete process.env.HOME;
  else process.env.HOME = originalEnv.HOME;
  if (originalEnv.USERPROFILE === undefined) delete process.env.USERPROFILE;
  else process.env.USERPROFILE = originalEnv.USERPROFILE;
}

const {
  CACHE_ROOT,
  IG_ORIGIN,
  KILL_SWITCH_FILE,
  RATE_FILE,
  SEEN_FILE,
  checkCommentRate,
  extractHashtags,
  findCarouselMedia,
  findMediaNode,
  getSeen,
  loadAuthCookies,
  bestVideoVersion,
  normalizeMedia,
  parseKeyword,
  parseShortcode,
  parseUsername,
  writesDisabled,
} = await import("../src/ig_core.mjs");

const { clampFrames, parseDurationFromFfmpegStderr, videoCapabilities, mediaFilesFromPost } = await import("../src/ig_video.mjs");

const OFFLINE = process.env.IG_TEST_OFFLINE === "1";
const scriptDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src");
const tests = [];

function test(name, fn) {
  tests.push({ name, fn });
}

async function withEnv(key, value, fn) {
  const had = Object.prototype.hasOwnProperty.call(process.env, key);
  const prev = process.env[key];
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
  try {
    return await fn();
  } finally {
    if (had) process.env[key] = prev;
    else delete process.env[key];
  }
}

test("parseUsername", () => {
  assert.equal(parseUsername("https://www.instagram.com/natan.gguf/"), "natan.gguf");
  assert.equal(parseUsername("https://www.instagram.com/natan.gguf?hl=en"), "natan.gguf");
  assert.equal(parseUsername("@natan.gguf"), "natan.gguf");
  assert.equal(parseUsername("natan.gguf"), "natan.gguf");
  assert.equal(parseUsername("https://www.instagram.com/p/DhgSz2okw_E/"), "DhgSz2okw_E");
});

test("parseShortcode", () => {
  assert.equal(parseShortcode("https://www.instagram.com/p/DhgSz2okw_E/"), "DhgSz2okw_E");
  assert.equal(parseShortcode("https://www.instagram.com/reel/ABC123xyz/"), "ABC123xyz");
  assert.equal(parseShortcode("https://www.instagram.com/reel/ABC123xyz?igsh=abc"), "ABC123xyz");
  assert.equal(parseShortcode("DhgSz2okw_E"), "DhgSz2okw_E");
});

test("parseKeyword", () => {
  assert.equal(parseKeyword("#aiengineering"), "aiengineering");
  assert.equal(parseKeyword("aiengineering"), "aiengineering");
  assert.equal(parseKeyword("https://www.instagram.com/explore/tags/localllm/"), "localllm");
  assert.equal(parseKeyword("https://www.instagram.com/popular/aiengineering/"), "aiengineering");
});

test("extractHashtags", () => {
  assert.deepEqual(extractHashtags("#café #日本語 #AI #AI #foo_bar"), ["café", "日本語", "AI", "foo_bar"]);
  assert.deepEqual(extractHashtags("no tags here"), []);
});

test("loadAuthCookies", async () => {
  const jsonFile = path.join(TMP, "cookies.json");
  await fsp.writeFile(jsonFile, JSON.stringify({ sessionid: "s1", csrftoken: "c1", ds_user_id: "42" }));
  await withEnv("IG_COOKIE_FILE", jsonFile, async () => {
    const r = await loadAuthCookies();
    assert.deepEqual(r.cookies, { sessionid: "s1", csrftoken: "c1", ds_user_id: "42" });
    assert.equal(r.source, jsonFile);
    assert.equal(r.path, jsonFile);
  });

  const netscapeFile = path.join(TMP, "cookies.txt");
  await fsp.writeFile(
    netscapeFile,
    [
      "# Netscape HTTP Cookie File",
      "#HttpOnly_.instagram.com\tTRUE\t/\tTRUE\t0\tsessionid\tsess123",
      ".instagram.com\tTRUE\t/\tTRUE\t0\tcsrftoken\tcsrf456",
    ].join("\n"),
  );
  await withEnv("IG_COOKIE_FILE", netscapeFile, async () => {
    const r = await loadAuthCookies();
    assert.deepEqual(r.cookies, { sessionid: "sess123", csrftoken: "csrf456" });
    assert.equal(r.source, netscapeFile);
  });

  const headerFile = path.join(TMP, "cookie-header.txt");
  await fsp.writeFile(headerFile, "sessionid=sess123; csrftoken=csrf456; ds_user_id=99");
  await withEnv("IG_COOKIE_FILE", headerFile, async () => {
    const r = await loadAuthCookies();
    assert.deepEqual(r.cookies, { sessionid: "sess123", csrftoken: "csrf456", ds_user_id: "99" });
    assert.equal(r.source, headerFile);
  });

  const mixedNetscape = path.join(TMP, "cookies-mixed-domain.txt");
  await fsp.writeFile(
    mixedNetscape,
    [
      "# Netscape HTTP Cookie File",
      ".example.com\tTRUE\t/\tTRUE\t0\tsessionid\tevil",
      ".example.com\tTRUE\t/\tTRUE\t0\tcsrftoken\tevilcsrf",
      ".instagram.com\tTRUE\t/\tTRUE\t0\tsessionid\tgood_session",
      ".instagram.com\tTRUE\t/\tTRUE\t0\tcsrftoken\tgood_csrf",
    ].join("\n"),
  );
  await withEnv("IG_COOKIE_FILE", mixedNetscape, async () => {
    const r = await loadAuthCookies();
    assert.deepEqual(r.cookies, { sessionid: "good_session", csrftoken: "good_csrf" });
  });
});

test("parsers reject traversal input", () => {
  assert.throws(() => parseUsername("..\\..\\x"));
  assert.throws(() => parseShortcode("../x"));
  assert.throws(() => parseKeyword("../x"));
});

test("writesDisabled env", async () => {
  await withEnv("IG_DISABLE_WRITES", undefined, async () => {
    const r = await writesDisabled();
    if (fs.existsSync(KILL_SWITCH_FILE)) assert.ok(r, "expected non-null reason when kill switch exists");
    else assert.equal(r, null);
  });
  await withEnv("IG_DISABLE_WRITES", "1", async () => {
    const r = await writesDisabled();
    assert.ok(typeof r === "string" && r.length > 0, "expected non-empty reason");
  });
});

test("checkCommentRate", async () => {
  const existed = fs.existsSync(RATE_FILE);
  const original = existed ? await fsp.readFile(RATE_FILE) : null;
  const today = new Date().toISOString().slice(0, 10);
  try {
    await fsp.mkdir(CACHE_ROOT, { recursive: true });
    await fsp.writeFile(RATE_FILE, JSON.stringify({ date: today, count: 10, lastAt: null }));
    let r = await checkCommentRate({ maxPerDay: 10, minDelayMs: 60000 });
    assert.equal(r.allowed, false);

    await fsp.writeFile(RATE_FILE, JSON.stringify({ date: today, count: 0, lastAt: new Date().toISOString() }));
    r = await checkCommentRate({ maxPerDay: 10, minDelayMs: 60000 });
    assert.equal(r.allowed, false);
    assert.match(r.reason, /minimum delay/);

    await fsp.writeFile(RATE_FILE, JSON.stringify({ date: "2000-01-01", count: 10, lastAt: new Date().toISOString() }));
    r = await checkCommentRate({ maxPerDay: 10, minDelayMs: 60000 });
    assert.equal(r.allowed, true);
  } finally {
    if (existed) await fsp.writeFile(RATE_FILE, original);
    else await fsp.rm(RATE_FILE, { force: true });
  }
});

test("checkCommentRate rejects corrupt rate file", async () => {
  await fsp.mkdir(CACHE_ROOT, { recursive: true });
  await fsp.writeFile(RATE_FILE, "{this is not json");
  try {
    const r = await checkCommentRate();
    assert.equal(r.allowed, false);
    assert.match(r.reason, /corrupt/i);
  } finally {
    await fsp.rm(RATE_FILE, { force: true });
  }
});

test("getSeen rejects corrupt seen file", async () => {
  await fsp.mkdir(CACHE_ROOT, { recursive: true });
  await fsp.writeFile(SEEN_FILE, "{this is not json");
  try {
    await assert.rejects(() => getSeen(), /corrupt|invalid|json|seen/i);
  } finally {
    await fsp.rm(SEEN_FILE, { force: true });
  }
});

test("normalizeMedia", () => {
  const carousel = {
    code: "CARR1",
    pk: 1001,
    user: { username: "alice", pk: 55, is_verified: true },
    caption: { text: "carousel #ai #café #ai" },
    display_uri: "https://cdn.example/c.jpg",
    media_type: 8,
    product_type: "carousel_container",
    like_count: 12,
    comment_count: 3,
    taken_at: 1700000000,
    commenting_disabled_for_viewer: false,
    accessibility_caption: "acc",
    carousel_media: [
      { code: "S1", pk: 11, media_type: 1, display_uri: "https://cdn.example/s1.jpg", caption: { text: "first" } },
      { code: "S2", pk: 12, media_type: 2, display_uri: "https://cdn.example/s2.jpg", caption: null },
    ],
  };
  const m = normalizeMedia(carousel);
  assert.equal(m.code, "CARR1");
  assert.equal(m.url, `${IG_ORIGIN}/p/CARR1/`);
  assert.equal(m.author, "alice");
  assert.equal(m.author_pk, 55);
  assert.equal(m.author_verified, true);
  assert.equal(m.caption, "carousel #ai #café #ai");
  assert.deepEqual(m.hashtags, ["ai", "café"]);
  assert.equal(m.image, "https://cdn.example/c.jpg");
  assert.equal(m.media_type, 8);
  assert.equal(m.product_type, "carousel_container");
  assert.equal(m.like_count, 12);
  assert.equal(m.comment_count, 3);
  assert.equal(m.taken_at, new Date(1700000000 * 1000).toISOString());
  assert.equal(m.commenting_disabled, false);
  assert.equal(m.slides.length, 2);
  assert.deepEqual(m.slides[0], {
    index: 1,
    code: "S1",
    pk: 11,
    media_type: 1,
    product_type: null,
    image: "https://cdn.example/s1.jpg",
    video_url: null,
    is_video: false,
    caption: "first",
  });
  assert.deepEqual(m.slides[1], {
    index: 2,
    code: "S2",
    pk: 12,
    media_type: 2,
    product_type: null,
    image: "https://cdn.example/s2.jpg",
    video_url: null,
    is_video: true,
    caption: null,
  });
  assert.equal(m.is_video, false);
  assert.equal(m.video_url, null);

  const single = {
    code: "SINGLE1",
    pk: 2002,
    user: { username: "bob", pk: 66, is_verified: false },
    caption: null,
    accessibility_caption: "photo of #sunset",
    display_uri: "https://cdn.example/one.jpg",
    media_type: 1,
    taken_at: 1700000100,
    like_count: 4,
    comment_count: 1,
  };
  const s = normalizeMedia(single);
  assert.equal(s.code, "SINGLE1");
  assert.equal(s.author, "bob");
  assert.equal(s.caption, "photo of #sunset");
  assert.deepEqual(s.hashtags, ["sunset"]);
  assert.equal(s.taken_at, new Date(1700000100 * 1000).toISOString());
  assert.equal(s.slides.length, 1);
  assert.deepEqual(s.slides[0], {
    index: 1,
    code: "SINGLE1",
    pk: 2002,
    media_type: 1,
    product_type: null,
    image: "https://cdn.example/one.jpg",
    video_url: null,
    is_video: false,
    caption: null,
  });
  assert.equal(s.is_video, false);
});

test("video helpers: clampFrames and duration parser", () => {
  assert.equal(clampFrames(undefined), 6);
  assert.equal(clampFrames(0), 6);
  assert.equal(clampFrames("abc"), 6);
  assert.equal(clampFrames(3), 3);
  assert.equal(clampFrames(99), 12);
  assert.equal(parseDurationFromFfmpegStderr("  Duration: 00:01:23.45, start: 0.0"), 83.45);
  assert.equal(parseDurationFromFfmpegStderr("no duration here"), null);
  const caps = videoCapabilities();
  assert.equal(typeof caps.ready, "boolean");
  assert.equal(typeof mediaFilesFromPost({ slides: [{ local: { file: "a.jpg" }, video: { frames: [{ file: "f1.jpg" }] } }] }).length, "number");
  assert.deepEqual(mediaFilesFromPost({ slides: [{ local: { file: "a.jpg" }, video: { frames: [{ file: "f1.jpg" }] } }] }), ["a.jpg", "f1.jpg"]);
});

test("bestVideoVersion picks highest resolution", () => {
  const node = {
    video_versions: [
      { url: "https://cdn.example/lo.mp4", width: 360, height: 640 },
      { url: "https://cdn.example/hi.mp4", width: 1080, height: 1920 },
      { url: "https://cdn.example/mid.mp4", width: 720, height: 1280 },
    ],
  };
  assert.equal(bestVideoVersion(node), "https://cdn.example/hi.mp4");
  assert.equal(bestVideoVersion({ video_url: "https://cdn.example/fallback.mp4" }), "https://cdn.example/fallback.mp4");
  assert.equal(bestVideoVersion({}), null);
});

test("normalizeMedia video post and carousel video slide", () => {
  const video = normalizeMedia({
    code: "VID1",
    pk: 3003,
    media_type: 2,
    product_type: "clips",
    display_uri: "https://cdn.example/poster.jpg",
    video_versions: [
      { url: "https://cdn.example/lo.mp4", width: 360, height: 640 },
      { url: "https://cdn.example/hi.mp4", width: 1080, height: 1920 },
    ],
    caption: { text: "my reel #ai" },
  });
  assert.equal(video.is_video, true);
  assert.equal(video.video_url, "https://cdn.example/hi.mp4");
  assert.equal(video.slides[0].video_url, "https://cdn.example/hi.mp4");
  assert.equal(video.slides[0].is_video, true);

  const carousel = normalizeMedia({
    code: "CVID",
    pk: 4004,
    media_type: 8,
    display_uri: "https://cdn.example/cover.jpg",
    carousel_media: [
      { code: "CV1", pk: 41, media_type: 1, display_uri: "https://cdn.example/c1.jpg" },
      {
        code: "CV2",
        pk: 42,
        media_type: 2,
        display_uri: "https://cdn.example/c2.jpg",
        video_versions: [{ url: "https://cdn.example/c2.mp4", width: 720, height: 1280 }],
      },
    ],
  });
  assert.equal(carousel.slides[0].is_video, false);
  assert.equal(carousel.slides[1].is_video, true);
  assert.equal(carousel.slides[1].video_url, "https://cdn.example/c2.mp4");
});

test("findMediaNode and findCarouselMedia", () => {
  const target = {
    code: "TARGET",
    pk: 77,
    display_uri: "https://cdn.example/t.jpg",
    caption: { text: "target" },
    carousel_media: [{ code: "T1", pk: 1, media_type: 1, display_uri: "https://cdn.example/t1.jpg" }],
  };
  const docs = [
    { unrelated: { code: "OTHER", display_uri: "https://cdn.example/o.jpg", caption: { text: "other" } } },
    { nested: { items: [{ wrapper: target }] } },
  ];
  assert.equal(findMediaNode(docs, "TARGET"), target);
  assert.equal(findCarouselMedia(docs), target);
  assert.equal(findMediaNode([{ foo: { bar: 1 } }], "NOPE"), null);
  assert.equal(
    findMediaNode([{ node: { code: "OTHER", display_uri: "https://cdn.example/o.jpg", caption: { text: "other" } } }], "WANTED"),
    null,
  );
  assert.equal(findMediaNode(docs, "MISSING"), null);
});

test("writesDisabled kill switch", async () => {
  const existed = fs.existsSync(KILL_SWITCH_FILE);
  await withEnv("IG_DISABLE_WRITES", undefined, async () => {
    if (!existed) {
      await fsp.mkdir(CACHE_ROOT, { recursive: true });
      await fsp.writeFile(KILL_SWITCH_FILE, "test");
    }
    try {
      const r = await writesDisabled();
      assert.ok(typeof r === "string" && r.includes("kill switch"), `expected kill switch reason, got ${r}`);
    } finally {
      if (!existed) await fsp.rm(KILL_SWITCH_FILE, { force: true });
    }
  });
});

const MOCK_POST_HTML = `<script type="application/json">{"require":[[{"node":{"code":"TESTCODE","pk":"12345","display_uri":"http://example.invalid/x.jpg","media_type":1,"product_type":"clobber","caption":{"text":"hello #ai"},"user":{"username":"alice","pk":"1"},"like_count":1,"comment_count":1,"taken_at":1700000000,"commenting_disabled_for_viewer":false}}]]}</script>`;
const MOCK_HOME_HTML = `<script type="application/json">{"lsd":"testlsd"}</script>`;

function startMock({ failComments = false } = {}) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const url = new URL(req.url, "http://127.0.0.1");
      requests.push({ method: req.method, path: url.pathname, headers: req.headers, body });
      const cookie = req.headers.cookie || "";
      const authOk =
        !!req.headers["x-ig-app-id"] && /(?:^|;\s*)sessionid=test_session(?:;|$)/.test(cookie);

      if (req.method === "GET" && url.pathname === "/instagram/") {
        res.writeHead(200, { "content-type": "text/html", "set-cookie": "csrftoken=testcsrf; Path=/" });
        res.end(`<!doctype html><html><head>${MOCK_HOME_HTML}</head></html>`);
        return;
      }
      if (req.method === "GET" && url.pathname === "/p/TESTCODE/") {
        res.writeHead(200, { "content-type": "text/html" });
        res.end(`<!doctype html><html><head>${MOCK_POST_HTML}</head></html>`);
        return;
      }
      if (req.method === "GET" && url.pathname === "/api/v1/media/12345/comments/") {
        if (!authOk) {
          res.writeHead(401, { "content-type": "application/json" });
          res.end(JSON.stringify({ message: "login_required" }));
          return;
        }
        if (failComments) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ status: "fail", message: "Please wait" }));
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            comments: [
              {
                pk: "c1",
                text: "hi",
                user: { username: "bob" },
                created_at: 1700000000,
                like_count: 2,
                child_comment_count: 0,
              },
            ],
            next_min_id: null,
            page_info: { has_next_page: false },
          }),
        );
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/v1/media/12345/comments/") {
        if (!authOk) {
          res.writeHead(401, { "content-type": "application/json" });
          res.end(JSON.stringify({ message: "login_required" }));
          return;
        }
        if (!body.includes("comment_text=hello+world")) {
          res.writeHead(400, { "content-type": "application/json" });
          res.end(JSON.stringify({ status: "error", message: "missing comment_text" }));
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ status: "ok", comment: { pk: "c2", text: "hello world" } }));
        return;
      }
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "not found", path: url.pathname }));
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({ server, requests, origin: `http://127.0.0.1:${server.address().port}` });
    });
  });
}

async function withMock(fn, opts = {}) {
  const mock = await startMock(opts);
  const root = fs.mkdtempSync(path.join(TMP, "mock-"));
  const home = path.join(root, "home");
  fs.mkdirSync(home, { recursive: true });
  const cookieFile = path.join(root, "cookies.json");
  try {
    return await fn({ ...mock, root, home, cookieFile });
  } finally {
    mock.server.closeAllConnections?.();
    await new Promise((resolve) => mock.server.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function mockEnv({ origin, home, cookieFile, disableWrites = false }) {
  const env = { ...process.env, HOME: home, USERPROFILE: home, IG_ORIGIN: origin, IG_COOKIE_FILE: cookieFile };
  if (disableWrites) env.IG_DISABLE_WRITES = "1";
  else delete env.IG_DISABLE_WRITES;
  delete env.IG_COMMENT_DOC_ID;
  delete env.IG_MAX_COMMENTS_PER_DAY;
  delete env.IG_MIN_COMMENT_DELAY_MS;
  return env;
}

async function writeMockCookies(file, sessionid = "test_session") {
  await fsp.writeFile(file, JSON.stringify({ sessionid, csrftoken: "testcsrf", ds_user_id: "99" }));
}

function runCliAsync(script, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(scriptDir, script), ...args], {
      cwd: scriptDir,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill(), 30000);
    child.stdout.setEncoding("utf8").on("data", (d) => (stdout += d));
    child.stderr.setEncoding("utf8").on("data", (d) => (stderr += d));
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (status, signal) => {
      clearTimeout(timer);
      resolve({ status, signal, stdout, stderr });
    });
  });
}

test("mock: ig_comments reads authenticated comments", async () => {
  await withMock(async ({ origin, home, cookieFile, requests }) => {
    await writeMockCookies(cookieFile);
    const r = await runCliAsync("ig_comments.mjs", ["TESTCODE"], mockEnv({ origin, home, cookieFile }));
    assert.equal(r.status, 0, `exit ${r.status}\nstderr: ${r.stderr}\nstdout: ${r.stdout}`);
    const j = JSON.parse(r.stdout);
    assert.equal(j.count, 1);
    assert.equal(j.comments[0].text, "hi");
    assert.equal(j.comments[0].user, "bob");
    const get = requests.find((q) => q.method === "GET" && q.path === "/api/v1/media/12345/comments/");
    assert.ok(get, "expected comments GET request");
    assert.equal(get.headers["x-ig-app-id"], "936619743392459");
    assert.match(get.headers.cookie || "", /sessionid=test_session/);
  });
});

test("mock: ig_comments without cookies fails auth", async () => {
  await withMock(async ({ origin, home, root }) => {
    const r = await runCliAsync(
      "ig_comments.mjs",
      ["TESTCODE"],
      mockEnv({ origin, home, cookieFile: path.join(root, "missing-cookies.json") }),
    );
    assert.notEqual(r.status, 0, `expected nonzero exit\nstdout: ${r.stdout}`);
    assert.match(r.stderr, /authentication required/i);
  });
});

test("mock: ig_comment --confirm posts comment and audits", async () => {
  await withMock(async ({ origin, home, cookieFile, requests }) => {
    await writeMockCookies(cookieFile);
    const r = await runCliAsync(
      "ig_comment.mjs",
      ["TESTCODE", "hello world", "--confirm"],
      mockEnv({ origin, home, cookieFile }),
    );
    assert.equal(r.status, 0, `exit ${r.status}\nstderr: ${r.stderr}\nstdout: ${r.stdout}`);
    const j = JSON.parse(r.stdout);
    assert.equal(j.ok, true);
    const post = requests.find((q) => q.method === "POST" && q.path === "/api/v1/media/12345/comments/");
    assert.ok(post, "expected comments POST request");
    assert.ok(post.body.includes("comment_text=hello+world"), `unexpected body: ${post.body}`);
    assert.equal(post.headers["x-ig-app-id"], "936619743392459");
    assert.match(post.headers.cookie || "", /sessionid=test_session/);

    const auditFile = path.join(home, ".omp", "agent", "cache", "instagram-feed", "audit.jsonl");
    const entries = (await fsp.readFile(auditFile, "utf8")).trim().split("\n").map((l) => JSON.parse(l));
    assert.ok(
      entries.some((e) => e.action === "comment" && e.ok === true && e.text === "hello world" && e.code === "TESTCODE"),
      `expected successful comment audit entry, got ${JSON.stringify(entries)}`,
    );
  });
});

test("mock: ig_comment IG_DISABLE_WRITES blocks POST", async () => {
  await withMock(async ({ origin, home, cookieFile, requests }) => {
    await writeMockCookies(cookieFile);
    const r = await runCliAsync(
      "ig_comment.mjs",
      ["TESTCODE", "hello world", "--confirm"],
      mockEnv({ origin, home, cookieFile, disableWrites: true }),
    );
    assert.equal(r.status, 3, `exit ${r.status}\nstderr: ${r.stderr}\nstdout: ${r.stdout}`);
    const j = JSON.parse(r.stdout);
    assert.equal(j.blocked, true);
    assert.equal(j.ok, false);
    assert.equal(requests.some((q) => q.method === "POST"), false, "expected no POST when writes disabled");
  });
});

test("mock: ig_comment mock 401 fails and audits failure", async () => {
  await withMock(async ({ origin, home, cookieFile, requests }) => {
    await writeMockCookies(cookieFile, "bad_session");
    const r = await runCliAsync(
      "ig_comment.mjs",
      ["TESTCODE", "hello world", "--confirm"],
      mockEnv({ origin, home, cookieFile }),
    );
    assert.notEqual(r.status, 0, `expected nonzero exit\nstdout: ${r.stdout}`);
    assert.equal(r.stdout.includes('"ok": true'), false, `unexpected success output: ${r.stdout}`);
    assert.equal(requests.some((q) => q.method === "POST"), true, "expected attempted POST");
    const auditFile = path.join(home, ".omp", "agent", "cache", "instagram-feed", "audit.jsonl");
    const entries = (await fsp.readFile(auditFile, "utf8")).trim().split("\n").map((l) => JSON.parse(l));
    assert.ok(
      entries.some((e) => e.action === "comment" && e.ok === false && e.code === "TESTCODE"),
      `expected failed comment audit entry, got ${JSON.stringify(entries)}`,
    );
  });
});

test("mock: ig_comment blocks when daily rate exhausted", async () => {
  await withMock(async ({ origin, home, cookieFile, requests }) => {
    await writeMockCookies(cookieFile);
    const cacheDir = path.join(home, ".omp", "agent", "cache", "instagram-feed");
    await fsp.mkdir(cacheDir, { recursive: true });
    const today = new Date().toISOString().slice(0, 10);
    await fsp.writeFile(path.join(cacheDir, "comment-rate.json"), JSON.stringify({ date: today, count: 10, lastAt: null }));
    const r = await runCliAsync(
      "ig_comment.mjs",
      ["TESTCODE", "hello world", "--confirm"],
      mockEnv({ origin, home, cookieFile }),
    );
    assert.equal(r.status, 3, `exit ${r.status}\nstderr: ${r.stderr}\nstdout: ${r.stdout}`);
    const j = JSON.parse(r.stdout);
    assert.equal(j.blocked, true);
    assert.equal(j.ok, false);
    assert.equal(requests.some((q) => q.method === "POST"), false, "expected no POST when rate limited");
  });
});

test("mock: ig_comments fails on status fail payload", async () => {
  await withMock(
    async ({ origin, home, cookieFile }) => {
      await writeMockCookies(cookieFile);
      const r = await runCliAsync("ig_comments.mjs", ["TESTCODE"], mockEnv({ origin, home, cookieFile }));
      assert.notEqual(r.status, 0, `expected nonzero exit\nstdout: ${r.stdout}`);
      assert.match(r.stderr, /fail|please wait/i);
    },
    { failComments: true },
  );
});

if (!OFFLINE) {
  const liveHome = path.join(TMP, "live-home");
  const missingCookie = path.join(TMP, "no-cookies.txt");
  fs.mkdirSync(liveHome, { recursive: true });

  const runCli = (script, args) => {
    const env = { ...process.env, HOME: liveHome, USERPROFILE: liveHome, IG_COOKIE_FILE: missingCookie };
    delete env.IG_DISABLE_WRITES;
    return spawnSync(process.execPath, [path.join(scriptDir, script), ...args], {
      cwd: scriptDir,
      encoding: "utf8",
      timeout: 60000,
      env,
    });
  };

  const parseOkJson = (r, label) => {
    assert.equal(r.error, undefined, `${label}: spawn error ${r.error?.message}`);
    assert.equal(r.status, 0, `${label}: exit ${r.status}\nstderr: ${r.stderr}\nstdout: ${r.stdout}`);
    try {
      return JSON.parse(r.stdout);
    } catch {
      assert.fail(`${label}: invalid JSON stdout: ${r.stdout}`);
    }
  };

  test("mcp: initialize, tools/list, health", () => {
    const mcpBin = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "bin", "instagram-mcp.mjs");
    const input =
      [
        JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05" } }),
        JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
        JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
        JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "instagram_health", arguments: {} } }),
      ].join("\n") + "\n";
    const env = { ...process.env, HOME: liveHome, USERPROFILE: liveHome, IG_COOKIE_FILE: missingCookie };
    delete env.IG_DISABLE_WRITES;
    const r = spawnSync(process.execPath, [mcpBin], { input, encoding: "utf8", timeout: 60000, env });
    assert.equal(r.error, undefined, `mcp spawn error: ${r.error?.message}`);
    assert.equal(r.status, 0, `mcp exit ${r.status}\nstderr: ${r.stderr}`);
    const lines = r.stdout.trim().split(/\r?\n/).map((line) => JSON.parse(line));
    assert.equal(lines.find((x) => x.id === 1)?.result?.serverInfo?.name, "instagram-agent");
    const tools = lines.find((x) => x.id === 2)?.result?.tools?.map((t) => t.name) || [];
    assert.equal(tools.length, 8);
    const healthText = lines.find((x) => x.id === 3)?.result?.content?.[0]?.text || "";
    assert.match(healthText, /graphqlOk/);
  });

  test("live: ig_feed profile", () => {
    const j = parseOkJson(runCli("ig_feed.mjs", ["natan.gguf", "--limit", "1"]), "ig_feed");
    assert.equal(j.profile.username, "natan.gguf");
    assert.ok(Array.isArray(j.posts) && j.posts.length >= 1, "expected >=1 post");
    assert.ok(Array.isArray(j.posts[0].slides) && j.posts[0].slides.length >= 1, "expected >=1 slide");
  });

  test("live: ig_search", () => {
    const j = parseOkJson(runCli("ig_search.mjs", ["aiengineering", "--limit", "1"]), "ig_search");
    assert.ok(Array.isArray(j.posts) && j.posts.length >= 1, "expected >=1 post");
  });

  test("live: ig_post", () => {
    const j = parseOkJson(runCli("ig_post.mjs", ["DhgSz2okw_E"]), "ig_post");
    assert.equal(j.code, "DhgSz2okw_E");
    assert.equal(typeof j.like_count, "number");
  });

  test("live: ig_comment dry run", () => {
    const j = parseOkJson(runCli("ig_comment.mjs", ["DhgSz2okw_E", "test"]), "ig_comment dry-run");
    assert.equal(j.dryRun, true);
  });

  test("live: ig_comment --confirm without cookies fails", () => {
    const r = runCli("ig_comment.mjs", ["DhgSz2okw_E", "test", "--confirm"]);
    assert.equal(r.error, undefined, `spawn error ${r.error?.message}`);
    assert.notEqual(r.status, 0, `expected nonzero exit, got 0\nstdout: ${r.stdout}`);
  });
}

let passed = 0;
for (const { name, fn } of tests) {
  try {
    await fn();
    passed++;
  } catch (err) {
    console.error(`FAIL ${name}`);
    console.error(err?.stack || String(err));
    restoreEnv();
    fs.rmSync(TMP, { recursive: true, force: true });
    process.exit(1);
  }
}
restoreEnv();
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`ok ${passed} tests`);
