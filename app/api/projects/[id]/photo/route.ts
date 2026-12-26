import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { prisma } from "@/lib/db";
import { projectDir } from "@/lib/paths";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

const TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

// Serves the uploaded source photo.
export async function GET(_req: Request, { params }: Ctx) {
  const { id } = await params;
  const project = await prisma.project.findUnique({ where: { id } });
  if (!project) return new Response("Not found", { status: 404 });

  const file = path.join(projectDir(id), project.photoFile);
  let stat: fs.Stats;
  try {
    stat = await fsp.stat(file);
  } catch {
    return new Response("Not found", { status: 404 });
  }
  const ext = project.photoFile.split(".").pop() ?? "";
  const stream = Readable.toWeb(fs.createReadStream(file)) as ReadableStream;
  return new Response(stream, {
    headers: {
      "Content-Type": TYPES[ext] ?? "application/octet-stream",
      "Content-Length": String(stat.size),
      "Cache-Control": "private, max-age=60",
    },
  });
}
