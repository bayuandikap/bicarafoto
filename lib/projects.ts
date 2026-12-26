// Project state helpers shared by API routes and server pages.
import fs from "node:fs/promises";
import path from "node:path";
import { prisma } from "./db";
import { projectDir } from "./paths";

export type Progress = {
  status?: "rendering" | "done" | "error";
  progress?: number;
  stage?: string;
  error?: string | null;
  durationSec?: number | null;
  renderSec?: number | null;
  output?: string | null;
  updatedAt?: number; // unix seconds, written by the worker
};

export type ProjectView = {
  id: string;
  title: string;
  script: string;
  voice: string;
  status: string;
  error: string | null;
  stage: string;
  progress: number;
  durationSec: number | null;
  renderSec: number | null;
  renderedScript: string | null;
  renderedVoice: string | null;
  hasVideo: boolean;
  stale: boolean; // script or voice changed after the last render
  createdAt: string;
  updatedAt: string;
};

export async function readProgress(id: string): Promise<Progress | null> {
  try {
    const raw = await fs.readFile(path.join(projectDir(id), "progress.json"), "utf8");
    return JSON.parse(raw) as Progress;
  } catch {
    return null;
  }
}

export async function writeProgress(id: string, progress: Progress): Promise<void> {
  const dir = projectDir(id);
  await fs.mkdir(dir, { recursive: true });
  const tmp = path.join(dir, "progress.json.tmp");
  const data = { ...progress, updatedAt: progress.updatedAt ?? Date.now() / 1000 };
  await fs.writeFile(tmp, JSON.stringify(data), "utf8");
  await fs.rename(tmp, path.join(dir, "progress.json"));
}

const STALE_SECONDS = 120;

// A project is busy when the worker is alive. A worker that stopped writing
// progress for two minutes is treated as dead so the user can render again.
export function isBusy(
  project: { status: string; updatedAt: Date },
  prog: Progress | null,
): boolean {
  if (prog?.status === "rendering") {
    const age = Date.now() / 1000 - (prog.updatedAt ?? 0);
    return age < STALE_SECONDS;
  }
  if (prog?.status === "done" || prog?.status === "error") return false;
  if (project.status === "queued" || project.status === "rendering") {
    const age = Date.now() / 1000 - project.updatedAt.getTime() / 1000;
    return age < 60;
  }
  return false;
}

type ProjectRow = Awaited<ReturnType<typeof prisma.project.findUniqueOrThrow>>;

function toView(row: ProjectRow, prog: Progress | null): ProjectView {
  const status = prog?.status ?? row.status;
  const error = prog ? (prog.error ?? null) : row.error;
  const durationSec = prog?.durationSec ?? row.durationSec;
  const renderSec = prog?.renderSec ?? row.renderSec;
  const progress = prog?.progress ?? row.progress;
  const stage = prog?.stage ?? row.stage ?? "";
  return {
    id: row.id,
    title: row.title,
    script: row.script,
    voice: row.voice,
    status,
    error,
    stage,
    progress,
    durationSec,
    renderSec,
    renderedScript: row.renderedScript,
    renderedVoice: row.renderedVoice,
    hasVideo: status === "done",
    stale: status === "done" && (row.renderedScript !== row.script || row.renderedVoice !== row.voice),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function getProjectView(id: string): Promise<ProjectView | null> {
  const row = await prisma.project.findUnique({ where: { id } });
  if (!row) return null;
  const prog = await readProgress(id);
  const view = toView(row, prog);

  // Bring the database in line with the worker's progress file.
  if (view.status !== row.status || view.progress !== row.progress || view.error !== row.error) {
    await prisma.project.update({
      where: { id },
      data: {
        status: view.status,
        progress: view.progress,
        stage: view.stage,
        error: view.error,
        durationSec: view.durationSec,
        renderSec: view.renderSec,
        ...(view.status === "done"
          ? { renderedScript: row.script, renderedVoice: row.voice }
          : {}),
      },
    });
  }
  return view;
}

export async function listProjectViews(): Promise<ProjectView[]> {
  const rows = await prisma.project.findMany({ orderBy: { createdAt: "desc" } });
  const views = await Promise.all(
    rows.map(async (row) => toView(row, await readProgress(row.id))),
  );
  return views;
}
