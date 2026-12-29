// Health check: cookie/session state, GraphQL reachability, write guards, rate state.
import {
  loadAuthCookies,
  openSession,
  searchPopular,
  checkCommentRate,
  writesDisabled,
} from "./ig_core.mjs";
import { videoCapabilities } from "./ig_video.mjs";

async function main() {
  const strict = process.argv.includes("--strict");
  const auth = await loadAuthCookies();
  const out = {
    ok: false,
    authenticated: false,
    hasSessionId: !!auth.cookies.sessionid,
    cookieSource: auth.source,
    cookieCount: Object.keys(auth.cookies).length,
    lsdPresent: false,
    bootstrapStatus: null,
    graphqlOk: false,
    graphqlError: null,
    writesDisabled: null,
    rate: null,
    cookieFile: auth.path,
    video: videoCapabilities(),
  };

  let session = null;
  try {
    session = await openSession("instagram");
    out.authenticated = !!session.authenticated;
    out.lsdPresent = !!session.lsd;
    out.bootstrapStatus = session.bootstrapStatus ?? null;
    out.cookieSource = session.cookieSource ?? auth.source;
  } catch (err) {
    out.graphqlError = err?.message || String(err);
  }

  if (session) {
    try {
      await searchPopular("aiengineering", { limit: 1, session });
      out.graphqlOk = true;
    } catch (err) {
      out.graphqlOk = false;
      out.graphqlError = err?.message || String(err);
    }
  }

  out.ok = !!session && out.graphqlOk;
  try {
    out.writesDisabled = await writesDisabled();
  } catch (err) {
    out.writesDisabled = err?.message || String(err);
  }
  try {
    out.rate = await checkCommentRate();
  } catch (err) {
    out.rate = { error: err?.message || String(err) };
  }

  console.log(JSON.stringify(out, null, 2));
  if (strict && (!out.authenticated || !out.ok)) process.exit(1);
}

main().catch((err) => {
  console.error(err?.message || String(err));
  process.exit(1);
});
