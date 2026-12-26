import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { prisma } from "@/lib/db";
import { listProjectViews } from "@/lib/projects";
import { projectDir } from "@/lib/paths";
import { LIMITS, isVoiceId } from "@/lib/voices";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export async function GET() {
  const projects = await listProjectViews();
  return Response.json({ projects });
}

export async function POST(req: Request) {
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return Response.json({ error: "Format data tidak benar." }, { status: 400 });
  }

  const title = String(form.get("title") ?? "").trim();
  const script = String(form.get("script") ?? "").replace(/\r\n/g, "\n").trim();
  const voice = String(form.get("voice") ?? "").trim();
  const photo = form.get("photo");

  if (!title || title.length > LIMITS.titleMax) {
    return Response.json(
      { error: `Judul wajib diisi, paling banyak ${LIMITS.titleMax} karakter.` },
      { status: 400 },
    );
  }
  if (script.length < LIMITS.scriptMin || script.length > LIMITS.scriptMax) {
    return Response.json(
      { error: `Naskah harus ${LIMITS.scriptMin}-${LIMITS.scriptMax} karakter.` },
      { status: 400 },
    );
  }
  if (!isVoiceId(voice)) {
    return Response.json({ error: "Pilihan suara tidak dikenal." }, { status: 400 });
  }
  if (!(photo instanceof File) || photo.size === 0) {
    return Response.json({ error: "Foto wajib diunggah." }, { status: 400 });
  }
  const ext = EXT[photo.type];
  if (!ext) {
    return Response.json(
      { error: "Format foto harus JPG, PNG, atau WEBP." },
      { status: 400 },
    );
  }
  if (photo.size > LIMITS.photoMaxBytes) {
    return Response.json({ error: "Ukuran foto paling besar 15 MB." }, { status: 400 });
  }

  const id = randomUUID();
  const dir = projectDir(id);
  await fs.mkdir(dir, { recursive: true });
  const photoFile = `foto.${ext}`;
  await fs.writeFile(path.join(dir, photoFile), Buffer.from(await photo.arrayBuffer()));

  const row = await prisma.project.create({
    data: { id, title, script, voice, photoFile, status: "draft" },
  });

  return Response.json({ id: row.id }, { status: 201 });
}
