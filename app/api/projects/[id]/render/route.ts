import { spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { prisma } from "@/lib/db";
import { checkHealth } from "@/lib/health";
import {
  PIPER_MODEL,
  ROOT,
  WAV2LIP_MODEL,
  WORKER_MAIN,
  YUNET_MODEL,
  ffmpegPath,
  projectDir,
  venvPython,
} from "@/lib/paths";
import { isBusy, readProgress, writeProgress } from "@/lib/projects";
import { voiceLabel } from "@/lib/voices";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(_req: Request, { params }: Ctx) {
  const { id } = await params;
  const project = await prisma.project.findUnique({ where: { id } });
  if (!project) return Response.json({ error: "Proyek tidak ditemukan." }, { status: 404 });

  const health = checkHealth();
  if (!health.ok) {
    const missing = health.items.filter((i) => !i.ok).map((i) => i.label);
    return Response.json(
      {
        error: `Alat belum lengkap: ${missing.join(", ")}. Jalankan \`npm run setup\` lalu coba lagi.`,
      },
      { status: 503 },
    );
  }

  if (isBusy(project, await readProgress(id))) {
    return Response.json({ error: "Video sedang dibuat. Tunggu sampai selesai." }, { status: 409 });
  }

  const dir = projectDir(id);
  const job = {
    projectId: id,
    root: ROOT,
    outDir: dir,
    photo: path.join(dir, project.photoFile),
    script: project.script,
    voice: project.voice,
    model: WAV2LIP_MODEL,
    yunet: YUNET_MODEL,
    piperModel: PIPER_MODEL,
    ffmpeg: ffmpegPath(),
  };
  const jobPath = path.join(dir, "job.json");
  await fsp.writeFile(jobPath, JSON.stringify(job, null, 2), "utf8");

  // Clear the previous result so a failed run never shows an old video.
  await fsp.rm(path.join(dir, "hasil.mp4"), { force: true });

  const starting = {
    status: "rendering" as const,
    progress: 2,
    stage: `Menyiapkan ${voiceLabel(project.voice)}...`,
    error: null,
    durationSec: null,
    renderSec: null,
    output: null,
  };
  await writeProgress(id, starting);
  await prisma.project.update({
    where: { id },
    data: {
      status: "rendering",
      progress: starting.progress,
      stage: starting.stage,
      error: null,
    },
  });

  const log = fs.openSync(path.join(dir, "worker.log"), "w");
  try {
    const child = spawn(venvPython(), [WORKER_MAIN, "--job", jobPath], {
      cwd: ROOT,
      detached: true,
      stdio: ["ignore", log, log],
      env: { ...process.env, PYTHONUNBUFFERED: "1", PYTHONIOENCODING: "utf-8" },
    });
    child.on("error", (err) => {
      void writeProgress(id, {
        status: "error",
        progress: 0,
        stage: "Gagal",
        error: `Worker tidak dapat dijalankan: ${err.message}`,
      });
    });
    child.unref();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await writeProgress(id, {
      status: "error",
      progress: 0,
      stage: "Gagal",
      error: `Worker tidak dapat dijalankan: ${message}`,
    });
    return Response.json({ error: `Worker tidak dapat dijalankan: ${message}` }, { status: 500 });
  } finally {
    fs.closeSync(log);
  }

  return Response.json({ ok: true, status: "rendering" }, { status: 202 });
}
