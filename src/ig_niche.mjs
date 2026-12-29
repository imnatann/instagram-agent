#!/usr/bin/env node
// Instagram niche post finder: popular search by keywords -> detailed posts -> scored, filtered ranking.
// Usage: node ig_niche.mjs --keywords "ai engineering,localllm" [--limit 20] [--max-age-days 30]
//        [--min-likes 0] [--exclude user1,user2] [--new-only] [--no-mark-seen] [--download [dir]]
import path from "node:path";
import {
  searchPopular,
  fetchPostDetail,
  getSeen,
  markSeen,
  download,
  parseKeyword,
  nowIso,
} from "./ig_core.mjs";
import { downloadPostAssets, clampFrames } from "./ig_video.mjs";

const BOOLEAN_FLAGS = new Set(["new-only", "no-mark-seen", "no-video", "no-transcript"]);
const VALUE_FLAGS = new Set(["keywords", "limit", "max-age-days", "min-likes", "exclude", "frames"]);

function parseArgs(argv) {
  const opts = {
    keywords: null,
    positional: [],
    limit: 20,
    maxAgeDays: 30,
    minLikes: 0,
    exclude: [],
    newOnly: false,
    noMarkSeen: false,
    download: null,
    noVideo: false,
    noTranscript: false,
    frames: 6,
  };
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (!tok.startsWith("-")) {
      opts.positional.push(tok);
      continue;
    }
    if (!tok.startsWith("--")) throw new Error(`unknown option: ${tok}`);
    const eq = tok.indexOf("=");
    const name = (eq >= 0 ? tok.slice(2, eq) : tok.slice(2)).toLowerCase();
    let value = eq >= 0 ? tok.slice(eq + 1) : undefined;

    if (name === "download") {
      if (value === undefined && argv[i + 1] !== undefined && !argv[i + 1].startsWith("-")) {
        value = argv[++i];
      }
      opts.download = value && value.length ? value : "ig_niche";
      continue;
    }
    if (BOOLEAN_FLAGS.has(name)) {
      if (value !== undefined) {
        const v = value.toLowerCase();
        if (v !== "true" && v !== "false" && v !== "1" && v !== "0") {
          throw new Error(`invalid boolean value for --${name}: ${value}`);
        }
        value = v === "true" || v === "1";
      } else {
        value = true;
      }
      if (name === "new-only") opts.newOnly = value;
      else if (name === "no-mark-seen") opts.noMarkSeen = value;
      else if (name === "no-video") opts.noVideo = value;
      else if (name === "no-transcript") opts.noTranscript = value;
      continue;
    }
    if (VALUE_FLAGS.has(name)) {
      if (value === undefined) {
        if (argv[i + 1] === undefined || argv[i + 1].startsWith("-")) {
          throw new Error(`missing value for --${name}`);
        }
        value = argv[++i];
      }
      if (name === "keywords") opts.keywords = value;
      else if (name === "exclude") opts.exclude = value;
      else if (name === "limit") opts.limit = value;
      else if (name === "max-age-days") opts.maxAgeDays = value;
      else if (name === "min-likes") opts.minLikes = value;
      else if (name === "frames") opts.frames = value;
      continue;
    }
    throw new Error(`unknown option: --${name}`);
  }

  const rawKeywords = opts.keywords !== null ? opts.keywords : opts.positional.join(",");
  opts.keywords = rawKeywords
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean)
    .map(parseKeyword)
    .filter(Boolean);
  opts.keywords = [...new Set(opts.keywords)];
  if (opts.keywords.length === 0) throw new Error("at least one keyword is required (--keywords or positional args)");

  opts.limit = Number(opts.limit);
  if (!Number.isFinite(opts.limit) || opts.limit < 1) throw new Error("--limit must be a positive number");
  opts.limit = Math.floor(opts.limit);

  opts.maxAgeDays = Number(opts.maxAgeDays);
  if (!Number.isFinite(opts.maxAgeDays) || opts.maxAgeDays < 0) throw new Error("--max-age-days must be >= 0");

  opts.minLikes = Number(opts.minLikes);
  if (!Number.isFinite(opts.minLikes) || opts.minLikes < 0) throw new Error("--min-likes must be >= 0");

  opts.exclude = String(opts.exclude || "")
    .split(",")
    .map((u) => u.trim().replace(/^@/, "").toLowerCase())
    .filter(Boolean);
  opts.exclude = [...new Set(opts.exclude)];

  const framesNum = Number(opts.frames);
  if (!Number.isInteger(framesNum) || framesNum < 1 || framesNum > 12) {
    throw new Error("--frames must be an integer between 1 and 12");
  }
  opts.frames = clampFrames(framesNum);

  return opts;
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function scorePost(post, matchedKeywords, keywordsCount, maxAgeDays, ageDays) {
  let recency;
  if (maxAgeDays > 0) {
    recency = 40 * Math.max(0, 1 - ageDays / maxAgeDays);
  } else {
    recency = ageDays <= 30 ? 40 : 40 * Math.max(0, 1 - (ageDays - 30) / (365 - 30));
  }
  const likes = Math.max(0, Number(post.like_count ?? 0) || 0);
  const comments = Math.max(0, Number(post.comment_count ?? 0) || 0);
  const engagement = Math.min(40, 10 * Math.log10(likes + 1) + 15 * Math.log10(comments + 1));
  const relevance = keywordsCount > 0 ? 20 * (matchedKeywords.length / keywordsCount) : 0;

  const breakdown = {
    recency: round2(recency),
    engagement: round2(engagement),
    relevance: round2(relevance),
  };
  return { score: round2(breakdown.recency + breakdown.engagement + breakdown.relevance), score_breakdown: breakdown };
}

async function mapWithConcurrency(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (true) {
      const idx = next++;
      if (idx >= items.length) return;
      results[idx] = await fn(items[idx], idx);
    }
  }
  const workers = [];
  for (let i = 0; i < Math.min(limit, items.length); i++) workers.push(worker());
  await Promise.all(workers);
  return results;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const searchLimit = Math.min(50, Math.max(12, Math.ceil(opts.limit * 1.5)));

  const seen = opts.newOnly ? await getSeen() : null;
  const excludeSet = new Set(opts.exclude);

  const searchResults = await Promise.all(
    opts.keywords.map((kw) => searchPopular(kw, { limit: searchLimit })),
  );

  const candidates = [];
  const seenCodes = new Set();
  for (const result of searchResults) {
    for (const p of result.posts || []) {
      if (!p?.code || seenCodes.has(p.code)) continue;
      seenCodes.add(p.code);
      if (p.author && excludeSet.has(String(p.author).toLowerCase())) continue;
      if (seen && Object.prototype.hasOwnProperty.call(seen, p.code)) continue;
      candidates.push(p);
    }
  }

  const details = await mapWithConcurrency(candidates, 4, async (cand) => {
    try {
      return await fetchPostDetail(cand.code);
    } catch (err) {
      process.stderr.write(`skip ${cand.code}: ${err?.message || err}\n`);
      return null;
    }
  });

  const now = Date.now();
  const keywordsCount = opts.keywords.length;
  const lowerKeywords = opts.keywords.map((k) => k.toLowerCase());
  const scored = [];

  for (const post of details) {
    if (!post || !post.code) continue;
    if (post.commenting_disabled === true) continue;
    if (!post.taken_at) continue;
    const takenMs = Date.parse(post.taken_at);
    if (!Number.isFinite(takenMs)) continue;
    const ageDays = Math.max(0, (now - takenMs) / 86400000);
    if (opts.maxAgeDays > 0 && ageDays > opts.maxAgeDays) continue;
    const likes = Number(post.like_count ?? 0) || 0;
    if (likes < opts.minLikes) continue;

    const haystack = `${post.caption || ""} ${(post.hashtags || []).join(" ")}`.toLowerCase();
    const matchedKeywords = [];
    for (let i = 0; i < lowerKeywords.length; i++) {
      if (haystack.includes(lowerKeywords[i])) matchedKeywords.push(opts.keywords[i]);
    }

    const { score, score_breakdown } = scorePost(post, matchedKeywords, keywordsCount, opts.maxAgeDays, ageDays);
    scored.push({
      ...post,
      age_days: round2(ageDays),
      matched_keywords: matchedKeywords,
      score,
      score_breakdown,
      image: post.image,
      url: post.url,
      author: post.author,
      caption: post.caption,
      like_count: post.like_count,
      comment_count: post.comment_count,
      taken_at: post.taken_at,
      commenting_disabled: post.commenting_disabled,
    });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const bl = Number(b.like_count ?? 0) || 0;
    const al = Number(a.like_count ?? 0) || 0;
    if (bl !== al) return bl - al;
    return String(b.taken_at).localeCompare(String(a.taken_at));
  });

  const posts = scored.slice(0, opts.limit);

  const failedDownloads = new Set();
  if (opts.download) {
    const dir = opts.download;
    await mapWithConcurrency(posts, 4, async (post) => {
      try {
        await downloadPostAssets(post, dir, {
          video: !opts.noVideo,
          frames: opts.frames,
          transcribe: !opts.noTranscript,
        });
        const firstSlide = post.slides?.[0];
        post.local = firstSlide?.local || (post.image ? await download(post.image, path.join(dir, `${post.code}.jpg`)) : null);
        if (firstSlide?.video) post.video = firstSlide.video;
      } catch (err) {
        failedDownloads.add(post.code);
        process.stderr.write(`download failed ${post.code}: ${err?.message || err}\n`);
      }
    });
  }

  const result = {
    generated_at: nowIso(),
    keywords: opts.keywords,
    filters: {
      max_age_days: opts.maxAgeDays,
      min_likes: opts.minLikes,
      exclude: opts.exclude,
      new_only: opts.newOnly,
    },
    count: posts.length,
    posts,
  };

  if (!opts.noMarkSeen) {
    const seenPosts = posts.filter((p) => !failedDownloads.has(p.code));
    if (seenPosts.length > 0) await markSeen(seenPosts);
  }

  console.log(JSON.stringify(result, null, 2));
}

main().catch((err) => {
  process.stderr.write(`${err?.message || err}\n`);
  process.exit(1);
});
