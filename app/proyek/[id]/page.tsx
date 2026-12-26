import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import ProjectEditor from "@/components/ProjectEditor";
import { getProjectView } from "@/lib/projects";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const metadata: Metadata = {
  title: "Proyek - BicaraFoto",
};

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const project = await getProjectView(id);
  if (!project) notFound();

  return (
    <div className="container">
      <Link href="/" className="back-link">
        &larr; Semua Proyek
      </Link>
      <div className="page-head">
        <h1>Edit Proyek</h1>
        <p className="lead">
          Ubah judul, suara, atau naskah, lalu klik Buat Video untuk membuat video dari foto ini.
        </p>
      </div>
      <ProjectEditor project={project} />
    </div>
  );
}
