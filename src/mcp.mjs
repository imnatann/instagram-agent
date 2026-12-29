#!/usr/bin/env node
// Minimal zero-dependency MCP stdio server for the instagram-agent CLIs.
// Newline-delimited JSON-RPC 2.0 on stdin/stdout.
import fs from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { CACHE_ROOT, parseShortcode, parseUsername } from "./ig_core.mjs";
import { mediaFilesFromPost, clampFrames } from "./ig_video.mjs";

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.join(SRC_DIR, "..");
const PKG = JSON.parse(await fs.readFile(path.join(ROOT_DIR, "package.json"), "utf8"));
const DOWNLOAD_ROOT = path.join(CACHE_ROOT, "downloads");

function runScript(script, args = [], timeoutMs = 240000) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(SRC_DIR, script), ...args], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`${script} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error((stderr || stdout || `${script} exited ${code}`).trim()));
        return;
      }
      try {
        resolve(JSON.parse(stdout));
      } catch {
        reject(new Error(`${script} returned non-JSON stdout: ${stdout.slice(0, 400)}`));
      }
    });
  });
}

function safeName(value, fallback = "item") {
  const clean = String(value ?? "").replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 80);
  return clean || fallback;
}

async function imagesFromFiles(files, max = 24) {
  const content = [];
  const unique = [...new Set(files.filter(Boolean))];
  for (const file of unique.slice(0, max)) {
    try {
      const data = await fs.readFile(file);
      const ext = path.extname(file).toLowerCase();
      const mimeType = ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
      content.push({ type: "image", data: data.toString("base64"), mimeType });
    } catch {
      // skip missing/unreadable local image; text result still lists the path
    }
  }
  return content;
}

const TOOLS = [
  {
    name: "instagram_feed",
    description:
      "Fetch a public Instagram profile feed from a profile URL or username. Returns profile, captions, engagement, and all carousel slide images for viewing.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Profile URL (https://www.instagram.com/<user>/) or username" },
        limit: { type: "integer", minimum: 1, maximum: 50, default: 12, description: "Max posts" },
        include_images: { type: "boolean", default: true, description: "Return slide/video-frame images as MCP image content blocks" },
        include_video: { type: "boolean", default: true, description: "Analyze videos (frames + audio transcript) when present" },
        frames: { type: "integer", minimum: 1, maximum: 12, default: 6, description: "Video frames to sample per video" },
      },
      required: ["url"],
    },
  },
  {
    name: "instagram_search",
    description:
      "Search Instagram popular posts by keyword, hashtag, or tag URL. Returns posts with author, caption, image URL, hashtags, related keywords, pagination info.",
    inputSchema: {
      type: "object",
      properties: {
        keyword: { type: "string", description: "Keyword, #hashtag, or /explore/tags/<tag>/ URL" },
        limit: { type: "integer", minimum: 1, maximum: 50, default: 12 },
        new_only: { type: "boolean", default: false, description: "Exclude posts already seen in local cache" },
        mark_seen: { type: "boolean", default: false, description: "Record returned posts in seen cache" },
        include_images: { type: "boolean", default: false, description: "Download and return images / video frames" },
        include_video: { type: "boolean", default: true, description: "Analyze video results when images are requested" },
        frames: { type: "integer", minimum: 1, maximum: 12, default: 6 },
      },
      required: ["keyword"],
    },
  },
  {
    name: "instagram_post",
    description:
      "Fetch one Instagram post by URL or shortcode: caption, hashtags, like/comment counts, taken_at, media type, commenting_disabled, and carousel slides.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Post URL or shortcode" },
        include_images: { type: "boolean", default: true, description: "Return slide/video-frame images as MCP image content blocks" },
        include_video: { type: "boolean", default: true, description: "Analyze the video (sampled frames + audio transcript)" },
        include_transcript: { type: "boolean", default: true, description: "Transcribe audio when whisper is installed" },
        frames: { type: "integer", minimum: 1, maximum: 12, default: 6, description: "Video frames to sample" },
      },
      required: ["url"],
    },
  },
  {
    name: "instagram_niche",
    description:
      "Find niche-relevant Instagram posts from keywords: searches each keyword, enriches with post details, filters by age/likes/comments-disabled, and ranks by recency, engagement, and keyword relevance. Ideal for selecting posts to engage with.",
    inputSchema: {
      type: "object",
      properties: {
        keywords: { oneOf: [{ type: "string" }, { type: "array", items: { type: "string" } }], description: "Comma-separated keywords, array, or hashtags" },
        limit: { type: "integer", minimum: 1, maximum: 50, default: 20 },
        max_age_days: { type: "integer", minimum: 0, default: 30, description: "0 disables age filtering" },
        min_likes: { type: "integer", minimum: 0, default: 0 },
        exclude: { oneOf: [{ type: "string" }, { type: "array", items: { type: "string" } }], description: "Usernames to exclude" },
        new_only: { type: "boolean", default: false },
        mark_seen: { type: "boolean", default: false },
        include_images: { type: "boolean", default: false },
        include_video: { type: "boolean", default: true },
        frames: { type: "integer", minimum: 1, maximum: 12, default: 6 },
      },
      required: ["keywords"],
    },
  },
  {
    name: "instagram_comments",
    description:
      "Read comments for an Instagram post. Requires authenticated cookies (IG_COOKIE_FILE or ~/.omp/agent/secrets/instagram-cookies.txt).",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Post URL or shortcode" },
        limit: { type: "integer", minimum: 1, default: 50 },
      },
      required: ["url"],
    },
  },
  {
    name: "instagram_comment",
    description:
      "Post a comment on an Instagram post. Dry-run by default (no network write); pass confirm=true to actually post. Requires authenticated cookies; enforces kill switch, daily rate limit, minimum delay, and audit log.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Post URL or shortcode" },
        text: { type: "string", minLength: 1, maxLength: 2200 },
        confirm: { type: "boolean", default: false, description: "Set true to perform the write" },
      },
      required: ["url", "text"],
    },
  },
  {
    name: "instagram_track",
    description:
      "Track Instagram profile growth: snapshot follower/following counts for a username, or report deltas plus comment audit summary.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["snapshot", "report"], default: "report" },
        username: { type: "string", description: "Profile URL or username (required for snapshot)" },
      },
      required: ["action"],
    },
  },
  {
    name: "instagram_health",
    description: "Check Instagram session/auth state, cookie source, GraphQL reachability, write guards, and rate-limit status.",
    inputSchema: { type: "object", properties: {} },
  },
];

async function callTool(name, args = {}) {
  const a = args && typeof args === "object" ? args : {};
  if (name === "instagram_feed") {
    if (!a.url) throw new Error("url is required");
    const username = parseUsername(a.url);
    const limit = Math.min(50, Math.max(1, Math.floor(Number(a.limit ?? 12)) || 12));
    const dir = path.join(DOWNLOAD_ROOT, `feed-${safeName(username)}`);
    const args = [a.url, "--limit", String(limit), "--download", dir];
    if (a.include_video === false) args.push("--no-video");
    if (Number.isInteger(Number(a.frames))) args.push("--frames", String(clampFrames(a.frames)));
    const result = await runScript("ig_feed.mjs", args, 420000);
    const content = [{ type: "text", text: JSON.stringify(result, null, 2) }];
    if (a.include_images !== false) {
      const files = (result.posts || []).flatMap((p) => mediaFilesFromPost(p));
      content.push(...(await imagesFromFiles(files)));
    }
    return { content };
  }

  if (name === "instagram_search") {
    if (!a.keyword) throw new Error("keyword is required");
    const limit = Math.min(50, Math.max(1, Math.floor(Number(a.limit ?? 12)) || 12));
    const includeImages = a.include_images === true;
    const args = [String(a.keyword), "--limit", String(limit)];
    if (a.new_only === true) args.push("--new-only");
    if (a.mark_seen === true) args.push("--mark-seen");
    if (includeImages) args.push("--download", path.join(DOWNLOAD_ROOT, `search-${safeName(a.keyword)}`));
    if (a.include_video === false) args.push("--no-video");
    if (Number.isInteger(Number(a.frames))) args.push("--frames", String(clampFrames(a.frames)));
    const result = await runScript("ig_search.mjs", args, 420000);
    const content = [{ type: "text", text: JSON.stringify(result, null, 2) }];
    if (includeImages) {
      content.push(...(await imagesFromFiles((result.posts || []).flatMap((p) => mediaFilesFromPost(p)))));
    }
    return { content };
  }

  if (name === "instagram_post") {
    if (!a.url) throw new Error("url is required");
    const includeImages = a.include_images !== false;
    const args = [a.url];
    if (includeImages) {
      const code = parseShortcode(a.url);
      args.push("--download", path.join(DOWNLOAD_ROOT, `post-${safeName(code)}`));
    } else if (a.include_video !== false) {
      args.push("--download", path.join(DOWNLOAD_ROOT, `post-${safeName(parseShortcode(a.url))}`));
    }
    if (a.include_video === false) args.push("--no-video");
    if (a.include_transcript === false) args.push("--no-transcript");
    if (Number.isInteger(Number(a.frames))) args.push("--frames", String(clampFrames(a.frames)));
    const result = await runScript("ig_post.mjs", args, 420000);
    const content = [{ type: "text", text: JSON.stringify(result, null, 2) }];
    if (includeImages) {
      content.push(...(await imagesFromFiles(mediaFilesFromPost(result))));
    }
    return { content };
  }

  if (name === "instagram_niche") {
    if (!a.keywords || (Array.isArray(a.keywords) && a.keywords.length === 0)) throw new Error("keywords is required");
    const keywords = Array.isArray(a.keywords) ? a.keywords.join(",") : String(a.keywords);
    const limit = Math.min(50, Math.max(1, Math.floor(Number(a.limit ?? 20)) || 20));
    const maxAge = Number.isFinite(Number(a.max_age_days)) ? Math.max(0, Math.floor(Number(a.max_age_days))) : 30;
    const minLikes = Number.isFinite(Number(a.min_likes)) ? Math.max(0, Math.floor(Number(a.min_likes))) : 0;
    const exclude = Array.isArray(a.exclude) ? a.exclude.join(",") : a.exclude ? String(a.exclude) : "";
    const includeImages = a.include_images === true;
    const args = ["--keywords", keywords, "--limit", String(limit), "--max-age-days", String(maxAge), "--min-likes", String(minLikes)];
    if (exclude) args.push("--exclude", exclude);
    if (a.new_only === true) args.push("--new-only");
    if (a.mark_seen !== true) args.push("--no-mark-seen");
    if (a.include_video === false) args.push("--no-video");
    if (Number.isInteger(Number(a.frames))) args.push("--frames", String(clampFrames(a.frames)));
    if (includeImages) args.push("--download", path.join(DOWNLOAD_ROOT, `niche-${safeName(keywords.split(",")[0])}`));
    const result = await runScript("ig_niche.mjs", args, 420000);
    const content = [{ type: "text", text: JSON.stringify(result, null, 2) }];
    if (includeImages) {
      content.push(...(await imagesFromFiles((result.posts || []).flatMap((p) => mediaFilesFromPost(p)))));
    }
    return { content };
  }

  if (name === "instagram_comments") {
    if (!a.url) throw new Error("url is required");
    const limit = Math.min(200, Math.max(1, Math.floor(Number(a.limit ?? 50)) || 50));
    const result = await runScript("ig_comments.mjs", [a.url, "--limit", String(limit)]);
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
  }

  if (name === "instagram_comment") {
    if (!a.url) throw new Error("url is required");
    if (typeof a.text !== "string" || !a.text.trim()) throw new Error("text is required");
    const args = [a.url, a.text];
    if (a.confirm === true) args.push("--confirm");
    else args.push("--dry-run");
    const result = await runScript("ig_comment.mjs", args);
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
  }

  if (name === "instagram_track") {
    const action = a.action === "snapshot" ? "snapshot" : "report";
    const args = [action];
    if (a.username) args.push(String(a.username));
    const result = await runScript("ig_track.mjs", args);
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
  }

  if (name === "instagram_health") {
    const result = await runScript("ig_health.mjs", []);
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
  }

  throw new Error(`unknown tool: ${name}`);
}

function send(message) {
  process.stdout.write(JSON.stringify(message) + "\n");
}

async function handleRequest(msg) {
  const { id, method, params } = msg;
  const hasId = id !== undefined && id !== null;

  try {
    if (method === "initialize") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: (params && params.protocolVersion) || "2024-11-05",
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "instagram-agent", version: PKG.version },
        },
      };
    }
    if (method === "ping") return { jsonrpc: "2.0", id, result: {} };
    if (method === "tools/list") return { jsonrpc: "2.0", id, result: { tools: TOOLS } };
    if (method === "tools/call") {
      const name = params?.name;
      const args = params?.arguments || {};
      try {
        const result = await callTool(name, args);
        return { jsonrpc: "2.0", id, result };
      } catch (err) {
        return {
          jsonrpc: "2.0",
          id,
          result: { isError: true, content: [{ type: "text", text: err?.message || String(err) }] },
        };
      }
    }
    if (method === "resources/list") return { jsonrpc: "2.0", id, result: { resources: [] } };
    if (method === "prompts/list") return { jsonrpc: "2.0", id, result: { prompts: [] } };
    if (method === "resources/templates/list") return { jsonrpc: "2.0", id, result: { resourceTemplates: [] } };
    if (method && method.startsWith("notifications/")) return null;
    if (!hasId) return null;
    return { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } };
  } catch (err) {
    if (!hasId) return null;
    return { jsonrpc: "2.0", id, error: { code: -32603, message: err?.message || String(err) } };
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let chain = Promise.resolve();
rl.on("line", (line) => {
  const text = line.trim();
  if (!text) return;
  chain = chain.then(async () => {
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      return;
    }
    const requests = Array.isArray(msg) ? msg : [msg];
    for (const req of requests) {
      const response = await handleRequest(req);
      if (response) send(response);
    }
  });
});
