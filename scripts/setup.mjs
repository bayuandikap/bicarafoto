#!/usr/bin/env node
// BicaraFoto setup: downloads models, creates the Python venv (with Piper), and prepares SQLite.
// Cross-platform (linux x64, win32 x64, darwin), Node >= 20 (uses global fetch).
// Safe to run again: existing files are skipped.

import { spawnSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { finished } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const IS_WIN = process.platform === "win32";
const MB = 1024 * 1024;

const MODELS_DIR = path.join(ROOT, "models");
const PIPER_DIR = path.join(MODELS_DIR, "piper");
const DATA_DIR = path.join(ROOT, "data");
const PROJECTS_DIR = path.join(DATA_DIR, "projects");
const VENV_DIR = path.join(ROOT, ".venv");
const VENV_PY = IS_WIN
  ? path.join(VENV_DIR, "Scripts", "python.exe")
  : path.join(VENV_DIR, "bin", "python");

const FILES = [
  {
    dest: "models/wav2lip_256.onnx",
    url: "https://github.com/instant-high/wav2lip-onnx-256/releases/download/v1.0.0/wav2lip_256.onnx",
    minBytes: 200 * MB,
  },
  {
    dest: "models/yunet_face_detection_2023mar.onnx",
    url: "https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx",
    minBytes: 100 * 1024,
  },
  {
    dest: "models/piper/id_ID-news_tts-medium.onnx",
    url: "https://huggingface.co/rhasspy/piper-voices/resolve/main/id/id_ID/news_tts/medium/id_ID-news_tts-medium.onnx",
    minBytes: 30 * MB,
  },
  {
    dest: "models/piper/id_ID-news_tts-medium.onnx.json",
    url: "https://huggingface.co/rhasspy/piper-voices/resolve/main/id/id_ID/news_tts/medium/id_ID-news_tts-medium.onnx.json",
    minBytes: 100,
  },
];

function fmtMb(bytes) {
  return (bytes / MB).toFixed(1);
}

async function download(url, dest, minBytes, displayName) {
  const name = displayName || path.basename(dest);
  try {
    const existing = await fsp.stat(dest);
    if (existing.size >= minBytes) {
      console.log(`  = ${name} sudah ada (${fmtMb(existing.size)} MB), dilewati.`);
      return;
    }
  } catch {
    // Not downloaded yet.
  }

  await fsp.mkdir(path.dirname(dest), { recursive: true });
  const part = dest + ".part";
  console.log(`  Mengunduh ${name} ...`);

  let res;
  try {
    res = await fetch(url, { redirect: "follow" });
  } catch (err) {
    throw new Error(`Gagal mengunduh ${name}: ${err.message}\n  URL: ${url}`);
  }
  if (!res.ok || !res.body) {
    throw new Error(`Gagal mengunduh ${name}: HTTP ${res.status}\n  URL: ${url}`);
  }

  const total = Number(res.headers.get("content-length")) || 0;
  let received = 0;
  let nextMark = 10; // percent marks when size is known
  let nextBytes = 10 * MB; // byte marks when size is unknown

  const printProgress = () => {
    if (total > 0) {
      const pct = Math.min(100, Math.floor((received / total) * 100));
      console.log(`    ${name}  ${fmtMb(received)} / ${fmtMb(total)} MB (${pct}%)`);
    } else {
      console.log(`    ${name}  ${fmtMb(received)} MB`);
    }
  };

  printProgress();
  const out = fs.createWriteStream(part);
  try {
    for await (const chunk of res.body) {
      received += chunk.length;
      if (!out.write(chunk)) await once(out, "drain");
      if (total > 0) {
        if (nextMark <= 100 && received * 100 >= total * nextMark) {
          printProgress();
          nextMark = nextMark >= 100 ? Infinity : nextMark + 10;
        }
      } else if (received >= nextBytes) {
        printProgress();
        nextBytes += 10 * MB;
      }
    }
    out.end();
    await finished(out);
  } catch (err) {
    out.destroy();
    await fsp.rm(part, { force: true });
    throw new Error(`Gagal mengunduh ${name}: ${err.message}\n  URL: ${url}`);
  }

  const stat = await fsp.stat(part).catch(() => null);
  if (!stat || stat.size < minBytes) {
    await fsp.rm(part, { force: true });
    const size = stat ? `${fmtMb(stat.size)} MB` : "0 byte";
    throw new Error(`Unduhan ${name} tidak lengkap (${size}). Jalankan ulang npm run setup.`);
  }
  await fsp.rename(part, dest);
  printProgress();
  console.log(`  ${name} siap.`);
}

async function ensureVenv() {
  if (!fs.existsSync(VENV_PY)) {
    console.log("  Membuat Python venv (.venv) ...");
    const candidates = IS_WIN
      ? [
          ["py", ["-3", "-m", "venv", VENV_DIR]],
          ["python", ["-m", "venv", VENV_DIR]],
        ]
      : [["python3", ["-m", "venv", VENV_DIR]]];
    let created = false;
    for (const [cmd, args] of candidates) {
      const result = spawnSync(cmd, args, { cwd: ROOT, stdio: "inherit" });
      if (result.status === 0 && fs.existsSync(VENV_PY)) {
        created = true;
        break;
      }
    }
    if (!created) {
      throw new Error(
        "Gagal membuat Python venv. Pastikan Python 3.10-3.12 terpasang.\n" +
          "  Di Linux: sudo apt install python3 python3-venv\n" +
          "  Di Windows: pasang Python dari https://www.python.org/downloads/ (centang 'Add python.exe to PATH').",
      );
    }
  } else {
    console.log("  = Venv .venv sudah ada, dilewati.");
  }

  console.log("  Memasang paket Python (numpy, onnxruntime, opencv, edge-tts, piper-tts) ...");
  const pip = spawnSync(
    VENV_PY,
    ["-m", "pip", "install", "--disable-pip-version-check", "-r", "worker/requirements.txt"],
    { cwd: ROOT, stdio: "inherit" },
  );
  if (pip.status !== 0) {
    throw new Error("Gagal memasang paket Python. Periksa pesan di atas, lalu jalankan ulang npm run setup.");
  }
  console.log("  Paket Python siap.");
}

function setupDatabase() {
  const opts = { cwd: ROOT, stdio: "inherit", shell: IS_WIN };
  console.log("  npx prisma generate");
  const generate = spawnSync("npx", ["prisma", "generate"], opts);
  if (generate.status !== 0) throw new Error("npx prisma generate gagal.");
  console.log("  npx prisma db push");
  const push = spawnSync("npx", ["prisma", "db", "push", "--skip-generate"], opts);
  if (push.status !== 0) throw new Error("npx prisma db push gagal.");
  if (!fs.existsSync(path.join(DATA_DIR, "bicara.db"))) {
    throw new Error("Database data/bicara.db tidak ditemukan setelah prisma db push.");
  }
  console.log("  Database siap (data/bicara.db).");
}

function printSummary() {
  console.log("\nRingkasan:");
  for (const file of FILES) {
    const full = path.join(ROOT, file.dest);
    const stat = fs.existsSync(full) ? fs.statSync(full) : null;
    const ok = !!stat && stat.size >= file.minBytes;
    console.log(`  [${ok ? "ok" : "--"}] ${file.dest}${stat ? ` (${fmtMb(stat.size)} MB)` : ""}`);
  }
  const venvOk = fs.existsSync(VENV_PY);
  console.log(`  [${venvOk ? "ok" : "--"}] Python venv: ${path.relative(ROOT, VENV_DIR)}`);
  let piperOk = false;
  if (venvOk) {
    const r = spawnSync(VENV_PY, ["-c", "import piper"], { cwd: ROOT, stdio: "ignore" });
    piperOk = r.status === 0;
  }
  console.log(`  [${piperOk ? "ok" : "--"}] Paket Piper (piper-tts) di venv`);
  const dbOk = fs.existsSync(path.join(DATA_DIR, "bicara.db"));
  console.log(`  [${dbOk ? "ok" : "--"}] Database: data/bicara.db`);

  console.log("\nLangkah berikutnya:");
  console.log("  1. npm run build");
  console.log("  2. npm start");
  console.log("  3. Buka http://localhost:8080");
}

async function main() {
  console.log("BicaraFoto setup");

  await fsp.mkdir(DATA_DIR, { recursive: true });
  await fsp.mkdir(PROJECTS_DIR, { recursive: true });
  await fsp.mkdir(MODELS_DIR, { recursive: true });
  await fsp.mkdir(PIPER_DIR, { recursive: true });

  console.log("\n[1/4] Mengunduh model dan suara Piper");
  for (const file of FILES) {
    await download(file.url, path.join(ROOT, file.dest), file.minBytes);
  }

  console.log("\n[2/3] Menyiapkan Python dan paketnya");
  await ensureVenv();

  console.log("\n[3/3] Menyiapkan database");
  setupDatabase();

  printSummary();
}

main().catch((err) => {
  console.error(`\nSetup gagal: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
