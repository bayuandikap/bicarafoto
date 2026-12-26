"use client";

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { LIMITS, VOICES, type VoiceId } from "@/lib/voices";

const SAMPLE_SCRIPT =
  "Halo, nama saya Sari. Senang sekali bisa berkenalan dengan Anda. Video ini saya buat dari satu foto dan satu naskah di BicaraFoto. Terima kasih sudah menonton.";

export default function NewProjectForm() {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState("");
  const [script, setScript] = useState("");
  const [voice, setVoice] = useState<VoiceId>("edge:gadis");
  const [photo, setPhoto] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [loadingSample, setLoadingSample] = useState(false);

  // Keep an object URL for the preview and release it when the photo changes.
  useEffect(() => {
    if (!photo) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(photo);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    setError(null);
    setPhoto(e.target.files?.[0] ?? null);
  }

  async function handleSample() {
    if (loadingSample || sending) return;
    setError(null);
    setLoadingSample(true);
    try {
      const res = await fetch("/samples/contoh.jpg");
      if (!res.ok) throw new Error("Gagal memuat foto contoh.");
      const blob = await res.blob();
      const file = new File([blob], "contoh.jpg", { type: blob.type || "image/jpeg" });
      if (fileInputRef.current) fileInputRef.current.value = "";
      setPhoto(file);
      setTitle("Contoh: Perkenalan Diri");
      setScript(SAMPLE_SCRIPT);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat foto contoh.");
    } finally {
      setLoadingSample(false);
    }
  }

  function validate(): string | null {
    const trimmedTitle = title.trim();
    if (!trimmedTitle) return "Judul wajib diisi.";
    if (trimmedTitle.length > LIMITS.titleMax) {
      return `Judul paling banyak ${LIMITS.titleMax} karakter.`;
    }
    if (!photo) return "Pilih foto terlebih dahulu.";
    if (!LIMITS.photoTypes.includes(photo.type)) {
      return "Format foto harus JPG, PNG, atau WEBP.";
    }
    if (photo.size > LIMITS.photoMaxBytes) {
      return "Ukuran foto paling besar 15 MB.";
    }
    const trimmedScript = script.trim();
    if (trimmedScript.length < LIMITS.scriptMin || trimmedScript.length > LIMITS.scriptMax) {
      return `Naskah harus ${LIMITS.scriptMin}-${LIMITS.scriptMax} karakter.`;
    }
    return null;
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (sending) return;
    setError(null);

    const problem = validate();
    if (problem) {
      setError(problem);
      return;
    }

    const form = new FormData();
    form.append("title", title.trim());
    form.append("script", script);
    form.append("voice", voice);
    form.append("photo", photo as File);

    setSending(true);
    try {
      const res = await fetch("/api/projects", { method: "POST", body: form });
      const data = (await res.json().catch(() => null)) as { id?: string; error?: string } | null;
      if (!res.ok || !data?.id) {
        setError(data?.error || "Gagal membuat proyek. Coba lagi.");
        setSending(false);
        return;
      }
      router.push(`/proyek/${data.id}`);
    } catch {
      setError("Tidak dapat terhubung ke server. Coba lagi.");
      setSending(false);
    }
  }

  const scriptCount = script.trim().length;
  const scriptOver = scriptCount > LIMITS.scriptMax;

  return (
    <form className="card" onSubmit={handleSubmit} noValidate>
      {error && (
        <p className="panel alert-error" role="alert">
          {error}
        </p>
      )}

      <div className="field">
        <label className="field-label" htmlFor="project-title">
          Judul
        </label>
        <input
          id="project-title"
          className="input"
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Contoh: Perkenalan Diri"
          maxLength={LIMITS.titleMax}
          disabled={sending}
          autoComplete="off"
        />
      </div>

      <div className="field">
        <label className="field-label" htmlFor="project-photo">
          Foto
        </label>
        <input
          ref={fileInputRef}
          id="project-photo"
          className="input-file"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={handleFileChange}
          disabled={sending}
          aria-describedby="photo-hint"
        />
        <div className="photo-actions">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={handleSample}
            disabled={loadingSample || sending}
          >
            {loadingSample ? "Memuat contoh..." : "Pakai contoh"}
          </button>
          {photo && <span className="photo-name">{photo.name}</span>}
        </div>
        <p className="field-hint" id="photo-hint">
          Gunakan foto wajah yang jelas, menghadap kamera, dan tidak tertutup. Format JPG, PNG,
          atau WEBP, maksimal 15 MB.
        </p>
        {previewUrl && (
          <figure className="photo-preview">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={previewUrl} alt="Pratinjau foto" />
          </figure>
        )}
      </div>

      <fieldset className="field fieldset">
        <legend className="field-label">Suara</legend>
        <div className="voice-grid">
          {VOICES.map((v) => (
            <label key={v.id} className={`voice-card${voice === v.id ? " selected" : ""}`}>
              <input
                type="radio"
                name="voice"
                value={v.id}
                checked={voice === v.id}
                onChange={() => setVoice(v.id)}
                disabled={sending}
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
        <label className="field-label" htmlFor="project-script">
          Naskah
        </label>
        <textarea
          id="project-script"
          className="textarea"
          value={script}
          onChange={(e) => setScript(e.target.value)}
          placeholder="Tulis kalimat yang akan diucapkan..."
          rows={7}
          disabled={sending}
        />
        <p className={scriptOver ? "counter counter-over" : "counter"} aria-live="polite">
          {scriptCount}/{LIMITS.scriptMax}
        </p>
      </div>

      <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={sending}>
        {sending ? "Membuat proyek..." : "Buat Proyek"}
      </button>
    </form>
  );
}
