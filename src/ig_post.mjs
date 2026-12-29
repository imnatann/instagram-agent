#!/usr/bin/env node
// Instagram post detail + carousel slides.
// Usage: node ig_post.mjs <post-url-or-shortcode> [--download [dir]]
import path from "node:path";
import {
  parseShortcode,
  fetchPostDetail,
  ensureDir,
  writeJson,
} from "./ig_core.mjs";

const USAGE = "usage: node ig_post.mjs <post-url-or-shortcode> [--download [dir]]";

const argv = process.argv.slice(2);
const positional = [];
let doDownload = false;
let downloadDir = null;

for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "--download") {
    doDownload = true;
    if (argv[i + 1] && !argv[i + 1].startsWith("--")) downloadDir = argv[++i];
  } else if (a.startsWith("-")) {
    console.error(`unknown option: ${a}\n${USAGE}`);
    process.exit(2);
  } else {
    positional.push(a);
  }
}

let code;
try {
  code = parseShortcode(positional[0]);
} catch {
  code = "";
}
if (!code) {
  console.error(USAGE);
  process.exit(2);
}

try {
  let dir = null;
  if (doDownload) {
    dir = downloadDir || `post_${code}`;
    await ensureDir(dir);
  }
  const post = await fetchPostDetail(code, { downloadDir: dir });
  if (dir) await writeJson(path.join(dir, "manifest.json"), post);
  console.log(JSON.stringify(post, null, 2));
} catch (err) {
  console.error(err?.message || String(err));
  process.exit(err?.code === "invalid_input" ? 2 : 1);
}
