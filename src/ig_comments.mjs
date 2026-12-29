#!/usr/bin/env node
// Read comments for an Instagram post (requires authenticated session cookies).
import {
  APP_ID,
  IG_ORIGIN,
  AuthRequiredError,
  IgError,
  baseHeaders,
  openSession,
  fetchPostDetail,
  parseShortcode,
} from "./ig_core.mjs";

function cookieHeader(cookies) {
  return Object.entries(cookies || {})
    .filter(([, v]) => v != null && v !== "")
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

function parseArgs(argv) {
  const out = { target: null, limit: 50, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") out.json = true;
    else if (a === "--limit") {
      out.limit = Number(argv[++i]);
      if (!Number.isFinite(out.limit) || out.limit < 1) throw new IgError("--limit must be a positive number", { code: "invalid_input" });
    } else if (a.startsWith("--limit=")) {
      out.limit = Number(a.slice(8));
      if (!Number.isFinite(out.limit) || out.limit < 1) throw new IgError("--limit must be a positive number", { code: "invalid_input" });
    } else if (!a.startsWith("-") && out.target == null) out.target = a;
    else throw new IgError(`unknown argument: ${a}`, { code: "invalid_input" });
  }
  if (!out.target) throw new IgError("usage: node ig_comments.mjs <post-url-or-shortcode> [--limit N] [--json]", { code: "invalid_input" });
  return out;
}

function normalizeComment(c) {
  return {
    pk: c.pk ?? c.id ?? null,
    text: c.text ?? "",
    user: c.user?.username ?? null,
    created_at: c.created_at ?? null,
    like_count: c.like_count ?? 0,
    child_count: c.child_comment_count ?? c.child_comments?.length ?? 0,
  };
}

async function fetchCommentsPage(session, pk, code, minId) {
  const params = new URLSearchParams({ can_support_threading: "true", permalink_enabled: "false" });
  if (minId) params.set("min_id", minId);
  const url = `${IG_ORIGIN}/api/v1/media/${pk}/comments/?${params.toString()}`;
  const headers = {
    ...baseHeaders,
    accept: "*/*",
    "x-ig-app-id": APP_ID,
    "x-csrftoken": session.cookies?.csrftoken ?? "",
    "x-fb-lsd": session.lsd ?? "",
    "x-asbd-id": "359341",
    "x-ig-www-claim": "0",
    referer: `${IG_ORIGIN}/p/${code}/`,
    origin: IG_ORIGIN,
    cookie: cookieHeader(session.cookies),
    "sec-fetch-dest": "empty",
    "sec-fetch-mode": "cors",
    "sec-fetch-site": "same-origin",
  };
  const res = await fetch(url, { headers });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new AuthRequiredError(
      `Instagram comments returned non-JSON (status=${res.status}, content-type=${res.headers.get("content-type")}); cookies expired or challenge required`,
    );
  }
  if (res.status === 401 || res.status === 403) {
    throw new AuthRequiredError(`Instagram comments request rejected (status=${res.status}); cookies expired or challenge required`);
  }
  if (!res.ok) throw new IgError(`comments request failed: HTTP ${res.status}`, { code: "http_error", status: res.status, body: json });
  if (json.require_login || json.message === "login_required") {
    throw new AuthRequiredError("Instagram requires login to read comments");
  }
  if (json.status != null && json.status !== "ok") {
    const msg = typeof json.message === "string" ? json.message : "";
    if (json.status === "fail" && /login|checkpoint|challenge|401/i.test(msg)) {
      throw new AuthRequiredError(`Instagram requires login/challenge to read comments${msg ? `: ${msg}` : ""}`);
    }
    throw new IgError(`comments request failed: status=${json.status}${msg ? ` ${msg}` : ""}`, {
      code: "comments_failed",
      status: res.status,
      body: json,
    });
  }
  return json;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const code = parseShortcode(args.target);

  const session = await openSession("instagram");
  if (!session.authenticated) {
    throw new AuthRequiredError("Instagram authentication required to read comments (set IG_COOKIE_FILE or ~/.omp/agent/secrets/instagram-cookies.txt)");
  }

  const media = await fetchPostDetail(code, { session });
  const pk = media.pk;
  if (!pk) throw new IgError(`post ${code}: missing media pk`, { code: "not_found" });

  const comments = [];
  let minId = null;
  let pageInfo = null;
  for (let page = 0; page < 10 && comments.length < args.limit; page++) {
    const json = await fetchCommentsPage(session, pk, code, minId);
    for (const c of json.comments || []) {
      if (comments.length >= args.limit) break;
      comments.push(normalizeComment(c));
    }
    pageInfo = json.page_info ?? null;
    const next = json.next_min_id ?? null;
    if (!next || next === minId) break;
    minId = next;
  }

  const out = { post: code, pk, count: comments.length, comments };
  if (pageInfo) out.page_info = pageInfo;
  process.stdout.write(JSON.stringify(out, null, 2) + "\n");
}

main().catch((err) => {
  process.stderr.write(`${err?.name || "Error"}: ${err?.message || String(err)}\n`);
  process.exit(1);
});
