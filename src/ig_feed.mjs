#!/usr/bin/env node
// Instagram logged-out profile feed: image + caption, no login.
// Usage: node ig_feed.mjs <username-or-url> [--limit N] [--profile-only] [--download [dir]]
import path from "node:path";
import {
  DOC_POSTS,
  IG_ORIGIN,
  fetchProfile,
  graphql,
  fetchPostDetail,
  normalizeMedia,
  download,
  ensureDir,
  writeJson,
  parseUsername,
} from "./ig_core.mjs";

async function posts(session, username, limit = 12) {
  const out = [];
  let after;
  while (out.length < limit) {
    const variables = {
      first: Math.min(12, limit - out.length),
      username,
      __relay_internal__pv__PolarisSEOIsCrawlerrelayprovider: false,
    };
    if (after) variables.after = after;
    const data = await graphql(session, {
      docId: DOC_POSTS,
      friendlyName: "PolarisLoggedOutDesktopWWWProfilePostsTabContentQuery",
      variables,
    });
    const conn = data?.xig_user_by_username?.polaris_ordered_timeline_connection;
    if (!conn) break;
    for (const { node: n } of conn.edges ?? []) {
      if (out.length >= limit) break;
      const m = n.product_type === "carousel_container" ? await fetchPostDetail(n.code, { session }) : normalizeMedia(n);
      out.push({
        code: m.code,
        url: m.url || `${IG_ORIGIN}/p/${m.code}/`,
        caption: m.caption,
        image: m.image,
        slides: m.slides,
        media_type: m.media_type,
        carousel_count: n.carousel_media_count ?? (m.slides.length > 1 ? m.slides.length : null),
        posted_at: m.taken_at ?? null,
        taken_at: m.taken_at,
        accessibility_caption: n.accessibility_caption ?? m.accessibility_caption ?? null,
        like_count: m.like_count,
        comment_count: m.comment_count,
        hashtags: m.hashtags,
      });
    }
    if (!conn.page_info?.has_next_page) break;
    after = conn.page_info.end_cursor;
  }
  return out;
}

const [usernameArg, ...rest] = process.argv.slice(2);
if (!usernameArg || usernameArg.startsWith("-")) {
  console.error("usage: node ig_feed.mjs <username-or-url> [--limit N] [--profile-only] [--download [dir]]");
  process.exit(2);
}

const username = parseUsername(usernameArg);
const limitArg = rest.indexOf("--limit");
let limit = 12;
if (limitArg >= 0) {
  const rawLimit = rest[limitArg + 1];
  const n = Number(rawLimit);
  if (rawLimit === undefined || rawLimit === "" || !Number.isInteger(n) || n <= 0) {
    console.error(
      `invalid --limit value\nusage: node ig_feed.mjs <username-or-url> [--limit N] [--profile-only] [--download [dir]]`,
    );
    process.exit(2);
  }
  limit = n;
}
const dlArg = rest.indexOf("--download");
const downloadDir =
  dlArg >= 0 && rest[dlArg + 1] && !rest[dlArg + 1].startsWith("--") ? rest[dlArg + 1] : `ig_feed_${username}`;

try {
  const { session, profile: p } = await fetchProfile(username);
  const profile = {
    username: p.username,
    full_name: p.full_name,
    bio: p.bio,
    followers: p.followers,
    following: p.following,
    is_private: p.is_private,
    profile_pic_url: p.profile_pic_url,
  };
  const result = {
    profile,
    posts: rest.includes("--profile-only") ? [] : await posts(session, username, limit),
  };

  if (dlArg >= 0) {
    await ensureDir(downloadDir);
    if (p.profile_pic_url) {
      result.profile.profile_pic = await download(p.profile_pic_url, path.join(downloadDir, "profile.jpg"));
    }
    for (const post of result.posts) {
      for (const s of post.slides ?? []) {
        if (!s.image) continue;
        const name = post.slides.length > 1 ? `slide-${String(s.index).padStart(2, "0")}-${s.code}.jpg` : `${post.code}.jpg`;
        s.local = await download(s.image, path.join(downloadDir, name));
      }
    }
    await writeJson(path.join(downloadDir, "manifest.json"), result);
  }
  console.log(JSON.stringify(result, null, 2));
} catch (err) {
  console.error(err?.message || String(err));
  process.exit(1);
}
