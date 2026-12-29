# [![Instagram Agent — CLI and MCP server by @natan.gguf](docs/banner.svg)](https://www.instagram.com/natan.gguf/)

**Instagram Agent** is a zero-dependency CLI and MCP server for Instagram research. Search public posts by hashtag, download carousel images and captions, and track follower changes. Use JSON in your own scripts or inspect slides in Claude Code, Codex, and Cursor.

[Quick start](#quick-start) · [CLI examples](#cli-examples) · [MCP setup](#set-up-the-instagram-mcp-server) · [Comments](#comments) · [Configuration](#configuration) · [MIT license](LICENSE)

## Quick start

You'll need **Node.js 20+**, npm, and Git. Try this public carousel without an Instagram login or API key.

```bash
npx -y github:imnatann/instagram-agent post DhgSz2okw_E --download ./carousel
```

This downloads [@natan.gguf’s carousel](https://www.instagram.com/p/DhgSz2okw_E/) featured in the banner. The CLI prints the post as JSON and saves seven numbered images. The manifest pairs each slide with its file path and includes the post caption, hashtags, and engagement counts.

```text
carousel/
├── manifest.json
├── slide-01-DhgSzU8tdZw.jpg
├── slide-02-DhgSzYlsftL.jpg
│   …
└── slide-07-DhgSzYfgiN9.jpg
```

Replace `DhgSz2okw_E` with a public post URL or shortcode. Install globally for the shorter commands below.

```bash
npm install -g github:imnatann/instagram-agent
instagram-agent help
```

## CLI examples

### Search by hashtag and rank posts

Use `search` to see popular posts for one keyword or hashtag. Use `niche` to combine searches, remove duplicates, and rank the results.

```bash
instagram-agent search "#localllm" --limit 5
instagram-agent niche --keywords "localllm,ollama" --max-age-days 7 --min-likes 25 --limit 10
```

Here, `niche` selects up to ten posts from the past week with at least 25 likes and skips posts with comments disabled. Each result includes `matched_keywords` and a `score_breakdown` out of 100.

| Signal | Max | How it works |
| --- | ---: | --- |
| Recency | 40 | Newer posts score higher within the age window. |
| Engagement | 40 | Likes and comments count on a logarithmic scale, with more weight on comments. |
| Relevance | 20 | Share of keywords found in the caption or hashtags. Here, each match earns 10 points. |

Add `--exclude user1,user2` to skip authors or `--max-age-days 0` to remove the age cutoff.

Use `--new-only` to skip posts in your local history. The CLI records `niche` results unless you pass `--no-mark-seen`. For `search`, opt in with `--mark-seen`.

### Export a profile feed

```bash
instagram-agent feed natan.gguf --profile-only
instagram-agent feed natan.gguf --limit 5 --download ./feed
```

The first command returns the bio, follower count, and following count. The second also saves the profile picture, post images, and a manifest. Use `posts[].slides[].local.file` to match each image to its post. For a single `post`, the path is `slides[].local.file`.

With `--download`, `search` and `niche` save one preview image per post at `local.file`. Use `post` or `feed` for the full carousel.

### Analyze videos (reels, clips, carousel video slides)

A video post or reel is downloaded as MP4, sampled into frames with `ffmpeg`, and its audio is transcribed with `whisper.cpp`. The result includes `slides[].video.frames[]` (JPEG paths + timestamps), `slides[].video.transcript`, `duration_sec`, and `transcription.status`.

```bash
# One-time install of optional ffmpeg + whisper.cpp + model into the cache dir
instagram-agent setup
instagram-agent setup --check          # report capability paths without installing

# Video analysis runs automatically when --download is used
instagram-agent post DV79WToDXwb --download ./reel --frames 6
instagram-agent post https://www.instagram.com/reel/DV79WToDXwb/ --download ./reel --no-transcript
instagram-agent feed someuser --limit 5 --download ./feed --frames 4
```

Options (available on `post`, `feed`, `search`, `niche` and their MCP tools):

| Option | Default | Meaning |
| --- | --- | --- |
| `--frames N` | `6` | Frames sampled per video (1–12; capped at 12 in MCP) |
| `--no-video` | video on | Download poster/slides only, skip MP4 and analysis |
| `--no-transcript` | transcript on | Extract frames but skip audio transcription |

Without `setup`, video posts still download their poster image and JSON metadata, and `slides[].video.status` is `no_ffmpeg` or `no_whisper` with a hint. Set `IG_FFMPEG`, `IG_WHISPER_CMD`, or `IG_WHISPER_MODEL` to reuse binaries/models you already have. macOS users without a prebuilt whisper archive can `brew install whisper-cpp` and set `IG_WHISPER_CMD=whisper-cli`.

MCP `instagram_post`, `instagram_feed`, `instagram_search` (with `include_images: true`), and `instagram_niche` (with `include_images: true`) return the sampled video frames as `image` content blocks alongside the poster. The transcript is in the JSON text block.

### Track follower changes

```bash
instagram-agent track snapshot natan.gguf
instagram-agent track report natan.gguf
```

Run `snapshot` again later. The report compares the first and latest local snapshots. Its comment summary covers **all accounts** in the local audit log.

## Set up the Instagram MCP server

These clients start the local Model Context Protocol server over stdio using `npx`. A global install also provides `instagram-mcp` and `instagram-agent mcp`.

<details>
<summary><strong>Claude Code</strong></summary>

```bash
claude mcp add instagram -- npx -y github:imnatann/instagram-agent mcp
```

</details>

<details>
<summary><strong>Codex</strong></summary>

Add this entry to `~/.codex/config.toml`.

```toml
[mcp_servers.instagram]
command = "npx"
args = ["-y", "github:imnatann/instagram-agent", "mcp"]
```

</details>

<details>
<summary><strong>Claude Desktop, Cursor, and omp</strong></summary>

Merge the `instagram` entry into `mcpServers` in your client's configuration file.

- Claude Desktop uses `claude_desktop_config.json`.
- Cursor uses `.cursor/mcp.json`.
- omp uses `~/.omp/agent/mcp.json` with `"type": "stdio"` inside the `instagram` entry.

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

</details>

Once connected, try this prompt with a client that can read images.

> Open Instagram post DhgSz2okw_E. Compare the seven slides with the caption. Which steps appear only in the images? Cite slide numbers.

### MCP tools

| Tool | Example arguments |
| --- | --- |
| `instagram_feed` | `{"url": "natan.gguf", "limit": 3}` |
| `instagram_search` | `{"keyword": "#localllm", "limit": 5}` |
| `instagram_post` | `{"url": "DhgSz2okw_E"}` |
| `instagram_niche` | `{"keywords": ["localllm", "ollama"], "max_age_days": 7}` |
| `instagram_comments` | `{"url": "DhgSz2okw_E", "limit": 10}` |
| `instagram_comment` | `{"url": "DhgSz2okw_E", "text": "How did you test it?", "confirm": false}` |
| `instagram_track` | `{"action": "report", "username": "natan.gguf"}` |
| `instagram_health` | `{}` |

- **Images** — Feed and post tools return up to 24 images per call by default (slides, posters, and sampled video frames). Set `include_images: false` for text only. Search and niche return text unless you set `include_images: true`. Video options: `include_video` (default `true`), `include_transcript` (default `true`), `frames` (default `6`, max `12`).
- **History** — Both search tools default to `mark_seen: false` over MCP. Use `mark_seen: true` to record results and `new_only: true` to skip recorded posts.

If your client supports skills, copy [the Instagram skill](skills/instagram/SKILL.md) into its skills directory as `instagram-agent/SKILL.md`.

## Comments

Preview a comment on a public post without logging in. This fetches the post and returns `dryRun: true` with the target, text, and any warnings.

```bash
instagram-agent comment DhgSz2okw_E "How did you test the citations?"
```

**Reading comments and posting a comment require an Instagram session.** Store your Instagram cookies outside the repository at `~/.omp/agent/secrets/instagram-cookies.txt` or set `IG_COOKIE_FILE` to an absolute path. Supported formats include Netscape cookies.txt, a JSON object, a browser cookie export array, and a raw cookie header.

```bash
instagram-agent health --strict
instagram-agent comments DhgSz2okw_E --limit 10
```

Review the post and exact text before adding `--confirm` to the preview command or setting `confirm: true` in MCP. Either option sends the comment immediately if the checks pass.

> [!IMPORTANT]
> For a read-only setup, set `IG_DISABLE_WRITES=1` in the environment that starts the CLI or MCP server. Keep session cookies out of Git, chat prompts, and issue reports.

## Configuration

| Environment variable | Default | Purpose |
| --- | --- | --- |
| `IG_COOKIE_FILE` | [Default path](#comments) | Location of the session cookie file |
| `IG_DISABLE_WRITES` | Unset | Set to `1` to block comment submission |
| `IG_MAX_COMMENTS_PER_DAY` | `10` | Maximum attempts per UTC day |
| `IG_MIN_COMMENT_DELAY_MS` | `60000` | Minimum delay between attempts in milliseconds |
| `IG_COMMENT_DOC_ID` | Unset | Optional GraphQL mutation ID for posting comments |
| `IG_ORIGIN` | `https://www.instagram.com` | Test server override. Use mock cookies only. |
| `IG_CACHE_DIR` | `~/.omp/agent/cache/instagram-feed` | Override local cache, downloads, and optional tool directory |
| `IG_FFMPEG` | Auto | Path to an existing `ffmpeg` binary |
| `IG_WHISPER_CMD` | Auto | Path to an existing `whisper-cli` / `main` binary |
| `IG_WHISPER_MODEL` | Auto | Path to an existing whisper.cpp `ggml-*.bin` model |

Local state lives in `~/.omp/agent/cache/instagram-feed/`. This includes `seen.json`, `tracking/`, MCP `downloads/`, and the following write controls.

- Create a file named `KILL_SWITCH` in this directory to block posting across local clients.
- `comment-rate.json` counts attempts before submission, including failed requests. Corrupt rate data blocks posting.
- `audit.jsonl` records submitted comment text, post identifiers, and the outcome of each request.

### Troubleshooting

Run `instagram-agent health` to check connectivity, cookie detection, write limits, and a `video` section with ffmpeg/whisper/model paths and `ready`. An `authenticated` value of `true` means a session cookie was found. Instagram may still reject an expired session.

For video issues, run `instagram-agent setup --check`. If `ready` is `false`, run `instagram-agent setup` or set the `IG_FFMPEG` / `IG_WHISPER_CMD` / `IG_WHISPER_MODEL` overrides. `transcription.status` reports `ok`, `no_ffmpeg`, `no_whisper`, `no_model`, `disabled`, or `error`.

If public requests fail, check `bootstrapStatus` and `graphqlError`. Instagram can restrict logged-out access or change its web endpoints. The query IDs and web revision are in [`src/ig_core.mjs`](src/ig_core.mjs).

## Development

```bash
git clone https://github.com/imnatann/instagram-agent.git
cd instagram-agent
node bin/instagram-agent.mjs help
npm test
```

The [tests](test/ig_test.mjs) check public posts live and simulate comment submission on a local server. To skip live checks, run `IG_TEST_OFFLINE=1 npm test` in Bash or set `$env:IG_TEST_OFFLINE = "1"` before `npm test` in PowerShell. The optional video tools (`ffmpeg` and `whisper.cpp`) are downloaded by `instagram-agent setup` into the cache directory, not npm dependencies.

## License

[MIT](LICENSE) © imnatann. This project is independent of Instagram and Meta. Follow Instagram's terms and respect creators' rights when using downloaded content.
