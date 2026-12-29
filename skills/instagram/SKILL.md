---
name: instagram-agent
description: Research public Instagram profiles and posts, find niche-relevant posts to engage with, read captions and images, rank candidates, and draft or post guarded comments. Use when the user asks about an Instagram profile URL/username, niche growth, Instagram post analysis, or comments.
---

# Instagram Agent

Use the `instagram-agent` CLI or its MCP server (`instagram_feed`, `instagram_search`, `instagram_post`, `instagram_niche`, `instagram_comments`, `instagram_comment`, `instagram_track`, `instagram_health`).

Prefer MCP tools when connected. Otherwise run:

```bash
npx -y github:imnatann/instagram-agent <command> ...
# or globally installed:
instagram-agent <command> ...
```

## Workflows

### Analyze a profile
```bash
instagram-agent feed <profile-url-or-username> --limit 12 --download
```
Returns profile bio/followers, posts, captions, engagement, and downloaded slide images (paths in `slides[].local.file`). Read the images (`read` tool) to describe visual content.

### Find niche posts to comment on
```bash
instagram-agent niche --keywords "ai engineering,localllm" --limit 20 --max-age-days 30 --min-likes 50 --exclude myotherbrand
```
Returns ranked posts with `score`, `score_breakdown` (recency/engagement/relevance), `matched_keywords`, caption, engagement, timestamp, and `commenting_disabled`. Prefer posts that are recent, relevant, allow comments, and have active discussion. Use `--no-mark-seen` for exploration; omit it to dedupe later runs; `--new-only` skips posts already seen.

### Read comments before replying (requires cookies)
```bash
instagram-agent comments <post-url-or-shortcode> --limit 50
```
Requires `IG_COOKIE_FILE` or `~/.omp/agent/secrets/instagram-cookies.txt`.

### Comment safely
Always draft + show the user first:
```bash
instagram-agent comment <post-url-or-shortcode> "<comment text>"
```
That is a dry-run. Only when the user explicitly approves the exact text and target:
```bash
instagram-agent comment <post-url-or-shortcode> "<comment text>" --confirm
```
Never batch or spam; the tool enforces a kill switch (`IG_DISABLE_WRITES=1`), daily cap (default 10), minimum delay (default 60s), and audit log. If auth is missing the command fails with `AuthRequiredError`; tell the user how to set cookies rather than inventing them.

### Track growth
```bash
instagram-agent track snapshot <username>
instagram-agent track report <username>
```
Compare follower deltas over time and audit-log comments.

### Health check
```bash
instagram-agent health
```
Use before authenticated actions to verify cookies/session and write guards.

## Notes
- Logged-out features need no cookies: feed, search, post, niche, tracking snapshots, health (shows authenticated=false).
- Private/age-gated content and comments need valid Instagram session cookies.
- Comment text must be short (1–2200 chars), specific to the post caption/image, not generic.
- Respect Instagram's terms; automation carries account risk.
