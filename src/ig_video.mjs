// Video analysis: download video, sample frames with ffmpeg, transcribe audio with whisper.cpp.
import fs from "node:fs/promises";
import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { CACHE_ROOT, IgError, UA, ensureDir, download } from "./ig_core.mjs";

const execFileAsync = promisify(execFile);

export const BIN_DIR = path.join(CACHE_ROOT, "bin");
export const MODEL_DIR = path.join(CACHE_ROOT, "models");

const DEFAULT_FRAMES = 6;
const MAX_FRAMES = 12;
const WHISPER_MODEL_CANDIDATES = [
  "ggml-base-q5_1.bin",
  "ggml-base.bin",
  "ggml-tiny-q5_1.bin",
  "ggml-small-q5_1.bin",
];

function isExecutable(file) {
  try {
    if (!file || !existsSync(file) || !statSync(file).isFile()) return false;
    return true;
  } catch {
    return false;
  }
}

export function whichInPath(name) {
  const exts = process.platform === "win32" ? [".exe", ".cmd", ".bat", ""] : [""];
  const dirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, name + ext);
      if (isExecutable(candidate)) return candidate;
    }
  }
  return null;
}

export function findFfmpeg() {
  if (process.env.IG_FFMPEG) {
    const p = process.env.IG_FFMPEG;
    if (isExecutable(p)) return { path: p, source: "IG_FFMPEG" };
    const found = whichInPath(p);
    if (found) return { path: found, source: "IG_FFMPEG" };
  }
  const exe = process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
  for (const p of [path.join(BIN_DIR, exe), path.join(BIN_DIR, "ffmpeg", exe)]) {
    if (isExecutable(p)) return { path: p, source: "cache" };
  }
  const sys = whichInPath("ffmpeg");
  if (sys) return { path: sys, source: "PATH" };
  return null;
}

export function findWhisperModel() {
  if (process.env.IG_WHISPER_MODEL) {
    const p = process.env.IG_WHISPER_MODEL;
    if (isExecutable(p)) return p;
  }
  for (const name of WHISPER_MODEL_CANDIDATES) {
    const p = path.join(MODEL_DIR, name);
    if (isExecutable(p)) return p;
  }
  return null;
}

function findInTree(dir, names, depth = 0) {
  if (depth > 6) return null;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const e of entries) {
    if (e.isFile() && names.includes(e.name.toLowerCase())) return path.join(dir, e.name);
  }
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const found = findInTree(path.join(dir, e.name), names, depth + 1);
    if (found) return found;
  }
  return null;
}

function findWhisperExe() {
  if (process.env.IG_WHISPER_CMD) {
    const raw = process.env.IG_WHISPER_CMD;
    if (isExecutable(raw)) return { path: raw, source: "IG_WHISPER_CMD" };
    const found = whichInPath(raw);
    if (found) return { path: found, source: "IG_WHISPER_CMD" };
  }
  const preferred = process.platform === "win32" ? ["whisper-cli.exe", "main.exe"] : ["whisper-cli", "main"];
  for (const dir of [BIN_DIR, path.join(BIN_DIR, "whisper")]) {
    for (const name of preferred) {
      const p = path.join(dir, name);
      if (isExecutable(p)) return { path: p, source: "cache" };
    }
  }
  for (const name of preferred) {
    const cached = findInTree(path.join(BIN_DIR, "whisper"), [name.toLowerCase()]);
    if (cached) return { path: cached, source: "cache" };
  }
  for (const name of ["whisper-cli", "whisper-cpp"]) {
    const sys = whichInPath(name);
    if (sys) return { path: sys, source: "PATH" };
  }
  return null;
}

export function findWhisper() {
  const exe = findWhisperExe();
  const model = findWhisperModel();
  if (!exe) return null;
  // A whisper.cpp executable without a model cannot transcribe; keep the path for reporting.
  return { path: exe.path, source: exe.source, model: model || null };
}

export function videoCapabilities() {
  const ffmpeg = findFfmpeg();
  const whisper = findWhisper();
  return {
    ffmpeg: ffmpeg ? ffmpeg.path : null,
    ffmpegSource: ffmpeg ? ffmpeg.source : null,
    whisper: whisper ? whisper.path : null,
    whisperSource: whisper ? whisper.source : null,
    whisperModel: whisper ? whisper.model : null,
    ready: !!(ffmpeg && whisper && whisper.model),
  };
}

export function clampFrames(value) {
  const n = Math.floor(Number(value ?? DEFAULT_FRAMES));
  if (!Number.isFinite(n) || n < 1) return DEFAULT_FRAMES;
  return Math.min(MAX_FRAMES, n);
}

export function parseDurationFromFfmpegStderr(stderr) {
  const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(String(stderr || ""));
  if (!m) return null;
  const sec = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  return Number.isFinite(sec) && sec > 0 ? sec : null;
}

async function downloadVideo(url, file, timeoutMs = 180000) {
  if (!url) throw new IgError("video URL required", { code: "invalid_input" });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(url, { headers: { "user-agent": UA }, signal: controller.signal });
    if (!res.ok) throw new IgError(`download video ${file}: HTTP ${res.status}`, { code: "download_failed", status: res.status });
    const type = (res.headers.get("content-type") || "").toLowerCase();
    if (type.startsWith("text/") || type.includes("json") || type.includes("html")) {
      throw new IgError(`download video ${file}: not a video (content-type=${type})`, {
        code: "download_not_video",
        status: res.status,
      });
    }
    const buf = Buffer.from(await res.arrayBuffer());
    await ensureDir(path.dirname(file));
    await fs.writeFile(file, buf);
    return { file, bytes: buf.length, type: res.headers.get("content-type") || "video/mp4" };
  } finally {
    clearTimeout(timer);
  }
}

async function probeDuration(ffmpeg, file) {
  try {
    await execFileAsync(ffmpeg, ["-hide_banner", "-i", file], { timeout: 30000, maxBuffer: 2 * 1024 * 1024 });
    return null;
  } catch (err) {
    return parseDurationFromFfmpegStderr(err?.stderr || err?.message || "");
  }
}

async function extractFrames(ffmpeg, file, frameDir, baseName, durationSec, count) {
  const duration = durationSec && durationSec > 0 ? durationSec : 10;
  const rate = count / Math.max(duration, 0.4);
  await ensureDir(frameDir);
  const existing = (await fs.readdir(frameDir)).filter((f) => f.startsWith(`${baseName}--frame-`) && f.endsWith(".jpg"));
  await Promise.all(existing.map((f) => fs.rm(path.join(frameDir, f), { force: true })));

  const pattern = path.join(frameDir, `${baseName}--frame-%02d.jpg`);
  const vf = `fps=${rate.toFixed(4)},scale=512:-2`;
  try {
    await execFileAsync(
      ffmpeg,
      ["-hide_banner", "-loglevel", "error", "-y", "-i", file, "-vf", vf, "-frames:v", String(count), "-q:v", "4", pattern],
      { timeout: 180000, maxBuffer: 4 * 1024 * 1024 },
    );
  } catch (err) {
    // Fallback: some streams reject the fps filter; grab one frame at 0.
    try {
      await execFileAsync(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-i", file, "-frames:v", "1", "-q:v", "4", pattern], {
        timeout: 120000,
        maxBuffer: 4 * 1024 * 1024,
      });
    } catch (err2) {
      return { frames: [], error: err2?.stderr || err2?.message || String(err2) };
    }
  }

  const files = (await fs.readdir(frameDir))
    .filter((f) => f.startsWith(`${baseName}--frame-`) && f.endsWith(".jpg"))
    .sort();
  const frames = files.map((f, i) => ({
    index: i + 1,
    time_sec: Math.round(Math.min(duration, i / rate) * 100) / 100,
    file: path.join(frameDir, f),
  }));
  return { frames, error: null };
}

async function extractAudio(ffmpeg, file, wavPath) {
  try {
    await fs.rm(wavPath, { force: true });
    await execFileAsync(
      ffmpeg,
      ["-hide_banner", "-loglevel", "error", "-y", "-i", file, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wavPath],
      { timeout: 180000, maxBuffer: 4 * 1024 * 1024 },
    );
    const st = await fs.stat(wavPath);
    if (st.size <= 44) return null;
    return { file: wavPath, bytes: st.size };
  } catch {
    return null;
  }
}

async function transcribeWav(whisper, model, wavPath, outBase) {
  const txtPath = `${outBase}.txt`;
  await fs.rm(txtPath, { force: true });
  const baseArgs = ["-m", model, "-f", wavPath, "-otxt", "-of", outBase, "-l", "auto"];
  const tryRun = async (args) => {
    try {
      await execFileAsync(whisper, args, { timeout: 240000, maxBuffer: 8 * 1024 * 1024 });
      return null;
    } catch (err) {
      return err;
    }
  };
  let err = await tryRun(["-np", ...baseArgs]);
  if (err) {
    const msg = `${err?.stderr || ""} ${err?.message || ""}`;
    if (/unknown option|unrecognized|invalid option/i.test(msg) && msg.includes("-np")) {
      err = await tryRun(baseArgs);
    }
  }
  if (err) {
    const detail = String(err?.stderr || err?.message || err).trim().slice(0, 500);
    return { transcript: null, file: null, error: detail || "whisper exited nonzero" };
  }
  try {
    const transcript = (await fs.readFile(txtPath, "utf8")).trim();
    return { transcript, file: txtPath, error: null };
  } catch {
    // Some whisper builds write to stdout only; treat missing txt as empty/failed.
    return { transcript: null, file: null, error: "whisper produced no transcript file" };
  }
}

/**
 * Analyze one video URL: download mp4, sample frames, extract audio, transcribe.
 * Returns metadata object attached to slide.video.
 */
export async function analyzeVideo({ url, dir, baseName, frames = DEFAULT_FRAMES, transcribe = true }) {
  if (!url) return null;
  const count = clampFrames(frames);
  const videoFile = path.join(dir, `${baseName}.mp4`);
  const local = await downloadVideo(url, videoFile);

  const ffmpegInfo = findFfmpeg();
  if (!ffmpegInfo) {
    return {
      url,
      local,
      status: "no_ffmpeg",
      note: "ffmpeg not found; run `instagram-agent setup` or set IG_FFMPEG to extract frames and audio",
      duration_sec: null,
      frames: [],
      audio: null,
      transcript: null,
    };
  }

  const durationSec = await probeDuration(ffmpegInfo.path, local.file);
  const { frames: extracted, error: frameError } = await extractFrames(
    ffmpegInfo.path,
    local.file,
    dir,
    baseName,
    durationSec,
    count,
  );

  const wav = await extractAudio(ffmpegInfo.path, local.file, path.join(dir, `${baseName}--audio.wav`));
  const out = {
    url,
    local,
    status: "ok",
    duration_sec: durationSec ? Math.round(durationSec * 100) / 100 : null,
    frames: extracted,
    frame_error: frameError,
    audio: wav ? { ...wav, transcript: null, transcript_file: null, transcription_error: null } : null,
    transcript: null,
    transcription: null,
  };
  if (!wav) return out;

  if (!transcribe) {
    out.transcription = { status: "disabled", note: "transcription disabled (--no-transcript)" };
    return out;
  }

  const whisper = findWhisper();
  if (!whisper) {
    out.transcription = {
      status: "no_whisper",
      note: "whisper.cpp not found; run `instagram-agent setup` or set IG_WHISPER_CMD + IG_WHISPER_MODEL",
    };
    return out;
  }
  if (!whisper.model) {
    out.transcription = {
      status: "no_model",
      note: "whisper model not found; run `instagram-agent setup` or set IG_WHISPER_MODEL",
    };
    return out;
  }

  const result = await transcribeWav(whisper.path, whisper.model, wav.file, path.join(dir, `${baseName}--audio`));
  if (result.error) {
    out.audio.transcription_error = result.error;
    out.transcription = { status: "error", error: result.error };
  } else {
    out.transcript = result.transcript;
    out.audio.transcript = result.transcript;
    out.audio.transcript_file = result.file;
    out.transcription = {
      status: "ok",
      model: path.basename(whisper.model),
      engine: path.basename(whisper.path),
    };
  }
  return out;
}

/**
 * Download a normalized post's images and analyze any videos in its slides.
 * Mutates slides: slide.local / slide.video.
 */
export async function downloadPostAssets(post, dir, { video = true, frames = DEFAULT_FRAMES, transcribe = true } = {}) {
  if (!dir) return post;
  await ensureDir(dir);
  const slides = post.slides || [];
  for (const s of slides) {
    const multi = slides.length > 1;
    const base = multi ? `slide-${String(s.index).padStart(2, "0")}-${s.code}` : `${post.code}`;
    if (s.image) {
      s.local = await download(s.image, path.join(dir, `${base}.jpg`));
    }
    const videoUrl = s.video_url || s.video_url_hd || (s.index === 1 ? post.video_url : null);
    if (video && videoUrl) {
      try {
        s.video = await analyzeVideo({ url: videoUrl, dir, baseName: base, frames, transcribe });
      } catch (err) {
        s.video = { url: videoUrl, status: "error", error: err?.message || String(err), frames: [], transcript: null };
      }
    }
  }
  return post;
}

export function mediaFilesFromPost(post, { includeVideoFrames = true } = {}) {
  const files = [];
  for (const s of post?.slides || []) {
    if (s.local?.file) files.push(s.local.file);
    if (includeVideoFrames && Array.isArray(s.video?.frames)) {
      for (const f of s.video.frames) if (f?.file) files.push(f.file);
    }
  }
  if (post?.video && includeVideoFrames && Array.isArray(post.video.frames)) {
    for (const f of post.video.frames) if (f?.file) files.push(f.file);
  }
  return files;
}
