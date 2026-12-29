#!/usr/bin/env node
// Unified dispatcher for the Instagram feed CLIs.
// Usage: instagram-agent <command> [args...]
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const HERE = path.dirname(fileURLToPath(import.meta.url));

const COMMANDS = {
  feed: { file: "ig_feed.mjs", desc: "Profile feed (images + captions, no login)", usage: "instagram-agent feed <username-or-url> [--limit N] [--profile-only] [--download [dir]]" },
  search: { file: "ig_search.mjs", desc: "Popular search: keyword/hashtag/url -> posts", usage: "instagram-agent search <keyword|#tag|url> [--limit N] [--download [dir]] [--new-only] [--mark-seen]" },
  post: { file: "ig_post.mjs", desc: "Post detail + carousel slides + video analysis", usage: "instagram-agent post <post-url-or-shortcode> [--download [dir]] [--frames N] [--no-video] [--no-transcript]" },
  niche: { file: "ig_niche.mjs", desc: "Niche post finder: keywords -> scored, filtered ranking", usage: 'instagram-agent niche --keywords "ai engineering,localllm" [--limit 20] [--max-age-days 30]' },
  comments: { file: "ig_comments.mjs", desc: "Read comments for a post (authenticated)", usage: "instagram-agent comments <post-url-or-shortcode> [--limit N]" },
  comment: { file: "ig_comment.mjs", desc: "Post a comment (dry-run by default; --confirm writes)", usage: 'instagram-agent comment <post-url-or-shortcode> "<text>" [--confirm] [--dry-run]' },
  track: { file: "ig_track.mjs", desc: "Follower snapshot tracking + report", usage: "instagram-agent track <snapshot|report> ..." },
  health: { file: "ig_health.mjs", desc: "Cookie/session, GraphQL, write-guard and rate health check", usage: "instagram-agent health [--strict]" },
  setup: { file: "ig_setup.mjs", desc: "Install optional video analysis deps (ffmpeg + whisper.cpp + model)", usage: "instagram-agent setup [--check] [--force]" },
  mcp: { file: "mcp.mjs", desc: "Run the MCP stdio server", usage: "instagram-agent mcp" },
};

function usage() {
  const lines = [
    "usage: instagram-agent <command> [args...]",
    "",
    "Commands:",
    ...Object.entries(COMMANDS).map(([name, c]) => `  ${name.padEnd(9)} ${c.desc}\n            ${c.usage}`),
    `  ${"help".padEnd(9)} Show this help`,
    "",
    "All commands print JSON to stdout; errors go to stderr with a nonzero exit.",
  ];
  return lines.join("\n");
}

const [command, ...args] = process.argv.slice(2);

if (!command || command === "help" || command === "--help" || command === "-h") {
  process.stdout.write(usage() + "\n");
  process.exit(0);
}

const entry = Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : null;
if (!entry) {
  process.stderr.write(`unknown command: ${command}\n\n${usage()}\n`);
  process.exit(2);
}

const child = spawn(process.execPath, [path.join(HERE, entry.file), ...args], { stdio: "inherit" });

child.on("error", (err) => {
  process.stderr.write(`failed to run ${entry.file}: ${err.message}\n`);
  process.exit(1);
});

child.on("exit", (code, signal) => {
  if (signal) {
    process.stderr.write(`${entry.file} terminated by ${signal}\n`);
    process.exit(1);
  }
  process.exit(code ?? 0);
});
