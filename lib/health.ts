// Checks that the tools and models are in place.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  DATA_DIR,
  PIPER_MODEL,
  ROOT,
  WAV2LIP_MODEL,
  WORKER_MAIN,
  YUNET_MODEL,
  ffmpegPath,
  venvPython,
} from "./paths";

export type HealthItem = {
  key: string;
  label: string;
  ok: boolean;
  hint: string;
};

export type Health = {
  ok: boolean;
  items: HealthItem[];
};

const SETUP_HINT = "Jalankan `npm run setup` di folder aplikasi.";

function fileOk(p: string, minBytes = 1): boolean {
  try {
    return fs.statSync(p).size >= minBytes;
  } catch {
    return false;
  }
}

export function checkHealth(): Health {
  const items: HealthItem[] = [];

  items.push({
    key: "python",
    label: "Python (.venv)",
    ok: fileOk(venvPython()),
    hint: SETUP_HINT,
  });

  items.push({
    key: "worker",
    label: "Worker",
    ok: fileOk(WORKER_MAIN),
    hint: "File worker/main.py tidak ada.",
  });

  items.push({
    key: "wav2lip",
    label: "Model Wav2Lip 256",
    ok: fileOk(WAV2LIP_MODEL, 100 * 1024 * 1024),
    hint: SETUP_HINT,
  });

  items.push({
    key: "yunet",
    label: "Detektor wajah YuNet",
    ok: fileOk(YUNET_MODEL, 50 * 1024),
    hint: SETUP_HINT,
  });

  items.push({
    key: "piper",
    label: "Suara offline Piper (model + paket)",
    ok: fileOk(PIPER_MODEL, 10 * 1024 * 1024),
    hint: SETUP_HINT,
  });

  let ffmpegOk = false;
  try {
    const r = spawnSync(ffmpegPath(), ["-version"], { timeout: 10000 });
    ffmpegOk = r.status === 0;
  } catch {
    ffmpegOk = false;
  }
  items.push({
    key: "ffmpeg",
    label: "ffmpeg",
    ok: ffmpegOk,
    hint: "Pasang ffmpeg, atau jalankan `npm run setup` (memasang ffmpeg-static).",
  });

  items.push({
    key: "db",
    label: "Database",
    ok: fileOk(path.join(DATA_DIR, "bicara.db")),
    hint: SETUP_HINT,
  });

  const pyDeps = (() => {
    try {
      const r = spawnSync(
        venvPython(),
        ["-c", "import numpy, onnxruntime, cv2, edge_tts, piper; print('ok')"],
        { timeout: 30000, cwd: ROOT },
      );
      return r.status === 0;
    } catch {
      return false;
    }
  })();
  items.push({
    key: "pydeps",
    label: "Paket Python (numpy, onnxruntime, opencv, edge-tts, piper-tts)",
    ok: pyDeps,
    hint: SETUP_HINT,
  });

  return { ok: items.every((i) => i.ok), items };
}
