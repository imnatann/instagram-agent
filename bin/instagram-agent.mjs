#!/usr/bin/env node
// Harness-agnostic CLI: `instagram-agent <command> ...` or `instagram-agent mcp`.
const cmd = process.argv[2];
if (cmd === "mcp") {
  await import("../src/mcp.mjs");
} else {
  await import("../src/ig.mjs");
}
