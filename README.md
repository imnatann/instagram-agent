# instagram-agent

Harness-agnostic Instagram research and growth toolkit: a zero-dependency **CLI** and **MCP stdio server** for public profile feeds, niche post discovery, captions + carousel images, comment reading, guarded commenting, and growth tracking.

Works with any harness that can run a shell command or speak MCP (omp, Claude Code/Desktop, Codex, Cursor, etc.).

## Features

- **Profile feed** — bio/profile data, posts, captions, hashtags, engagement, carousel slides, image downloads + `manifest.json`.
- **Keyword/hashtag search** — Instagram popular-search posts, pagination, related keywords, descriptions.
- **Post detail** — likes, comments, timestamp, hashtags, carousel slides, `commenting_disabled`.
- **Niche finder** — multi-keyword search + detail enrichment + recency/engagement/relevance ranking; filters by age, likes, excluded authors, seen cache.
- **Comments read** — authenticated, paginated comments.
- **Guarded comment write** — dry-run by default, `--confirm` to post; kill switch, daily cap, minimum delay, attempt-before-POST, audit log.
- **Tracking** — follower/following snapshots + deltas and comment audit summary.
- **Health check** — auth/cookie state, GraphQL reachability, write guards, rate state.
- **MCP server** — 8 tools for MCP-native harnesses; returns text + image content blocks so vision models can read feed images directly.

## Install

Requires Node.js 20+.

### Direct from GitHub (no clone)

```bash
# CLI
npx -y github:imnatann/instagram-agent feed natan.gguf --limit 5

# MCP server (stdin/stdout)
npx -y github:imnatann/instagram-agent mcp
```

### Global install

```bash
npm install -g github:imnatann/instagram-agent
instagram-agent feed natan.gguf --limit 5
instagram-mcp          # or: instagram-agent mcp
```

### Local clone

```bash
git clone https://github.com/imnatann/instagram-agent.git
cd instagram-agent
npm link               # exposes instagram-agent and instagram-mcp
npm test
```

## CLI usage

```bash
instagram-agent help
instagram-agent feed <username|url> [--limit N] [--profile-only] [--download [dir]]
instagram-agent search <keyword|#tag|url> [--limit N] [--download [dir]] [--new-only] [--mark-seen]
instagram-agent post <post-url|shortcode> [--download [dir]]
instagram-agent niche --keywords "ai engineering,localllm" [--limit 20] [--max-age-days 30] \
  [--min-likes 0] [--exclude user1,user2] [--new-only] [--no-mark-seen] [--download [dir]]
instagram-agent comments <post-url|shortcode> [--limit N]
instagram-agent comment <post-url|shortcode> "<text>" [--confirm] [--dry-run]
instagram-agent track snapshot <username>
instagram-agent track report [username]
instagram-agent health [--strict]
```

All commands print JSON to stdout and errors to stderr. Downloads go to the given dir or a default local dir; image files are listed in the JSON under `local.file` (or `slides[].local.file`).

## MCP setup

The server speaks newline-delimited JSON-RPC over stdio. Run it with `npx -y github:imnatann/instagram-agent mcp` (or globally installed `instagram-mcp` / `instagram-agent mcp`).

### omp (`~/.omp/agent/mcp.json`)

```json
{
  "mcpServers": {
    "instagram": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "github:imnatann/instagram-agent", "mcp"]
    }
  }
}
```

### Claude Code / Claude Desktop

```bash
claude mcp add instagram -- npx -y github:imnatann/instagram-agent mcp
```

Or in `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "instagram": {
      "command": "npx",
      "args": ["-y", "github:imnatann/instagram-agent", "mcp"]
    }
  }
}
```

### Codex (`~/.codex/config.toml`)

```toml
[mcp_servers.instagram]
command = "npx"
args = ["-y", "github:imnatann/instagram-agent", "mcp"]
```

### Cursor (`.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "instagram": {
      "command": "npx",
      "args": ["-y", "github:imnatann/instagram-agent", "mcp"]
    }
  }
}
```

### MCP tools

`instagram_feed`, `instagram_search`, `instagram_post`, `instagram_niche`, `instagram_comments`, `instagram_comment`, `instagram_track`, `instagram_health`.

`instagram_feed` and `instagram_post` return slide images as MCP `image` content blocks by default (`include_images: false` to disable). `instagram_search`/`instagram_niche` default to text-only; set `include_images: true` to download and return images.

## Skills / agent instructions

`skills/instagram/SKILL.md` is a portable skill file. Copy or symlink it into a skill-aware harness (e.g. `~/.omp/agent/skills/instagram-agent/`, `.claude/skills/instagram-agent/`). It instructs the agent to use the CLI/MCP tools for discovery, ranking, and guarded comments.

## Authentication (optional, only for comments / private content)

Logged-out discovery, search, post details, and images need no login. Reading/posting comments needs Instagram session cookies:

```bash
export IG_COOKIE_FILE=/path/to/instagram-cookies.txt   # or ~/.omp/agent/secrets/instagram-cookies.txt
```

Accepted formats:
- JSON object `{ "sessionid": "...", "csrftoken": "...", "ds_user_id": "..." }`
- JSON array of `{ "name", "value", "domain" }` (browser extension export)
- Netscape `cookies.txt` (exported from a browser)
- raw `Cookie:` header string

Only cookies for `instagram.com` are loaded; cookie values are never printed. **Never commit cookie files** (`.gitignore` excludes common names).

## Safety controls for posting

- **Dry-run by default** — `instagram-agent comment ...` never writes unless `--confirm` / MCP `confirm: true`.
- **Kill switch** — set `IG_DISABLE_WRITES=1`, or create `~/.omp/agent/cache/instagram-feed/KILL_SWITCH`.
- **Rate limit** — `IG_MAX_COMMENTS_PER_DAY` (default 10) and `IG_MIN_COMMENT_DELAY_MS` (default 60000). Attempts are recorded before the request; corrupt rate state fails closed.
- **Audit log** — append-only `~/.omp/agent/cache/instagram-feed/audit.jsonl` (success/failure, code, pk, text, error).
- **Dedup** — `seen.json` remembers analyzed post codes; `--new-only` skips seen posts.
- Instagram automation carries account-risk; keep volume low, write unique relevant comments, and review before posting.

## Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `IG_COOKIE_FILE` | `~/.omp/agent/secrets/instagram-cookies.txt` | Cookie jar for authenticated actions |
| `IG_DISABLE_WRITES` | unset | `1` disables all comment writes |
| `IG_MAX_COMMENTS_PER_DAY` | `10` | Daily write cap |
| `IG_MIN_COMMENT_DELAY_MS` | `60000` | Minimum delay between comment attempts |
| `IG_COMMENT_DOC_ID` | unset | Optional GraphQL mutation doc_id; otherwise uses `/api/v1/media/<pk>/comments/` |
| `IG_ORIGIN` | `https://www.instagram.com` | Override origin (used by tests/mocks) |

Cache/state lives under `~/.omp/agent/cache/instagram-feed/` (`seen.json`, `audit.jsonl`, `comment-rate.json`, `tracking/`, `downloads/`). Writes are atomic.

## Development / tests

```bash
npm test                       # 25+ tests (live smoke + mock auth server)
IG_TEST_OFFLINE=1 npm test     # offline only
```

The suite includes a local mock Instagram HTTP server that verifies authenticated comments read/write, kill switch, rate limits, and audit behavior without touching your account. No real comment is posted by tests.

## Notes and limits

- Logged-out API uses Relay `doc_id`s and `__rev` from the current Instagram web build; they can break when Instagram bumps revisions. Re-capture/update constants in `src/ig_core.mjs` when that happens.
- Public profiles/posts only when logged out; private/age-gated content requires valid cookies.
- This project is unaffiliated with Instagram/Meta. Use responsibly and in line with Instagram's Terms.

## License

MIT
