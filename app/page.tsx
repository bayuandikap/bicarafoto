import Link from "next/link";
import { checkHealth } from "@/lib/health";
import { listProjectViews, type ProjectView } from "@/lib/projects";
import { voiceLabel } from "@/lib/voices";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const STATUS_TEXT: Record<string, string> = {
  draft: "Draf",
  rendering: "Sedang dibuat",
  queued: "Menunggu",
  done: "Selesai",
  error: "Gagal",
};

function statusText(status: string): string {
  return STATUS_TEXT[status] ?? status;
}

function ProjectCard({ project }: { project: ProjectView }) {
  return (
    <article className="project-card">
      <div className="project-thumb">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={`/api/projects/${project.id}/photo`}
          alt={`Foto proyek ${project.title}`}
          loading="lazy"
        />
      </div>
      <div className="project-body">
        <h2 className="project-title" title={project.title}>
          {project.title}
        </h2>
        <p className="project-meta">Suara: {voiceLabel(project.voice)}</p>
        <div className="project-foot">
          <span className={`badge badge-${project.status}`}>{statusText(project.status)}</span>
          <Link href={`/proyek/${project.id}`} className="btn btn-ghost btn-sm">
            Buka
          </Link>
        </div>
      </div>
    </article>
  );
}

export default async function HomePage() {
  const health = checkHealth();
  const projects = await listProjectViews();
  const failed = health.items.filter((item) => !item.ok);

  return (
    <div className="container">
      <div className="page-head">
        <h1>Video Bicara dari Foto</h1>
        <p className="lead">
          Ubah satu foto dan satu naskah menjadi video bicara. Pilih suara, tulis naskah, lalu
          biarkan komputer Anda mengerjakannya.
        </p>
      </div>

      {!health.ok && (
        <section className="panel panel-warn" role="alert">
          <h2>Alat belum lengkap</h2>
          <p>
            Beberapa alat yang dibutuhkan belum terpasang. Jalankan <code>npm run setup</code> di
            folder aplikasi, lalu muat ulang halaman ini.
          </p>
          <ul>
            {failed.map((item) => (
              <li key={item.key}>
                <strong>{item.label}</strong> - <span>{item.hint}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="grid-projects">
        {projects.length === 0 && (
          <div className="card empty-state">
            <p>Belum ada proyek.</p>
            <Link href="/baru" className="btn btn-primary">
              Buat proyek baru
            </Link>
          </div>
        )}

        {projects.map((project) => (
          <ProjectCard key={project.id} project={project} />
        ))}

        <Link href="/baru" className="new-card">
          <span className="new-card-plus" aria-hidden="true">
            +
          </span>
          Buat proyek baru
        </Link>
      </div>
    </div>
  );
}
