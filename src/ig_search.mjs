#!/usr/bin/env node
// Instagram popular search: keyword/hashtag -> posts.
// Usage: node ig_search.mjs <keyword|#tag|url> [--limit N] [--download [dir]] [--new-only] [--mark-seen]
import path from "node:path";
import {
  parseKeyword,
  searchPopular,
  getSeen,
  markSeen,
  download,
  fetchPostDetail,
} from "./ig_core.mjs";

const USAGE =
  "usage: node ig_search.mjs <keyword|#tag|url> [--limit N] [--download [dir]] [--new-only] [--mark-seen] [--frames N] [--no-video] [--no-transcript]";

const argv = process.argv.slice(2);
const positional = [];
let limit = 12;
let downloadDir = null;
let doDownload = false;
let newOnly = false;
let doMarkSeen = false;
let frames = 6;
let video = true;
let transcribe = true;

for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "--limit") {
    const n = Number(argv[++i]);
    if (!Number.isInteger(n) || n <= 0) {
      console.error(`invalid --limit value\n${USAGE}`);
      process.exit(2);
    }
    limit = n;
  } else if (a === "--download") {
    doDownload = true;
    if (argv[i + 1] && !argv[i + 1].startsWith("--")) downloadDir = argv[++i];
  } else if (a === "--new-only") {
    newOnly = true;
  } else if (a === "--mark-seen") {
    doMarkSeen = true;
  } else if (a === "--frames") {
    const n = Number(argv[++i]);
    if (!Number.isInteger(n) || n < 1 || n > 12) {
      console.error(`invalid --frames value (1-12)\n${USAGE}`);
      process.exit(2);
    }
    frames = n;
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

const rawKeyword = positional[0];
let keyword;
try {
  keyword = parseKeyword(rawKeyword);
} catch {
  keyword = "";
}
if (!keyword) {
  console.error(USAGE);
  process.exit(2);
}

try {
  const result = await searchPopular(keyword, { limit });

  if (newOnly) {
    const seen = await getSeen();
    result.posts = result.posts.filter((p) => !seen[p.code]);
  }

  if (doDownload) {
    const dir = downloadDir || `ig_search_${result.keyword}`;
    for (const post of result.posts) {
      const isVideo = /video/i.test(String(post.typename || ""));
      if (isVideo && video) {
        try {
          const detail = await fetchPostDetail(post.code, { downloadDir: dir, video: true, frames, transcribe });
          Object.assign(post, {
            media_type: detail.media_type,
            product_type: detail.product_type,
            is_video: detail.is_video,
            video_url: detail.video_url,
            slides: detail.slides,
            local: detail.slides?.[0]?.local || null,
            video: detail.slides?.[0]?.video || null,
          });
          continue;
        } catch (err) {
          process.stderr.write(`video detail failed ${post.code}: ${err?.message || err}\n`);
        }
      }
      if (!post.image) continue;
      post.local = await download(post.image, path.join(dir, `${post.code}.jpg`));
    }
  }

  if (doMarkSeen && result.posts.length) {
    await markSeen(result.posts);
  }

  console.log(JSON.stringify(result, null, 2));
} catch (err) {
  console.error(err?.message || String(err));
  process.exit(err?.code === "invalid_input" ? 2 : 1);
}
