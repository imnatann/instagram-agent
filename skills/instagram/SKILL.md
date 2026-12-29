---
name: instagram-agent
description: Research public Instagram profiles and posts, find niche-relevant posts to engage with, read captions, images, and videos (sampled frames + audio transcript), rank candidates, and draft or post guarded comments. Use when the user asks about an Instagram profile URL/username, niche growth, Instagram post/reel analysis, or comments.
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
Returns profile bio/followers, posts, captions, engagement, and downloaded slide images (paths in `slides[].local.file`). For videos it also downloads the MP4 and returns `slides[].video.frames[]` (JPEG paths + `time_sec`) and `slides[].video.transcript` when `instagram-agent setup` has installed ffmpeg + whisper.cpp. Read the images/frames (`read` tool) to describe visual content and use the transcript for spoken content.

If `slides[].video.status` or `transcription.status` is `no_ffmpeg`/`no_whisper`/`no_model`, run `instagram-agent setup` once (or set `IG_FFMPEG`, `IG_WHISPER_CMD`, `IG_WHISPER_MODEL`).

### Analyze a video post or reel
```bash
instagram-agent post <reel-url-or-shortcode> --download <dir> --frames 6
```
Returns poster, sampled frames (`slides[0].video.frames`), duration, audio info, and transcript (`slides[0].video.transcript`). MCP `instagram_post` returns the frames as `image` blocks automatically. Use `--no-transcript` for frames only, `--no-video` for poster only, `--frames 1-12` to control sampling.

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
- Video analysis requires optional ffmpeg + whisper.cpp installed by `instagram-agent setup`; check with `instagram-agent health` (`video.ready`).
- Comment text must be short (1–2200 chars), specific to the post caption/image, not generic.
- Respect Instagram's terms; automation carries account risk.
