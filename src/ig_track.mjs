// Follower snapshot tracking + report over local snapshots and comment audit log.
import fs from "node:fs/promises";
import path from "node:path";
import {
  CACHE_ROOT,
  AUDIT_FILE,
  IgError,
  fetchProfile,
  parseUsername,
  nowIso,
} from "./ig_core.mjs";

const TRACK_DIR = path.join(CACHE_ROOT, "tracking");

function snapshotFile(username) {
  return path.join(TRACK_DIR, `${username}.jsonl`);
}

async function readJsonl(file) {
  let text;
  try {
    text = await fs.readFile(file, "utf8");
  } catch {
    return [];
  }
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      out.push(JSON.parse(trimmed));
    } catch {
      // ignore malformed line
    }
  }
  return out;
}

async function snapshot(input) {
  const username = parseUsername(input);
  const { profile } = await fetchProfile(username);
  const snap = {
    at: nowIso(),
    username,
    followers: profile.followers ?? null,
    following: profile.following ?? null,
    is_private: !!profile.is_private,
    bio_length: profile.bio?.length ?? 0,
  };
  const file = snapshotFile(username);
  await fs.mkdir(TRACK_DIR, { recursive: true });
  await fs.appendFile(file, JSON.stringify(snap) + "\n");
  return { ok: true, snapshot: snap, file };
}

function summarizeComments(entries) {
  const ok = entries.filter((e) => e.ok === true).length;
  const failed = entries.filter((e) => e.ok === false).length;
  const last = entries.slice(-10).map((e) => {
    const item = { at: e.at ?? null, code: e.code ?? null, ok: e.ok ?? null };
    if (e.error !== undefined && e.error !== null) item.error = e.error;
    return item;
  });
  return { total: entries.length, ok, failed, last };
}

async function report(input) {
  const username = input ? parseUsername(input) : null;
  const snapshots = username ? await readJsonl(snapshotFile(username)) : [];
  const audit = await readJsonl(AUDIT_FILE);
  const comments = audit.filter((e) => e && e.action === "comment");
  const first = snapshots[0] ?? null;
  const last = snapshots.length ? snapshots[snapshots.length - 1] : null;
  const out = {
    username: username ?? null,
    snapshots: snapshots.length,
    first,
    last,
    follower_delta: first && last ? (last.followers ?? 0) - (first.followers ?? 0) : null,
    following_delta: first && last ? (last.following ?? 0) - (first.following ?? 0) : null,
    comments: summarizeComments(comments),
  };
  if (username) {
    out.note = "comment audit entries are not username-scoped; all comment entries are included";
  }
  return out;
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const args = rest.filter((a) => !a.startsWith("--"));
  if (cmd === "snapshot") {
    if (!args[0]) throw new IgError("usage: node ig_track.mjs snapshot <username> [--json]", { code: "invalid_input" });
    console.log(JSON.stringify(await snapshot(args[0]), null, 2));
    return;
  }
  if (cmd === "report") {
    console.log(JSON.stringify(await report(args[0]), null, 2));
    return;
  }
  throw new IgError("usage: node ig_track.mjs <snapshot|report> ...", { code: "invalid_input" });
}

main().catch((err) => {
  console.error(err?.message || String(err));
  process.exit(1);
});
