#!/usr/bin/env node
// BicaraFoto end-to-end test. Start the app first (npm start), then run:
//   node scripts/e2e.mjs [--base http://127.0.0.1:8080] [--voice piper] [--photo public/samples/contoh.jpg]
//                        [--script "..."] [--timeout 900] [--keep] [--out data/e2e]

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import ffmpegStatic from "ffmpeg-static";
import ffprobeStatic from "ffprobe-static";

const MB = 1024 * 1024;
const DEFAULT_SCRIPT =
  "Halo! Ini video percobaan BicaraFoto. Wajah saya bergerak saat saya bicara. Terima kasih.";
const MIME = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function printHelp() {
  console.log(`Pemakaian: node scripts/e2e.mjs [opsi]

  --base <url>       Alamat server (default http://127.0.0.1:8080)
  --voice <id>       piper | edge:gadis | edge:ardi (default piper)
  --photo <path>     Foto uji (default public/samples/contoh.jpg)
  --script "<teks>"  Naskah uji
  --timeout <detik>  Batas waktu menunggu render (default 900)
  --keep             Jangan hapus proyek uji setelah selesai
  --out <dir>        Folder hasil video (default data/e2e)`);
}

function parseArgs(argv) {
  const opts = {
    base: "http://127.0.0.1:8080",
    voice: "piper",
    photo: "public/samples/contoh.jpg",
    script: DEFAULT_SCRIPT,
    timeout: 900,
    keep: false,
    out: "data/e2e",
  };

  for (let i = 0; i < argv.length; i++) {
    let arg = argv[i];
    let inline = null;
    const eq = arg.indexOf("=");
    if (arg.startsWith("--") && eq !== -1) {
      inline = arg.slice(eq + 1);
      arg = arg.slice(0, eq);
    }
    const value = () => {
      if (inline !== null) return inline;
      const next = argv[++i];
      if (next === undefined) throw new Error(`Nilai untuk ${arg} tidak ada.`);
      return next;
    };
    switch (arg) {
      case "--base":
        opts.base = value();
        break;
      case "--voice":
        opts.voice = value();
        break;
      case "--photo":
        opts.photo = value();
        break;
      case "--script":
        opts.script = value();
        break;
      case "--timeout":
        opts.timeout = Number(value());
        break;
      case "--out":
        opts.out = value();
        break;
      case "--keep":
        opts.keep = true;
        break;
      case "--help":
      case "-h":
        printHelp();
        process.exit(0);
        break;
      default:
        throw new Error(`Argumen tidak dikenal: ${arg}`);
    }
  }

  opts.base = opts.base.replace(/\/+$/, "");
  if (!Number.isFinite(opts.timeout) || opts.timeout <= 0) {
    throw new Error("--timeout harus berupa angka positif (detik).");
  }
  return opts;
}

async function httpJson(url, init) {
  const res = await fetch(url, init);
  let data = null;
  try {
    data = await res.json();
  } catch {
    // Response body is not JSON.
  }
  return { res, data };
}

// Pixels that changed between two frames (mean RGB difference above a threshold).
function motionStats(a, b, width, height, threshold = 20) {
  const total = width * height;
  let changed = 0;
  let sumX = 0;
  let sumY = 0;
  for (let y = 0; y < height; y++) {
    let idx = y * width * 3;
    for (let x = 0; x < width; x++, idx += 3) {
      const d = (Math.abs(a[idx] - b[idx]) + Math.abs(a[idx + 1] - b[idx + 1]) + Math.abs(a[idx + 2] - b[idx + 2])) / 3;
      if (d > threshold) {
        changed++;
        sumX += x;
        sumY += y;
      }
    }
  }
  return {
    changed,
    fraction: total > 0 ? changed / total : 0,
    cx: changed > 0 ? sumX / changed / width : 0,
    cy: changed > 0 ? sumY / changed / height : 0,
  };
}

// Mean absolute difference over all RGB channels inside a fractional region.
function regionMeanAbsDiff(a, b, width, height, region) {
  const x0 = Math.max(0, Math.min(width - 1, Math.floor(region.x0 * width)));
  const x1 = Math.max(x0 + 1, Math.min(width, Math.floor(region.x1 * width)));
  const y0 = Math.max(0, Math.min(height - 1, Math.floor(region.y0 * height)));
  const y1 = Math.max(y0 + 1, Math.min(height, Math.floor(region.y1 * height)));
  let sum = 0;
  let count = 0;
  for (let y = y0; y < y1; y++) {
    let idx = (y * width + x0) * 3;
    for (let x = x0; x < x1; x++, idx += 3) {
      sum += Math.abs(a[idx] - b[idx]);
      sum += Math.abs(a[idx + 1] - b[idx + 1]);
      sum += Math.abs(a[idx + 2] - b[idx + 2]);
      count += 3;
    }
  }
  return count > 0 ? sum / count : 0;
}

function printSummary(summary) {
  console.log("\n=== Hasil E2E BicaraFoto ===");
  console.log(`Proyek      : ${summary.projectId}`);
  console.log(`Suara       : ${summary.voice}`);
  console.log(`Durasi video: ${summary.durationSec != null ? summary.durationSec.toFixed(2) : "?"} s`);
  console.log(`Waktu render: ${summary.renderSec != null ? summary.renderSec.toFixed(1) : "?"} s`);
  console.log(`Ukuran file : ${summary.sizeMB.toFixed(2)} MB`);
  console.log(`Codec       : ${summary.vCodec ?? "?"} / ${summary.aCodec ?? "?"}`);
  console.log(`FPS         : ${summary.fps || "?"}`);
  console.log(`Resolusi    : ${summary.width ?? "?"}x${summary.height ?? "?"}`);
  console.log(
    `gerak mulut : ${summary.movedPct != null ? summary.movedPct.toFixed(3) + "% piksel berubah" : "-"} (harus >= 0.05%, pusat di area wajah)`,
  );
  console.log(`bgDiff      : ${summary.bgDiff != null ? summary.bgDiff.toFixed(3) : "-"} (harus < 1.0)`);
  console.log(`File        : ${summary.videoPath}`);
  console.log("");
  for (const c of summary.checks) {
    console.log(`  [${c.ok ? "PASS" : "FAIL"}] ${c.name}${c.detail ? ` (${c.detail})` : ""}`);
  }
  console.log(`\nHASIL: ${summary.allOk ? "PASS" : "FAIL"}`);
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`Argumen salah: ${err.message}`);
    printHelp();
    return 2;
  }

  const base = opts.base;
  const voice = opts.voice;

  // 1. Health check.
  let health;
  try {
    const { res, data } = await httpJson(`${base}/api/health`);
    if (!res.ok || !data) throw new Error(`HTTP ${res.status}`);
    health = data;
  } catch (err) {
    console.error(`Tidak dapat memanggil ${base}/api/health: ${err.message}`);
    console.error("Pastikan aplikasi sudah berjalan (npm start) dan --base benar.");
    return 1;
  }
  if (!health.ok) {
    console.error("Health check gagal. Alat yang belum siap:");
    for (const item of (health.items ?? []).filter((i) => !i.ok)) {
      console.error(`  - ${item.label}: ${item.hint}`);
    }
    return 1;
  }
  console.log("Health check: OK");

  const checks = [];
  const check = (name, ok, detail = "") => {
    checks.push({ name, ok: !!ok, detail });
    return !!ok;
  };

  const photoPath = path.resolve(process.cwd(), opts.photo);
  const mime = MIME[path.extname(photoPath).toLowerCase()];
  if (!mime) {
    console.error(`Format foto tidak didukung: ${photoPath} (gunakan JPG, PNG, atau WEBP).`);
    return 1;
  }

  let projectId = null;
  let summary = null;
  let exitCode = 1;

  try {
    // 2. Create the test project.
    let photoBuf;
    try {
      photoBuf = await fsp.readFile(photoPath);
    } catch (err) {
      throw new Error(`Foto uji tidak dapat dibaca: ${photoPath} (${err.message})`);
    }
    const title = `Uji E2E ${voice} ${new Date().toISOString()}`;
    const form = new FormData();
    form.append("title", title);
    form.append("script", opts.script);
    form.append("voice", voice);
    form.append("photo", new Blob([photoBuf], { type: mime }), path.basename(photoPath));

    const created = await httpJson(`${base}/api/projects`, { method: "POST", body: form });
    if (!created.res.ok || !created.data?.id) {
      throw new Error(
        `Gagal membuat proyek (HTTP ${created.res.status}): ${created.data?.error ?? "tanpa pesan"}`,
      );
    }
    projectId = created.data.id;
    console.log(`Proyek uji dibuat: ${projectId} (suara ${voice})`);

    // 3. Start the render.
    const started = await httpJson(`${base}/api/projects/${projectId}/render`, { method: "POST" });
    if (started.res.status !== 202) {
      throw new Error(
        `POST render diharapkan HTTP 202, didapat ${started.res.status}: ${started.data?.error ?? ""}`,
      );
    }
    console.log("Render dimulai, menunggu selesai ...");

    // 4. Poll until done, error or timeout.
    const deadline = Date.now() + opts.timeout * 1000;
    let project = null;
    let lastLine = "";
    while (true) {
      try {
        const { res, data } = await httpJson(`${base}/api/projects/${projectId}`);
        if (!res.ok || !data?.project) throw new Error(`HTTP ${res.status}`);
        project = data.project;
        const line = `[${project.status}] ${project.progress}% ${project.stage ?? ""}`.trim();
        if (line !== lastLine) {
          console.log(`  ${line}`);
          lastLine = line;
        }
        if (project.status === "done") break;
        if (project.status === "error") {
          console.error(`Render gagal: ${project.error ?? "tanpa pesan error"}`);
          throw new Error("Render gagal.");
        }
      } catch (err) {
        if (err.message === "Render gagal.") throw err;
        console.log(`  (status belum terbaca: ${err.message})`);
      }
      if (Date.now() > deadline) {
        throw new Error(
          `Timeout setelah ${opts.timeout} detik (status terakhir: ${project?.status ?? "?"}).`,
        );
      }
      await sleep(2000);
    }

    // 5. Download the MP4.
    const outDir = path.resolve(process.cwd(), opts.out);
    await fsp.mkdir(outDir, { recursive: true });
    const videoPath = path.join(outDir, `e2e-${voice.replace(/:/g, "-")}.mp4`);
    const videoRes = await fetch(`${base}/api/projects/${projectId}/video`);
    if (!videoRes.ok) throw new Error(`Gagal mengunduh video: HTTP ${videoRes.status}`);
    const videoBuf = Buffer.from(await videoRes.arrayBuffer());
    if (videoBuf.length === 0) throw new Error("File video yang diunduh kosong.");
    await fsp.writeFile(videoPath, videoBuf);
    const sizeMB = videoBuf.length / MB;
    console.log(`Video diunduh: ${videoPath} (${sizeMB.toFixed(2)} MB)`);

    // 6. Inspect with ffprobe and 7. check motion with ffmpeg.
    const ffprobeBin = ffprobeStatic?.path ?? ffprobeStatic;
    const ffmpegBin = ffmpegStatic;
    if (!ffprobeBin || !fs.existsSync(ffprobeBin)) {
      throw new Error("Binary ffprobe tidak ditemukan (paket ffprobe-static). Jalankan npm install.");
    }
    if (!ffmpegBin || !fs.existsSync(ffmpegBin)) {
      throw new Error("Binary ffmpeg tidak ditemukan (paket ffmpeg-static). Jalankan npm install.");
    }

    const probe = spawnSync(
      ffprobeBin,
      ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", videoPath],
      { encoding: "utf8", maxBuffer: 16 * MB },
    );
    if (probe.status !== 0) {
      throw new Error(`ffprobe gagal: ${probe.stderr?.trim() || probe.error?.message || "tidak diketahui"}`);
    }
    let info;
    try {
      info = JSON.parse(probe.stdout);
    } catch {
      throw new Error("Output ffprobe bukan JSON yang valid.");
    }

    const streams = info.streams ?? [];
    const vStream = streams.find((s) => s.codec_type === "video");
    const aStream = streams.find((s) => s.codec_type === "audio");
    const format = info.format ?? {};
    const durationSec = Number(format.duration ?? vStream?.duration ?? NaN);
    const width = Number(vStream?.width);
    const height = Number(vStream?.height);
    const fps = vStream?.r_frame_rate ?? "";
    const expectedDuration = Number(project.durationSec);

    check("codec video h264", vStream?.codec_name === "h264", `codec=${vStream?.codec_name ?? "tidak ada"}`);
    check("codec audio aac", aStream?.codec_name === "aac", `codec=${aStream?.codec_name ?? "tidak ada"}`);
    check("fps 25/1", fps === "25/1", `r_frame_rate=${fps || "?"}`);
    check(
      "lebar dan tinggi genap",
      Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0 && width % 2 === 0 && height % 2 === 0,
      `${width}x${height}`,
    );
    check("durasi video > 1 detik", Number.isFinite(durationSec) && durationSec > 1, `${durationSec.toFixed(2)} s`);
    check(
      "durasi sesuai laporan proyek (selisih <= 0,5 s)",
      Number.isFinite(durationSec) && Number.isFinite(expectedDuration) && Math.abs(durationSec - expectedDuration) <= 0.5,
      `video=${Number.isFinite(durationSec) ? durationSec.toFixed(2) : "?"} s, proyek=${Number.isFinite(expectedDuration) ? expectedDuration.toFixed(2) : "?"} s`,
    );
    const streamAudioDur = Number(aStream?.duration ?? NaN);
    let audioDur = 0;
    if (aStream) {
      audioDur = Number.isFinite(streamAudioDur) && streamAudioDur > 0 ? streamAudioDur : durationSec;
    }
    check("durasi audio > 0,8 detik", Number.isFinite(audioDur) && audioDur > 0.8, `${audioDur.toFixed(2)} s`);

    let movedPct = null;
    let bgDiff = null;
    try {
      const extractFrame = (timeSec) => {
        const r = spawnSync(
          ffmpegBin,
          ["-v", "error", "-ss", String(timeSec), "-i", videoPath, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
          { maxBuffer: 256 * MB },
        );
        if (r.status !== 0) {
          throw new Error(`ffmpeg gagal mengekstrak frame: ${r.stderr?.toString().trim() || "tidak diketahui"}`);
        }
        return r.stdout;
      };

      const t1 = 0.25;
      const t2 = Math.min(1.25, durationSec / 2 + 0.25);
      if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
        check("cek gerakan mulut", false, "dimensi video tidak diketahui");
      } else {
        const frameA = extractFrame(t1);
        const frameB = extractFrame(t2);
        const frameSize = width * height * 3;
        const framesOk = frameA.length === frameSize && frameB.length === frameSize;
        if (!framesOk) {
          check(
            "cek gerakan mulut",
            false,
            `ukuran frame tidak sesuai: ${frameA.length} dan ${frameB.length} byte, harus ${frameSize}`,
          );
        } else {
          const bgRect = { x0: 0.02, x1: 0.25, y0: 0.02, y1: 0.18 };
          const stats = motionStats(frameA, frameB, width, height);
          movedPct = stats.fraction * 100;
          bgDiff = regionMeanAbsDiff(frameA, frameB, width, height, bgRect);
          const where = stats.changed > 0 ? `pusat perubahan x=${stats.cx.toFixed(2)}, y=${stats.cy.toFixed(2)}` : "tidak ada perubahan";
          check(
            "area mulut bergerak (>= 0,05% piksel berubah)",
            stats.fraction >= 0.0005,
            `${stats.changed} piksel, ${movedPct.toFixed(3)}% (t=${t1} s vs t=${t2.toFixed(2)} s; ${where})`,
          );
          check(
            "perubahan ada di area wajah (x 0,25-0,75; y 0,25-0,70)",
            stats.changed > 0 && stats.cx >= 0.25 && stats.cx <= 0.75 && stats.cy >= 0.25 && stats.cy <= 0.7,
            where,
          );
          check("latar belakang diam (bgDiff < 1.0)", bgDiff < 1.0, bgDiff.toFixed(3));
        }
      }
    } catch (err) {
      check("cek gerakan mulut", false, err.message);
    }

    const allOk = checks.length > 0 && checks.every((c) => c.ok);
    exitCode = allOk ? 0 : 1;
    summary = {
      projectId,
      voice,
      durationSec: Number.isFinite(durationSec) ? durationSec : expectedDuration,
      renderSec: project.renderSec,
      sizeMB,
      vCodec: vStream?.codec_name,
      aCodec: aStream?.codec_name,
      fps,
      width,
      height,
      movedPct,
      bgDiff,
      videoPath: path.relative(process.cwd(), videoPath),
      checks,
      allOk,
    };
  } catch (err) {
    console.error(`\nE2E gagal: ${err.message}`);
    exitCode = 1;
  } finally {
    if (summary) printSummary(summary);
    if (projectId) {
      if (opts.keep) {
        console.log(`Proyek uji disimpan (--keep): ${projectId}`);
      } else {
        try {
          const { res, data } = await httpJson(`${base}/api/projects/${projectId}`, {
            method: "DELETE",
          });
          if (res.ok) {
            console.log(`Proyek uji dihapus: ${projectId}`);
          } else {
            console.log(
              `Catatan: proyek uji ${projectId} tidak dapat dihapus: ${data?.error ?? `HTTP ${res.status}`}`,
            );
          }
        } catch (err) {
          console.log(`Catatan: gagal menghapus proyek uji: ${err.message}`);
        }
      }
    }
  }

  return exitCode;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
