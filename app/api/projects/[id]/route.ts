import fs from "node:fs/promises";
import { prisma } from "@/lib/db";
import { getProjectView, isBusy, readProgress } from "@/lib/projects";
import { projectDir } from "@/lib/paths";
import { LIMITS, isVoiceId } from "@/lib/voices";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const { id } = await params;
  const project = await getProjectView(id);
  if (!project) return Response.json({ error: "Proyek tidak ditemukan." }, { status: 404 });
  return Response.json({ project });
}

export async function PATCH(req: Request, { params }: Ctx) {
  const { id } = await params;
  const row = await prisma.project.findUnique({ where: { id } });
  if (!row) return Response.json({ error: "Proyek tidak ditemukan." }, { status: 404 });

  if (isBusy(row, await readProgress(id))) {
    return Response.json(
      { error: "Video sedang dibuat. Tunggu selesai sebelum mengubah proyek." },
      { status: 409 },
    );
  }

  let body: { title?: unknown; script?: unknown; voice?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Format data tidak benar." }, { status: 400 });
  }

  const data: { title?: string; script?: string; voice?: string } = {};
  if (body.title !== undefined) {
    const title = String(body.title).trim();
    if (!title || title.length > LIMITS.titleMax) {
      return Response.json(
        { error: `Judul wajib diisi, paling banyak ${LIMITS.titleMax} karakter.` },
        { status: 400 },
      );
    }
    data.title = title;
  }
  if (body.script !== undefined) {
    const script = String(body.script).replace(/\r\n/g, "\n").trim();
    if (script.length < LIMITS.scriptMin || script.length > LIMITS.scriptMax) {
      return Response.json(
        { error: `Naskah harus ${LIMITS.scriptMin}-${LIMITS.scriptMax} karakter.` },
        { status: 400 },
      );
    }
    data.script = script;
  }
  if (body.voice !== undefined) {
    const voice = String(body.voice);
    if (!isVoiceId(voice)) {
      return Response.json({ error: "Pilihan suara tidak dikenal." }, { status: 400 });
    }
    data.voice = voice;
  }

  await prisma.project.update({ where: { id }, data });
  const project = await getProjectView(id);
  return Response.json({ project });
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const { id } = await params;
  const row = await prisma.project.findUnique({ where: { id } });
  if (!row) return Response.json({ error: "Proyek tidak ditemukan." }, { status: 404 });
  if (isBusy(row, await readProgress(id))) {
    return Response.json(
      { error: "Video sedang dibuat. Tunggu selesai sebelum menghapus proyek." },
      { status: 409 },
    );
  }
  await prisma.project.delete({ where: { id } });
  await fs.rm(projectDir(id), { recursive: true, force: true });
  return Response.json({ ok: true });
}
