// Shared Instagram logged-out + optional authenticated primitives.
// No dependencies beyond Node 20+ built-ins.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";
export const APP_ID = "936619743392459";
export const IG_ORIGIN = process.env.IG_ORIGIN || "https://www.instagram.com";
export const CACHE_ROOT = process.env.IG_CACHE_DIR || path.join(os.homedir(), ".omp", "agent", "cache", "instagram-feed");
export const DEFAULT_COOKIE_FILE =
  process.env.IG_COOKIE_FILE || path.join(os.homedir(), ".omp", "agent", "secrets", "instagram-cookies.txt");
export const KILL_SWITCH_FILE = path.join(CACHE_ROOT, "KILL_SWITCH");
export const AUDIT_FILE = path.join(CACHE_ROOT, "audit.jsonl");
export const SEEN_FILE = path.join(CACHE_ROOT, "seen.json");
export const RATE_FILE = path.join(CACHE_ROOT, "comment-rate.json");
export const CONFIG_FILE = path.join(CACHE_ROOT, "config.json");

export const DOC_PROFILE = "27981003384861049"; // PolarisLoggedOutDesktopWWWProfileRootContentQuery
export const DOC_POSTS = "29483846714553007"; // PolarisLoggedOutDesktopWWWProfilePostsTabContentQuery
export const DOC_POPULAR_SEARCH = "30322646710665946"; // PolarisLoggedOutPopularSearchPageQuery

export const baseHeaders = {
  "user-agent": UA,
  "accept-language": "en-US,en;q=0.9",
  "sec-ch-ua": '"Google Chrome";v="159", " Not;A Brand";v="99", "Chromium";v="159"',
  "sec-ch-ua-mobile": "?0",
  "sec-ch-ua-platform": '"Windows"',
};

export class IgError extends Error {
  constructor(message, { code = "ig_error", status = null, body = null } = {}) {
    super(message);
    this.name = "IgError";
    this.code = code;
    this.status = status;
    this.body = body;
  }
}

export class AuthRequiredError extends IgError {
  constructor(message = "Instagram authentication required (set IG_COOKIE_FILE or ~/.omp/agent/secrets/instagram-cookies.txt)") {
    super(message, { code: "auth_required" });
    this.name = "AuthRequiredError";
  }
}

export function nowIso() {
  return new Date().toISOString();
}

export function parseUsername(input) {
  if (!input) throw new IgError("username or profile URL required", { code: "invalid_input" });
  const raw = String(input).trim();
  let username;
  if (!/^https?:\/\//i.test(raw)) {
    username = raw.replace(/^@/, "").split(/[/?#]/)[0];
  } else {
    let u;
    try {
      u = new URL(raw);
    } catch {
      throw new IgError(`invalid profile URL: ${input}`, { code: "invalid_input" });
    }
    const segments = u.pathname.split("/").filter(Boolean);
    // /p/<code>/ and /reel/<code>/ are handled by parseShortcode, not here.
    username = segments[0] === "p" || segments[0] === "reel" || segments[0] === "reels" ? segments[1] : segments[0];
  }
  if (!username || username.includes("..") || !/^[A-Za-z0-9._]+$/.test(username)) {
    throw new IgError(`invalid username: ${input}`, { code: "invalid_input" });
  }
  return username;
}

export function parseShortcode(input) {
  if (!input) throw new IgError("post URL or shortcode required", { code: "invalid_input" });
  const raw = String(input).trim();
  let code;
  if (/^https?:\/\//i.test(raw)) {
    let u;
    try {
      u = new URL(raw);
    } catch {
      throw new IgError(`invalid post URL: ${input}`, { code: "invalid_input" });
    }
    const segments = u.pathname.split("/").filter(Boolean);
    const idx = segments.findIndex((s) => s === "p" || s === "reel" || s === "reels" || s === "tv");
    if (idx >= 0 && segments[idx + 1]) code = segments[idx + 1];
    else throw new IgError(`could not find post shortcode in URL: ${input}`, { code: "invalid_input" });
  } else {
    code = raw.split(/[/?#]/)[0];
  }
  if (!code || code.includes("..") || !/^[A-Za-z0-9_-]+$/.test(code)) {
    throw new IgError(`invalid post shortcode: ${input}`, { code: "invalid_input" });
  }
  return code;
}

export function parseKeyword(input) {
  if (!input) throw new IgError("keyword or hashtag required", { code: "invalid_input" });
  const raw = String(input).trim();
  let kw = raw;
  if (/^https?:\/\//i.test(raw)) {
    let u;
    try {
      u = new URL(raw);
    } catch {
      throw new IgError(`invalid keyword URL: ${input}`, { code: "invalid_input" });
    }
    const segments = u.pathname.split("/").filter(Boolean);
    const idx = segments.findIndex((s) => s === "tags" || s === "popular" || s === "explore");
    if (idx >= 0 && segments[idx + 1] && segments[idx + 1] !== "tags") kw = segments[idx + 1];
    else if (segments[0] === "explore" && segments[1] === "tags" && segments[2]) kw = segments[2];
  } else {
    kw = raw.replace(/^#/, "").replace(/^@/, "");
  }
  if (
    !kw ||
    kw.includes("/") ||
    kw.includes("\\") ||
    kw.includes("..") ||
    /[\u0000-\u001f\u007f]/.test(kw) ||
    !/^[\p{L}\p{N}_\- ]+$/u.test(kw)
  ) {
    throw new IgError(`invalid keyword: ${input}`, { code: "invalid_input" });
  }
  return kw;
}

export function extractHashtags(text) {
  if (!text) return [];
  const out = [];
  const re = /#([\p{L}\p{N}_]+)/gu;
  let m;
  while ((m = re.exec(String(text)))) out.push(m[1]);
  return [...new Set(out)];
}

export async function ensureDir(dir) {
  await fs.mkdir(dir, { recursive: true });
}

export async function readJson(file, fallback = null) {
  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch {
    return fallback;
  }
}

export async function writeJson(file, value) {
  const dir = path.dirname(file);
  await ensureDir(dir);
  const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`);
  try {
    await fs.writeFile(tmp, JSON.stringify(value, null, 2));
    await fs.rename(tmp, file);
  } catch (err) {
    await fs.unlink(tmp).catch(() => {});
    throw err;
  }
}

export async function appendAudit(entry) {
  await ensureDir(CACHE_ROOT);
  await fs.appendFile(AUDIT_FILE, JSON.stringify({ at: nowIso(), ...entry }) + "\n");
}

export async function getConfig() {
  const file = await readJson(CONFIG_FILE, {});
  return { ...(file && typeof file === "object" ? file : {}) };
}

// --- auth cookie loading ---------------------------------------------------

function parseCookiePairs(text) {
  const out = {};
  for (const part of String(text).split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const i = trimmed.indexOf("=");
    if (i <= 0) continue;
    out[trimmed.slice(0, i).trim()] = trimmed.slice(i + 1).trim();
  }
  return out;
}

export async function loadAuthCookies() {
  const file = process.env.IG_COOKIE_FILE || DEFAULT_COOKIE_FILE;
  let text;
  try {
    text = await fs.readFile(file, "utf8");
  } catch {
    return { cookies: {}, source: null, path: file };
  }
  const trimmed = text.trim();
  if (!trimmed) return { cookies: {}, source: null, path: file };

  // JSON: object of name->value, array of {name,value}, or {cookies:[...]}.
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed);
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed.cookies) ? parsed.cookies : null;
      if (list) {
        const cookies = {};
        for (const c of list) {
          if (!c || !c.name) continue;
          if (typeof c.domain === "string" && !c.domain.toLowerCase().includes("instagram.com")) continue;
          cookies[c.name] = c.value ?? "";
        }
        return { cookies, source: file, path: file };
      }
      if (parsed && typeof parsed === "object") {
        const cookies = {};
        for (const [k, v] of Object.entries(parsed)) if (typeof v === "string") cookies[k] = v;
        return { cookies, source: file, path: file };
      }
    } catch {
      // fall through to Netscape/header parsing
    }
  }

  // Netscape cookies.txt (7 tab-separated columns), #HttpOnly_ is a real cookie line.
  const cookies = {};
  let netscapeLines = 0;
  for (const rawLine of trimmed.split(/\r?\n/)) {
    let line = rawLine;
    if (!line) continue;
    if (line.startsWith("#HttpOnly_")) line = line.slice("#HttpOnly_".length);
    else if (line.startsWith("#")) continue;
    const parts = line.split("\t");
    if (parts.length >= 7) {
      netscapeLines++;
      if (!parts[0].toLowerCase().includes("instagram.com")) continue;
      cookies[parts[5]] = parts[6];
    }
  }
  if (netscapeLines > 0) return { cookies, source: file, path: file };

  // Cookie header / curl -b style.
  return { cookies: parseCookiePairs(trimmed), source: file, path: file };
}

function cookieHeader(cookies) {
  return Object.entries(cookies)
    .filter(([, v]) => v !== undefined && v !== null && v !== "")
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

function mergeSetCookies(cookies, res) {
  const merged = { ...cookies };
  const setCookies = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  for (const sc of setCookies) {
    const [kv] = sc.split(";");
    const i = kv.indexOf("=");
    if (i > 0) merged[kv.slice(0, i).trim()] = kv.slice(i + 1).trim();
  }
  return merged;
}

// --- HTTP / session --------------------------------------------------------

export async function fetchHtml(url, session = null) {
  const headers = {
    ...baseHeaders,
    accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "sec-fetch-dest": "document",
    "sec-fetch-mode": "navigate",
    "sec-fetch-site": "none",
  };
  if (session?.cookies && Object.keys(session.cookies).length) headers.cookie = cookieHeader(session.cookies);
  const res = await fetch(url, { headers });
  const html = await res.text();
  return { res, html };
}

export async function openSession(target = "instagram") {
  const auth = await loadAuthCookies();
  const url = /^https?:\/\//i.test(target)
    ? target
    : target.startsWith("/")
      ? `${IG_ORIGIN}${target}`
      : `${IG_ORIGIN}/${String(target).replace(/^@/, "").replace(/^\/+/, "")}/`;
  const { res, html } = await fetchHtml(url, { cookies: auth.cookies });
  const cookies = mergeSetCookies(auth.cookies, res);
  const lsd = (html.match(/"lsd":"([^"]+)"/) || [])[1] || cookies.lsd || null;
  if (!cookies.csrftoken || !lsd) {
    throw new IgError(
      `bootstrap failed: status=${res.status} csrf=${!!cookies.csrftoken} lsd=${!!lsd} (Instagram may be rate-limiting or challenging)`,
      { code: "bootstrap_failed", status: res.status },
    );
  }
  const authenticated = !!(cookies.sessionid || cookies.sessionid_ig);
  return {
    cookies,
    lsd,
    authenticated,
    userId: cookies.ds_user_id || null,
    cookieSource: auth.source,
    bootstrapStatus: res.status,
    bootstrapUrl: url,
  };
}

export async function graphql(session, { docId, friendlyName, variables }) {
  const body = new URLSearchParams({
    av: "0",
    __d: "www",
    __user: "0",
    __a: "1",
    __req: "1",
    dpr: "1",
    __ccg: "EXCELLENT",
    __rev: "1060989190",
    __comet_req: "7",
    lsd: session.lsd,
    jazoest: "22379",
    fb_api_caller_class: "RelayModern",
    fb_api_req_friendly_name: friendlyName,
    variables: JSON.stringify(variables),
    server_timestamps: "true",
    doc_id: docId,
  });
  const headers = {
    ...baseHeaders,
    accept: "*/*",
    "content-type": "application/x-www-form-urlencoded",
    "x-ig-app-id": APP_ID,
    "x-csrftoken": session.cookies.csrftoken,
    "x-fb-lsd": session.lsd,
    "x-asbd-id": "359341",
    "x-fb-friendly-name": friendlyName,
    "x-fb-entry-nonce": "wJIHWQff",
    "sec-fetch-dest": "empty",
    "sec-fetch-mode": "cors",
    "sec-fetch-site": "same-origin",
    origin: IG_ORIGIN,
    referer: `${IG_ORIGIN}/`,
    cookie: cookieHeader(session.cookies),
  };
  const res = await fetch(`${IG_ORIGIN}/api/graphql`, { method: "POST", headers, body });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    if (/login|challenge|checkpoint|Please wait/i.test(text) || res.status === 401 || res.status === 403) {
      throw new AuthRequiredError(
        `Instagram GraphQL returned non-JSON (status=${res.status}, content-type=${res.headers.get("content-type")}); login/challenge required`,
      );
    }
    throw new IgError(`graphql ${friendlyName}: status=${res.status} non-JSON (${res.headers.get("content-type")})`, {
      code: "graphql_non_json",
      status: res.status,
    });
  }
  if (json.errors) {
    throw new IgError(`graphql ${friendlyName}: ${JSON.stringify(json.errors)}`, {
      code: "graphql_errors",
      status: res.status,
      body: json,
    });
  }
  return json.data;
}

export async function searchPopular(keyword, { limit = 12, session = null } = {}) {
  const kw = parseKeyword(keyword);
  const s = session || (await openSession("instagram"));
  const out = [];
  let after = null;
  let pageInfo = null;
  let related = [];
  let description = null;
  let pages = 0;
  while (out.length < limit && pages < 10) {
    pages++;
    const variables = {
      debug: null,
      include_description: true,
      include_featured_reel: false,
      include_grid_engagement_signals: false,
      include_grid_media_style: false,
      include_media_accessibility_caption: false,
      include_post_date: false,
      include_reel_experience_fields: true,
      include_trending_pills: false,
      keyword: kw,
      media_count: Math.min(limit - out.length, 12),
      related_keywords_count: 10,
    };
    if (after) variables.after = after;
    const data = await graphql(s, {
      docId: DOC_POPULAR_SEARCH,
      friendlyName: "PolarisLoggedOutPopularSearchPageQuery",
      variables,
    });
    const info = data?.xig_logged_out_popular_search_media_info;
    if (!info) break;
    for (const edge of info.edges || []) {
      const n = edge?.node;
      if (!n?.code) continue;
      out.push({
        code: n.code,
        pk: n.pk,
        url: `${IG_ORIGIN}/p/${n.code}/`,
        author: n.user?.username ?? null,
        author_pk: n.user?.pk ?? null,
        author_verified: n.user?.is_verified ?? null,
        caption: n.caption?.text ?? null,
        hashtags: extractHashtags(n.caption?.text),
        image: n.display_uri ?? null,
        play_count: n.play_count ?? null,
        typename: n.__typename ?? null,
      });
    }
    const rk = data?.popular_search_related_keywords_connection;
    if (Array.isArray(rk?.edges) && related.length === 0) {
      related = rk.edges
        .map((e) => e?.node?.query_text ?? e?.node?.keyword ?? e?.node?.display_name ?? e?.node?.name ?? null)
        .filter(Boolean);
    }
    description = data?.popular_search_keyword_description?.plain_text ?? description;
    pageInfo = info.page_info || null;
    const nextCursor = pageInfo?.end_cursor;
    if (!pageInfo?.has_next_page || !nextCursor || nextCursor === after || out.length >= limit) break;
    after = nextCursor;
  }
  return { keyword: kw, posts: out, page_info: pageInfo, related_keywords: related, keyword_description: description };
}

export async function fetchProfile(username) {
  const session = await openSession(username);
  const data = await graphql(session, {
    docId: DOC_PROFILE,
    friendlyName: "PolarisLoggedOutDesktopWWWProfileRootContentQuery",
    variables: { username },
  });
  const u = data?.xig_user_by_username;
  if (!u) throw new IgError(`profile not found: ${username}`, { code: "not_found" });
  return {
    session,
    profile: {
      username: u.username,
      full_name: u.full_name,
      bio: u.biography,
      followers: u.follower_count,
      following: u.following_count,
      is_private: u.is_private,
      profile_pic_url: u.profile_pic_url,
      pk: u.pk,
      id: u.id,
    },
  };
}

// --- SSR parsing -----------------------------------------------------------

export function parseSsrJsonScripts(html) {
  const out = [];
  const re = /<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(html))) {
    try {
      out.push(JSON.parse(m[1]));
    } catch {
      // non-JSON payload, skip
    }
  }
  return out;
}

export function walkJson(value, visit) {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const v of value) walkJson(v, visit);
    return;
  }
  visit(value);
  for (const v of Object.values(value)) walkJson(v, visit);
}

export function findCarouselMedia(docs) {
  let found = null;
  for (const doc of docs) {
    if (found) break;
    walkJson(doc, (o) => {
      if (!found && Array.isArray(o.carousel_media)) found = o;
    });
  }
  return found;
}

export function findMediaNode(docs, code) {
  let found = null;
  for (const doc of docs) {
    if (found) break;
    walkJson(doc, (o) => {
      if (found) return;
      if (typeof o.code === "string" && o.code === code && (o.display_uri || o.carousel_media)) found = o;
    });
  }
  if (found) return found;
  // Fallback: only a node whose code matches exactly or whose id/pk clearly matches the requested code.
  for (const doc of docs) {
    if (found) break;
    walkJson(doc, (o) => {
      if (found) return;
      const codeMatches = typeof o.code === "string" && o.code === code;
      const idMatches =
        (o.pk !== undefined && o.pk !== null && String(o.pk) === code) ||
        (o.id !== undefined && o.id !== null && String(o.id) === code);
      if (codeMatches || (idMatches && (o.display_uri || o.carousel_media))) found = o;
    });
  }
  return found;
}

export function bestVideoVersion(node) {
  if (!node) return null;
  const versions = Array.isArray(node.video_versions) ? node.video_versions : [];
  let best = null;
  let bestArea = -1;
  for (const v of versions) {
    if (!v?.url) continue;
    const area = (Number(v.width) || 0) * (Number(v.height) || 0);
    if (area > bestArea) {
      best = v;
      bestArea = area;
    }
  }
  return (best && best.url) || node.video_url || null;
}

export function normalizeMedia(n) {
  const caption = n.caption?.text ?? n.accessibility_caption ?? null;
  const takenAt = n.taken_at ? new Date(Number(n.taken_at) * 1000).toISOString() : null;
  const rootVideoUrl = bestVideoVersion(n);
  const slides = Array.isArray(n.carousel_media)
    ? n.carousel_media.map((c, i) => {
        const videoUrl = bestVideoVersion(c);
        return {
          index: i + 1,
          code: c.code,
          pk: c.pk,
          media_type: Number(c.media_type),
          product_type: c.product_type ?? null,
          image: c.display_uri,
          video_url: videoUrl,
          is_video: !!(videoUrl || Number(c.media_type) === 2),
          caption: c.caption?.text ?? null,
        };
      })
    : [
        {
          index: 1,
          code: n.code,
          pk: n.pk,
          media_type: Number(n.media_type),
          product_type: n.product_type ?? null,
          image: n.display_uri,
          video_url: rootVideoUrl,
          is_video: !!(rootVideoUrl || Number(n.media_type) === 2 || n.product_type === "clips"),
          caption: null,
        },
      ];
  return {
    code: n.code,
    pk: n.pk,
    url: `${IG_ORIGIN}/p/${n.code}/`,
    author: n.user?.username ?? null,
    author_pk: n.user?.pk ?? null,
    author_verified: n.user?.is_verified ?? null,
    caption,
    hashtags: extractHashtags(caption),
    image: n.display_uri,
    video_url: rootVideoUrl,
    is_video: !!(rootVideoUrl || Number(n.media_type) === 2 || n.product_type === "clips"),
    media_type: Number(n.media_type),
    product_type: n.product_type ?? null,
    like_count: n.like_count ?? null,
    comment_count: n.comment_count ?? null,
    taken_at: takenAt,
    commenting_disabled: n.commenting_disabled_for_viewer ?? null,
    accessibility_caption: n.accessibility_caption ?? null,
    slides,
  };
}

export async function fetchPostDetail(
  code,
  { session = null, downloadDir = null, video = true, frames = 6, transcribe = true } = {},
) {
  const shortcode = parseShortcode(code);
  const { res, html } = await fetchHtml(`${IG_ORIGIN}/p/${shortcode}/`, session);
  if (res.status !== 200) throw new IgError(`post ${shortcode}: HTTP ${res.status}`, { code: "http_error", status: res.status });
  const docs = parseSsrJsonScripts(html);
  const node = findMediaNode(docs, shortcode);
  if (!node) throw new IgError(`post ${shortcode}: media data not found in page (may be private/deleted)`, { code: "not_found" });
  const media = normalizeMedia(node);
  if (downloadDir) {
    const { downloadPostAssets } = await import("./ig_video.mjs");
    await downloadPostAssets(media, downloadDir, { video, frames, transcribe });
  }
  return media;
}

export async function download(url, file) {
  if (!url) throw new IgError("download URL required", { code: "invalid_input" });
  const res = await fetch(url, { headers: { "user-agent": UA } });
  if (!res.ok) throw new IgError(`download ${file}: HTTP ${res.status}`, { code: "download_failed", status: res.status });
  const type = (res.headers.get("content-type") || "").toLowerCase();
  if (!type.startsWith("image/") && !type.startsWith("application/octet-stream")) {
    throw new IgError(`download ${file}: not an image (content-type=${type || "missing"})`, {
      code: "download_not_image",
      status: res.status,
    });
  }
  const buf = Buffer.from(await res.arrayBuffer());
  await ensureDir(path.dirname(file));
  await fs.writeFile(file, buf);
  return { file, bytes: buf.length, type: res.headers.get("content-type") };
}

// --- seen / dedup ----------------------------------------------------------

export async function getSeen() {
  let text;
  try {
    text = await fs.readFile(SEEN_FILE, "utf8");
  } catch (err) {
    if (err?.code === "ENOENT") return {};
    throw new IgError(`seen state unreadable: ${err?.message || err}`, { code: "seen_state_corrupt" });
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new IgError(`seen state is corrupt: ${err?.message || err}`, { code: "seen_state_corrupt" });
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new IgError("seen state is corrupt: expected JSON object", { code: "seen_state_corrupt" });
  }
  return parsed;
}

export async function markSeen(items, extra = {}) {
  const seen = await getSeen();
  const at = nowIso();
  for (const item of items) {
    const code = typeof item === "string" ? item : item?.code;
    if (!code) continue;
    const prev = seen[code] || {};
    seen[code] = {
      ...prev,
      first_seen: prev.first_seen || at,
      last_seen: at,
      ...(typeof item === "object" ? { author: item.author ?? prev.author ?? null } : {}),
      ...extra,
    };
  }
  await writeJson(SEEN_FILE, seen);
  return seen;
}

// --- writes safety ---------------------------------------------------------

export async function writesDisabled() {
  if (process.env.IG_DISABLE_WRITES === "1" || process.env.IG_DISABLE_WRITES === "true") return "IG_DISABLE_WRITES env is set";
  try {
    await fs.access(KILL_SWITCH_FILE);
    return `kill switch present: ${KILL_SWITCH_FILE}`;
  } catch (err) {
    if (err?.code === "ENOENT") return null;
    return `kill switch check failed (${err?.code || err?.message || err})`;
  }
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

export async function getRateState() {
  const clean = () => ({ date: today(), count: 0, lastAt: null });
  const corrupt = () => ({ date: today(), count: 0, lastAt: null, corrupt: true });
  let text;
  try {
    text = await fs.readFile(RATE_FILE, "utf8");
  } catch (err) {
    if (err?.code === "ENOENT") return clean();
    return corrupt();
  }
  let state;
  try {
    state = JSON.parse(text);
  } catch {
    return corrupt();
  }
  if (!state || typeof state !== "object" || Array.isArray(state)) return corrupt();
  if (typeof state.count !== "number" || !Number.isFinite(state.count)) return corrupt();
  if (state.date !== today()) return clean();
  return state;
}

export async function checkCommentRate({ maxPerDay = Number(process.env.IG_MAX_COMMENTS_PER_DAY || 10), minDelayMs = Number(process.env.IG_MIN_COMMENT_DELAY_MS || 60000) } = {}) {
  maxPerDay = Number.isFinite(maxPerDay) && maxPerDay > 0 ? maxPerDay : 10;
  minDelayMs = Number.isFinite(minDelayMs) && minDelayMs > 0 ? minDelayMs : 60000;
  const state = await getRateState();
  if (state.corrupt) {
    return { allowed: false, reason: "comment rate state is corrupt; refusing write", state, maxPerDay, minDelayMs };
  }
  if (state.count >= maxPerDay) {
    return { allowed: false, reason: `daily comment limit reached (${state.count}/${maxPerDay})`, state, maxPerDay, minDelayMs };
  }
  const last = state.lastAt ? Date.parse(state.lastAt) : 0;
  const waitMs = last ? Math.max(0, minDelayMs - (Date.now() - last)) : 0;
  if (waitMs > 0) {
    return { allowed: false, reason: `minimum delay not elapsed (${waitMs}ms remaining)`, waitMs, state, maxPerDay, minDelayMs };
  }
  return { allowed: true, reason: null, state, maxPerDay, minDelayMs, remaining: maxPerDay - state.count };
}

export async function recordCommentAttempt() {
  const state = await getRateState();
  if (state.corrupt) throw new IgError("comment rate state is corrupt; refusing to overwrite", { code: "rate_state_corrupt" });
  const next = { date: state.date, count: state.count + 1, lastAt: nowIso() };
  await writeJson(RATE_FILE, next);
  return next;
}
