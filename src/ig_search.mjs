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
} from "./ig_core.mjs";

const USAGE = "usage: node ig_search.mjs <keyword|#tag|url> [--limit N] [--download [dir]] [--new-only] [--mark-seen]";

const argv = process.argv.slice(2);
const positional = [];
let limit = 12;
let downloadDir = null;
let doDownload = false;
let newOnly = false;
let doMarkSeen = false;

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
