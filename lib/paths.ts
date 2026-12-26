// Server-only paths.
import path from "node:path";
import fs from "node:fs";

export const ROOT = process.cwd();
export const DATA_DIR = path.join(ROOT, "data");
export const PROJECTS_DIR = path.join(DATA_DIR, "projects");
export const MODELS_DIR = path.join(ROOT, "models");
export const WORKER_MAIN = path.join(ROOT, "worker", "main.py");

export const WAV2LIP_MODEL = path.join(MODELS_DIR, "wav2lip_256.onnx");
export const YUNET_MODEL = path.join(MODELS_DIR, "yunet_face_detection_2023mar.onnx");
export const PIPER_MODEL = path.join(MODELS_DIR, "piper", "id_ID-news_tts-medium.onnx");

export function projectDir(id: string): string {
  return path.join(PROJECTS_DIR, id);
}

export function venvPython(): string {
  if (process.env.BICARA_PYTHON) return process.env.BICARA_PYTHON;
  const win = process.platform === "win32";
  return path.join(ROOT, ".venv", win ? "Scripts" : "bin", win ? "python.exe" : "python");
}

let ffmpegCache: string | null | undefined;

// ffmpeg binary: FFMPEG_PATH, else the one shipped by the ffmpeg-static package,
// else "ffmpeg" from PATH.
export function ffmpegPath(): string {
  if (ffmpegCache !== undefined) return ffmpegCache ?? "ffmpeg";
  if (process.env.FFMPEG_PATH) {
    ffmpegCache = process.env.FFMPEG_PATH;
    return ffmpegCache;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require("ffmpeg-static");
    const p: string | null = typeof mod === "string" ? mod : mod?.default ?? null;
    if (p && fs.existsSync(p)) {
      ffmpegCache = p;
      return p;
    }
  } catch {
    // package missing: fall back to PATH
  }
  ffmpegCache = null;
  return "ffmpeg";
}
