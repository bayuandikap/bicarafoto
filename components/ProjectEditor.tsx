"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { ProjectView } from "@/lib/projects";
import { LIMITS, VOICES, voiceLabel } from "@/lib/voices";

type RenderState = {
  status: string;
  progress: number;
  stage: string;
  error: string | null;
  durationSec: number | null;
  renderSec: number | null;
  renderedScript: string | null;
  renderedVoice: string | null;
  updatedAt: string;
};

function toRenderState(project: ProjectView): RenderState {
  return {
    status: project.status,
    progress: project.progress,
    stage: project.stage,
    error: project.error,
    durationSec: project.durationSec,
    renderSec: project.renderSec,
    renderedScript: project.renderedScript,
    renderedVoice: project.renderedVoice,
    updatedAt: project.updatedAt,
  };
}

function formatIdNumber(value: number | null): string {
  return (value ?? 0).toFixed(1).replace(".", ",");
}

function safeFileTitle(title: string): string {
  const cleaned = title
    .trim()
    .replace(/[\u0000-\u001f\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, " ")
    .replace(/^[.\s-]+|[.\s-]+$/g, "")
    .slice(0, 80)
    .trim();
  return cleaned || "video";
}

export default function ProjectEditor({ project }: { project: ProjectView }) {
  const router = useRouter();
  const id = project.id;

  // Editable fields (never overwritten by progress polling).
  const [title, setTitle] = useState(project.title);
  const [script, setScript] = useState(project.script);
  const [voice, setVoice] = useState(project.voice);
  // Last saved values, used to detect pending edits and staleness.
  const [saved, setSaved] = useState({
    title: project.title,
    script: project.script,
    voice: project.voice,
  });
  // Status/progress fields from the server.
  const [view, setView] = useState<RenderState>(() => toRenderState(project));

  const [saving, setSaving] = useState(false);
  const [starting, setStarting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [savedNote, setSavedNote] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (savedTimer.current) clearTimeout(savedTimer.current);
    };
  }, []);

  const mergeView = useCallback((fresh: ProjectView) => {
    setView({
      status: fresh.status,
      progress: fresh.progress,
      stage: fresh.stage,
      error: fresh.error,
      durationSec: fresh.durationSec,
      renderSec: fresh.renderSec,
      renderedScript: fresh.renderedScript,
      renderedVoice: fresh.renderedVoice,
      updatedAt: fresh.updatedAt,
    });
  }, []);

  // Sync once on mount. The first response that reports "done" may still carry
  // the previous rendered* values, so this picks up the authoritative state.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/projects/${id}`, { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { project?: ProjectView };
        if (!cancelled && data.project) mergeView(data.project);
      } catch {
        // Offline or server restart: keep the server-rendered state.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id, mergeView]);

  // Poll while a render is in progress.
  useEffect(() => {
    if (view.status !== "rendering" && view.status !== "queued") return;
    let stopped = false;
    let inFlight = false;

    const fetchProject = async (): Promise<ProjectView | null> => {
      const res = await fetch(`/api/projects/${id}`, { cache: "no-store" });
      if (!res.ok) return null;
      const data = (await res.json()) as { project?: ProjectView };
      return data.project ?? null;
    };

    const tick = async () => {
      if (stopped || inFlight) return;
      inFlight = true;
      try {
        const fresh = await fetchProject();
        if (stopped || !fresh) return;
        if (fresh.status === "done") {
          // The API records renderedScript/renderedVoice right after it first
          // reports "done". Read once more before stopping so "stale" is right.
          let final = fresh;
          try {
            final = (await fetchProject()) ?? fresh;
          } catch {
            // Keep the first response.
          }
          if (!stopped) mergeView(final);
          return;
        }
        mergeView(fresh);
      } catch {
        // Network hiccup: keep polling until the render finishes.
      } finally {
        inFlight = false;
      }
    };

    void tick();
    const timer = setInterval(() => {
      void tick();
    }, 1500);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [id, view.status, mergeView]);

  const hasChanges =
    title !== saved.title || script !== saved.script || voice !== saved.voice;
  const rendering = view.status === "rendering" || view.status === "queued";
  const busy = rendering || starting;
  const locked = saving || starting || deleting;
  const stale =
    view.status === "done" &&
    (view.renderedScript !== saved.script || view.renderedVoice !== saved.voice);
  const videoUrl = `/api/projects/${id}/video?v=${encodeURIComponent(view.updatedAt)}`;
  const downloadName = `${safeFileTitle(saved.title)}.mp4`;

  function markEdited() {
    setSavedNote(false);
  }

  function validate(): string | null {
    const trimmedTitle = title.trim();
    if (!trimmedTitle) return "Judul wajib diisi.";
    if (trimmedTitle.length > LIMITS.titleMax) {
      return `Judul paling banyak ${LIMITS.titleMax} karakter.`;
    }
    const trimmedScript = script.trim();
    if (trimmedScript.length < LIMITS.scriptMin || trimmedScript.length > LIMITS.scriptMax) {
      return `Naskah harus ${LIMITS.scriptMin}-${LIMITS.scriptMax} karakter.`;
    }
    return null;
  }

  function applySaved(fresh: ProjectView) {
    setSaved({ title: fresh.title, script: fresh.script, voice: fresh.voice });
    setTitle(fresh.title);
    setScript(fresh.script);
    setVoice(fresh.voice);
    mergeView(fresh);
  }

  // PATCH the current fields. On failure sets the error message and returns false.
  async function saveEdits(): Promise<boolean> {
    const res = await fetch(`/api/projects/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: title.trim(), script, voice }),
    });
    const data = (await res.json().catch(() => null)) as
      | { project?: ProjectView; error?: string }
      | null;
    if (!res.ok || !data?.project) {
      setError(data?.error || "Gagal menyimpan perubahan. Coba lagi.");
      return false;
    }
    applySaved(data.project);
    return true;
  }

  async function handleSave() {
    if (saving || busy || deleting || !hasChanges) return;
    setError(null);
    setSavedNote(false);

    const problem = validate();
    if (problem) {
      setError(problem);
      return;
    }

    setSaving(true);
    try {
      const ok = await saveEdits();
      if (ok) {
        setSavedNote(true);
        if (savedTimer.current) clearTimeout(savedTimer.current);
        savedTimer.current = setTimeout(() => setSavedNote(false), 2500);
      }
    } catch {
      setError("Tidak dapat terhubung ke server. Coba lagi.");
    } finally {
      if (mounted.current) setSaving(false);
    }
  }

  async function handleRender() {
    if (busy || saving || deleting) return;
    setError(null);
    setSavedNote(false);
    setStarting(true);
    try {
      if (hasChanges) {
        const problem = validate();
        if (problem) {
          setError(problem);
          setStarting(false);
          return;
        }
        const ok = await saveEdits();
        if (!ok) {
          setStarting(false);
          return;
        }
      }

      const res = await fetch(`/api/projects/${id}/render`, { method: "POST" });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (res.status !== 202) {
        setError(data?.error || "Gagal memulai pembuatan video. Coba lagi.");
        setStarting(false);
        return;
      }

      setView((prev) => ({
        ...prev,
        status: "rendering",
        progress: 2,
        stage: `Menyiapkan ${voiceLabel(voice)}...`,
        error: null,
        durationSec: null,
        renderSec: null,
      }));
      setStarting(false);
    } catch {
      setError("Tidak dapat terhubung ke server. Coba lagi.");
      setStarting(false);
    }
  }

  async function handleDelete() {
    if (deleting) return;
    if (!window.confirm("Hapus proyek ini?")) return;
    setError(null);
    setDeleting(true);
    try {
      const res = await fetch(`/api/projects/${id}`, { method: "DELETE" });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setError(data?.error || "Gagal menghapus proyek. Coba lagi.");
        setDeleting(false);
        return;
      }
      router.push("/");
      router.refresh();
    } catch {
      setError("Tidak dapat terhubung ke server. Coba lagi.");
      setDeleting(false);
    }
  }

  const progressPct = Math.max(0, Math.min(100, view.progress));
  const scriptCount = script.trim().length;
  const scriptOver = scriptCount > LIMITS.scriptMax;

  return (
    <div className="editor-grid">
      <section className="card" aria-label="Detail proyek">
        <h2>Detail Proyek</h2>

        {error && (
          <p className="panel alert-error" role="alert">
            {error}
          </p>
        )}

        <div className="field">
          <span className="field-label">Foto</span>
          <figure className="photo-preview photo-preview-top">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/projects/${id}/photo`} alt={`Foto proyek ${saved.title}`} />
          </figure>
        </div>

        <div className="field">
          <label className="field-label" htmlFor="edit-title">
            Judul
          </label>
          <input
            id="edit-title"
            className="input"
            type="text"
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              markEdited();
            }}
            maxLength={LIMITS.titleMax}
            disabled={locked}
            autoComplete="off"
          />
        </div>

        <fieldset className="field fieldset">
          <legend className="field-label">Suara</legend>
          <div className="voice-grid">
            {VOICES.map((v) => (
              <label key={v.id} className={`voice-card${voice === v.id ? " selected" : ""}`}>
                <input
                  type="radio"
                  name="edit-voice"
                  value={v.id}
                  checked={voice === v.id}
                  onChange={() => {
                    setVoice(v.id);
                    markEdited();
                  }}
                  disabled={locked}
                />
                <span>
                  <span className="voice-name">{v.label}</span>
                  <span className="voice-desc">{v.desc}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="field">
          <label className="field-label" htmlFor="edit-script">
            Naskah
          </label>
          <textarea
            id="edit-script"
            className="textarea"
            value={script}
            onChange={(e) => {
              setScript(e.target.value);
              markEdited();
            }}
            rows={8}
            disabled={locked}
          />
          <p className={scriptOver ? "counter counter-over" : "counter"} aria-live="polite">
            {scriptCount}/{LIMITS.scriptMax}
          </p>
        </div>

        <div className="form-actions">
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleSave}
            disabled={!hasChanges || busy || saving || deleting}
          >
            Simpan Perubahan
          </button>
          {savedNote && (
            <span className="save-note" role="status">
              Tersimpan.
            </span>
          )}
        </div>

        <div className="danger-row">
          <button
            type="button"
            className="btn btn-danger btn-sm"
            onClick={handleDelete}
            disabled={deleting}
          >
            {deleting ? "Menghapus..." : "Hapus Proyek"}
          </button>
        </div>
      </section>

      <section className="card" aria-label="Hasil video">
        <h2>Hasil Video</h2>

        {rendering && (
          <div>
            <div
              className="progress-track"
              role="progressbar"
              aria-label="Kemajuan pembuatan video"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progressPct}
            >
              <div className="progress-bar" style={{ width: `${progressPct}%` }} />
            </div>
            <div className="progress-stage-row">
              <span className="progress-stage">{view.stage || "Sedang dibuat..."}</span>
              <span className="progress-pct">{progressPct}%</span>
            </div>
            <p className="progress-note">
              Video dibuat di latar belakang. Anda boleh menutup halaman ini.
            </p>
          </div>
        )}

        {view.status === "error" && (
          <div className="panel panel-error" role="alert">
            <p>{view.error || "Terjadi kesalahan saat membuat video."}</p>
            <div className="retry-row">
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleRender}
                disabled={busy || saving || deleting}
              >
                Coba Lagi
              </button>
            </div>
          </div>
        )}

        {view.status === "done" && (
          <>
            <video
              key={videoUrl}
              className="result-video"
              controls
              playsInline
              preload="metadata"
              src={videoUrl}
            />
            <div className="result-actions">
              <a className="btn btn-ghost" href={videoUrl} download={downloadName}>
                Unduh MP4
              </a>
            </div>
            <p className="info-line">
              Durasi video: {formatIdNumber(view.durationSec)} detik - Waktu render:{" "}
              {formatIdNumber(view.renderSec)} detik
            </p>
            {stale && (
              <p className="panel panel-note" role="status">
                Naskah atau suara sudah berubah. Klik Buat Video untuk membuat versi baru.
              </p>
            )}
          </>
        )}

        {!rendering && view.status !== "error" && view.status !== "done" && (
          <p className="result-empty">Belum ada video. Klik Buat Video untuk mulai.</p>
        )}

        <div className="render-action">
          <button
            type="button"
            className="btn btn-primary btn-lg btn-block"
            onClick={handleRender}
            disabled={busy || saving || deleting}
          >
            {busy ? "Video sedang dibuat..." : "Buat Video"}
          </button>
        </div>
      </section>
    </div>
  );
}
