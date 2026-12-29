#!/usr/bin/env node
// Install/check optional video analysis dependencies (ffmpeg + whisper.cpp + model) into the cache dir.
// Usage: instagram-agent setup [--check] [--force]
import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createGunzip } from "node:zlib";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { ensureDir, writeJson } from "./ig_core.mjs";
import { BIN_DIR, MODEL_DIR, videoCapabilities, findFfmpeg, findWhisper, findWhisperModel, whichInPath } from "./ig_video.mjs";

const execFileAsync = promisify(execFile);

const FFMPEG_URLS = {
  "win32-x64": "https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/ffmpeg-win32-x64.gz",
  "linux-x64": "https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/ffmpeg-linux-x64.gz",
  "darwin-x64": "https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/ffmpeg-darwin-x64.gz",
  "darwin-arm64": "https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/ffmpeg-darwin-arm64.gz",
};

const WHISPER_ZIPS = {
  "win32-x64": "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip",
  "linux-x64": "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-ubuntu-x64.tar.gz",
};

const WHISPER_MODELS = [
  "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base-q5_1.bin",
  "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny-q5_1.bin",
];

const MODEL_FILE = "ggml-base-q5_1.bin";

async function downloadToFile(url, file) {
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  await ensureDir(path.dirname(file));
  const tmp = `${file}.part`;
  const body = Readable.fromWeb(res.body);
  const isGz = url.endsWith(".gz");
  if (isGz) {
    await pipeline(body, createGunzip(), (await import("node:fs")).createWriteStream(tmp));
  } else {
    await pipeline(body, (await import("node:fs")).createWriteStream(tmp));
  }
  await fs.rename(tmp, file);
  return (await fs.stat(file)).size;
}

async function extractArchive(archive, destDir) {
  await ensureDir(destDir);
  const cmds = process.platform === "win32"
    ? [["tar", ["-xf", archive, "-C", destDir]]]
    : [["tar", ["-xf", archive, "-C", destDir]], ["unzip", ["-o", archive, "-d", destDir]]];
  let lastErr;
  for (const [cmd, args] of cmds) {
    if (!whichInPath(cmd)) continue;
    try {
      await execFileAsync(cmd, args, { timeout: 120000, maxBuffer: 4 * 1024 * 1024 });
      return;
    } catch (err) {
      lastErr = err;
    }
  }
  if (process.platform === "win32") {
    try {
      await execFileAsync("powershell", ["-NoProfile", "-Command", `Expand-Archive -Force -Path '${archive}' -DestinationPath '${destDir}'`], {
        timeout: 120000,
      });
      return;
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(`could not extract ${archive}: ${lastErr?.message || "no extractor found"}`);
}

async function findFileRecursive(dir, names) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isFile() && names.includes(e.name.toLowerCase())) return p;
    if (e.isDirectory()) {
      const found = await findFileRecursive(p, names);
      if (found) return found;
    }
  }
  return null;
}

async function installFfmpeg({ force }) {
  const existing = findFfmpeg();
  if (existing && existing.source !== "PATH" && !force) return { status: "already", path: existing.path };
  if (existing && !force) return { status: "already", path: existing.path, source: existing.source };
  const key = `${process.platform}-${process.arch}`;
  const url = FFMPEG_URLS[key];
  if (!url) throw new Error(`no prebuilt ffmpeg for ${key}; install ffmpeg and set IG_FFMPEG`);
  const exeName = process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
  const dest = path.join(BIN_DIR, exeName);
  const bytes = await downloadToFile(url, dest);
  if (process.platform !== "win32") await fs.chmod(dest, 0o755);
  return { status: "installed", path: dest, bytes };
}

async function installWhisper({ force }) {
  const existingExe = findWhisper();
  if (existingExe && !force) return { status: "already", path: existingExe.path, source: existingExe.source };
  const key = `${process.platform}-${process.arch}`;
  const url = WHISPER_ZIPS[key];
  if (!url) {
    throw new Error(
      `no prebuilt whisper.cpp archive for ${key}; install with \`brew install whisper-cpp\` or build whisper.cpp and set IG_WHISPER_CMD`,
    );
  }
  const archive = path.join(BIN_DIR, `whisper-${key}${url.endsWith(".zip") ? ".zip" : ".tar.gz"}`);
  await downloadToFile(url, archive);
  const destDir = path.join(BIN_DIR, "whisper");
  await fs.rm(destDir, { recursive: true, force: true });
  await extractArchive(archive, destDir);
  const names = process.platform === "win32" ? ["whisper-cli.exe", "main.exe"] : ["whisper-cli", "main"];
  const found = await findFileRecursive(destDir, names);
  if (!found) throw new Error(`whisper archive extracted but no CLI found in ${destDir}`);
  if (process.platform !== "win32") await fs.chmod(found, 0o755);
  return { status: "installed", path: found };
}

async function installModel({ force }) {
  const existing = findWhisperModel();
  if (existing && !force) return { status: "already", path: existing };
  const dest = path.join(MODEL_DIR, MODEL_FILE);
  let lastErr;
  for (const url of WHISPER_MODELS) {
    try {
      const bytes = await downloadToFile(url, dest);
      return { status: "installed", path: dest, bytes };
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(`could not download whisper model: ${lastErr?.message || lastErr}`);
}

async function main() {
  const argv = process.argv.slice(2);
  const check = argv.includes("--check");
  const force = argv.includes("--force");
  const caps = videoCapabilities();

  if (check) {
    console.log(JSON.stringify({ ...caps, modelDir: MODEL_DIR, binDir: BIN_DIR }, null, 2));
    process.exit(caps.ready ? 0 : 1);
  }

  const steps = {};
  steps.ffmpeg = await installFfmpeg({ force }).catch((err) => ({ status: "error", error: err?.message || String(err) }));
  steps.whisper = await installWhisper({ force }).catch((err) => ({ status: "error", error: err?.message || String(err) }));
  steps.model = await installModel({ force }).catch((err) => ({ status: "error", error: err?.message || String(err) }));

  const after = videoCapabilities();
  const result = { ok: after.ready, steps, capabilities: after, binDir: BIN_DIR, modelDir: MODEL_DIR };
  await writeJson(path.join(path.dirname(MODEL_DIR), "setup.json"), result);
  console.log(JSON.stringify(result, null, 2));
  process.exit(after.ready ? 0 : 1);
}

main().catch((err) => {
  console.error(err?.message || String(err));
  process.exit(1);
});
