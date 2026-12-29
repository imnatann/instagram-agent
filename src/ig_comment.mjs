#!/usr/bin/env node
// Post a comment to an Instagram post. Dry-run by default; --confirm performs the write.
import {
  APP_ID,
  IG_ORIGIN,
  AuthRequiredError,
  IgError,
  baseHeaders,
  openSession,
  fetchPostDetail,
  parseShortcode,
  writesDisabled,
  checkCommentRate,
  recordCommentAttempt,
  appendAudit,
  graphql,
} from "./ig_core.mjs";

function cookieHeader(cookies) {
  return Object.entries(cookies || {})
    .filter(([, v]) => v != null && v !== "")
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

function parseArgs(argv) {
  const out = { target: null, text: null, confirm: false, dryRun: false, json: false };
  for (const a of argv) {
    if (a === "--confirm") out.confirm = true;
    else if (a === "--dry-run") out.dryRun = true;
    else if (a === "--json") out.json = true;
    else if (a.startsWith("-") && out.text != null) throw new IgError(`unknown argument: ${a}`, { code: "invalid_input" });
    else if (out.target == null) out.target = a;
    else if (out.text == null) out.text = a;
    else throw new IgError(`unexpected argument: ${a}`, { code: "invalid_input" });
  }
  if (out.target == null || out.text == null) {
    throw new IgError('usage: node ig_comment.mjs <post-url-or-shortcode> "<text>" [--confirm] [--dry-run] [--json]', { code: "invalid_input" });
  }
  return out;
}

function emit(obj) {
  process.stdout.write(JSON.stringify(obj, null, 2) + "\n");
}

async function postViaApiV1(session, pk, code, text) {
  const url = `${IG_ORIGIN}/api/v1/media/${pk}/comments/`;
  const headers = {
    ...baseHeaders,
    accept: "*/*",
    "content-type": "application/x-www-form-urlencoded",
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
  const body = new URLSearchParams({ comment_text: text, current_module: "comments" });
  const res = await fetch(url, { method: "POST", headers, body });
  const raw = await res.text();
  let json;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new AuthRequiredError(
      `Instagram comment returned non-JSON (status=${res.status}, content-type=${res.headers.get("content-type")}); cookies expired or challenge required`,
    );
  }
  if (res.status === 401 || res.status === 403) {
    throw new AuthRequiredError(`Instagram comment rejected (status=${res.status}); cookies expired or challenge required`);
  }
  if (json.status !== "ok") {
    throw new IgError(`Instagram comment failed: status=${json.status ?? "unknown"} ${json.message ?? ""}`.trim(), {
      code: "comment_failed",
      status: res.status,
      body: json,
    });
  }
  return json;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const text = String(args.text).trim();
  if (text.length < 1 || text.length > 2200) {
    throw new IgError("comment text must be 1..2200 characters", { code: "invalid_input" });
  }
  const code = parseShortcode(args.target);
  const session = await openSession("instagram");
  const media = await fetchPostDetail(code, { session });
  const pk = media.pk;
  if (!pk) throw new IgError(`post ${code}: missing media pk`, { code: "not_found" });
  const commentingDisabled = media.commenting_disabled === true;

  if (!args.confirm || args.dryRun) {
    const disabledReason = await writesDisabled();
    const rate = await checkCommentRate();
    const out = {
      dryRun: true,
      wouldPost: { code, pk, text, commenting_disabled: commentingDisabled },
      authenticated: session.authenticated,
      rate,
      writesDisabled: disabledReason || null,
    };
    if (disabledReason) out.warning = `writes disabled: ${disabledReason}`;
    else if (!rate.allowed) out.warning = `rate limited: ${rate.reason}`;
    else if (!session.authenticated) out.warning = "not authenticated; --confirm would fail with auth required";
    else if (commentingDisabled) out.warning = "commenting_disabled is true for this post";
    emit(out);
    return;
  }

  const disabledReason = await writesDisabled();
  if (disabledReason) {
    emit({ ok: false, blocked: true, reason: disabledReason });
    process.exit(3);
  }

  const rate = await checkCommentRate();
  if (!rate.allowed) {
    emit({ ok: false, blocked: true, reason: rate.reason, rate });
    process.exit(3);
  }

  if (!session.authenticated) {
    throw new AuthRequiredError("Instagram authentication required to post a comment (set IG_COOKIE_FILE or ~/.omp/agent/secrets/instagram-cookies.txt)");
  }
  if (commentingDisabled) {
    throw new IgError(`post ${code}: commenting is disabled`, { code: "commenting_disabled" });
  }

  await recordCommentAttempt();
  let json;
  try {
    if (process.env.IG_COMMENT_DOC_ID) {
      json = await graphql(session, {
        docId: process.env.IG_COMMENT_DOC_ID,
        friendlyName: "IGCommentCreateMutation",
        variables: { media_id: pk, comment_text: text },
      });
    } else {
      json = await postViaApiV1(session, pk, code, text);
    }
  } catch (err) {
    await appendAudit({ action: "comment", code, pk, text, ok: false, error: err?.message || String(err) });
    throw err;
  }

  await appendAudit({ action: "comment", code, pk, text, ok: true });
  emit({ ok: true, code, pk, text, response: json });
}

main().catch((err) => {
  process.stderr.write(`${err?.name || "Error"}: ${err?.message || String(err)}\n`);
  process.exit(1);
});
