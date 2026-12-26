import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { prisma } from "@/lib/db";
import { projectDir } from "@/lib/paths";
import { readProgress } from "@/lib/projects";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

// Serves the rendered MP4. Supports Range requests so the browser can seek.
export async function GET(req: Request, { params }: Ctx) {
  const { id } = await params;
  const project = await prisma.project.findUnique({ where: { id } });
  if (!project) return new Response("Not found", { status: 404 });

  const prog = await readProgress(id);
  if ((prog?.status ?? project.status) !== "done") {
    return new Response("Video belum selesai dibuat.", { status: 404 });
  }

  const file = path.join(projectDir(id), "hasil.mp4");
  let stat: fs.Stats;
  try {
    stat = await fsp.stat(file);
  } catch {
    return new Response("File video tidak ada.", { status: 404 });
  }

  const size = stat.size;
  const headers = new Headers({
    "Content-Type": "video/mp4",
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
  });

  const range = req.headers.get("range");
  const match = range ? /^bytes=(\d*)-(\d*)$/.exec(range.trim()) : null;

  if (match && (match[1] !== "" || match[2] !== "")) {
    let start: number;
    let end: number;
    if (match[1] === "") {
      // suffix range: last N bytes
      const suffix = Number(match[2]);
      start = Math.max(0, size - suffix);
      end = size - 1;
    } else {
      start = Number(match[1]);
      end = match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1);
    }
    if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= size) {
      return new Response("Range not satisfiable", {
        status: 416,
        headers: { "Content-Range": `bytes */${size}` },
      });
    }
    headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
    headers.set("Content-Length", String(end - start + 1));
    const stream = Readable.toWeb(fs.createReadStream(file, { start, end })) as ReadableStream;
    return new Response(stream, { status: 206, headers });
  }

  headers.set("Content-Length", String(size));
  const stream = Readable.toWeb(fs.createReadStream(file)) as ReadableStream;
  return new Response(stream, { status: 200, headers });
}
