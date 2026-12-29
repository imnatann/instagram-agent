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
import { clampFrames } from "./ig_video.mjs";

const USAGE =
  "usage: node ig_post.mjs <post-url-or-shortcode> [--download [dir]] [--frames N] [--no-video] [--no-transcript]";

const argv = process.argv.slice(2);
const positional = [];
let doDownload = false;
let downloadDir = null;
let frames = 6;
let video = true;
let transcribe = true;

for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "--download") {
    doDownload = true;
    if (argv[i + 1] && !argv[i + 1].startsWith("--")) downloadDir = argv[++i];
  } else if (a === "--frames") {
    const raw = argv[++i];
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > 12) {
      console.error(`invalid --frames value (1-12)\n${USAGE}`);
      process.exit(2);
    }
    frames = clampFrames(n);
  } else if (a === "--no-video") {
    video = false;
  } else if (a === "--no-transcript") {
    transcribe = false;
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
  const post = await fetchPostDetail(code, { downloadDir: dir, video, frames, transcribe });
  if (dir) await writeJson(path.join(dir, "manifest.json"), post);
  console.log(JSON.stringify(post, null, 2));
} catch (err) {
  console.error(err?.message || String(err));
  process.exit(err?.code === "invalid_input" ? 2 : 1);
}
