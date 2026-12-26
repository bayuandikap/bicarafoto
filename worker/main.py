"""BicaraFoto render worker: one photo + script + voice -> talking-head MP4.

Usage: python worker/main.py --job <job.json>

Uses the CUDA GPU when onnxruntime-gpu is installed and a GPU is present,
otherwise runs on CPU. Reports progress to <outDir>/progress.json using
atomic replaces.
"""
import argparse
import json
import os
import subprocess
import sys
import time
import traceback

import cv2
import numpy as np
import onnxruntime as ort

import face
import mel
import tts

FPS = 25
WAV2LIP_SIZE = 256
MEL_STEP = 16
HEARTBEAT_SECONDS = 1.5
FRAME_PROGRESS_START = 18
FRAME_PROGRESS_MAX = 88

EDGE_ERROR = (
    "Gagal membuat suara dengan Edge TTS. Pastikan komputer terhubung ke internet, "
    "atau pilih Suara offline (Piper)."
)
PIPER_ERROR = "Gagal membuat suara dengan Piper (suara offline)."


def write_progress(out_dir, status="rendering", progress=0, stage="", error=None,
                   duration_sec=None, render_sec=None, output=None):
    """Atomically replace <outDir>/progress.json with the current state."""
    data = {
        "status": status,
        "progress": progress,
        "stage": stage,
        "error": error,
        "durationSec": duration_sec,
        "renderSec": render_sec,
        "output": output,
        "updatedAt": time.time(),
    }
    path = os.path.join(out_dir, "progress.json")
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False)
    os.replace(tmp, path)


def report(out_dir, progress, stage):
    write_progress(out_dir, status="rendering", progress=progress, stage=stage)


def load_model(model_path):
    """Open the Wav2Lip ONNX session (CUDA when available, else CPU) and resolve its input names."""
    options = ort.SessionOptions()
    options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    providers = ["CPUExecutionProvider"]
    if "CUDAExecutionProvider" in ort.get_available_providers():
        # Load CUDA/cuDNN libraries installed next to onnxruntime-gpu, when the build supports it.
        preload = getattr(ort, "preload_dlls", None)
        if preload is not None:
            try:
                preload()
            except Exception:
                pass
        providers = ["CUDAExecutionProvider", "CPUExecutionProvider"]
    try:
        session = ort.InferenceSession(
            model_path, sess_options=options, providers=providers
        )
    except Exception:
        if providers[0] == "CPUExecutionProvider":
            raise
        print("CUDA tidak tersedia untuk onnxruntime; memakai CPU.", file=sys.stderr)
        session = ort.InferenceSession(
            model_path, sess_options=options, providers=["CPUExecutionProvider"]
        )
    print("onnxruntime providers:", session.get_providers(), file=sys.stderr)
    names = [item.name for item in session.get_inputs()]
    mel_name = "mel_spectrogram" if "mel_spectrogram" in names else names[0]
    video_name = "video_frames" if "video_frames" in names else names[1]
    return session, mel_name, video_name


def render_frames(job, out_dir, base_frame, box, session, mel_name, video_name, chunks):
    """Run Wav2Lip for every mel chunk and pipe raw BGR frames into ffmpeg."""
    x1, y1, x2, y2 = box
    height, width = base_frame.shape[:2]

    face_crop = base_frame[y1:y2, x1:x2]
    face_img = cv2.resize(face_crop, (WAV2LIP_SIZE, WAV2LIP_SIZE), interpolation=cv2.INTER_LINEAR)
    img_batch = face_img.astype(np.float32)[None, ...]  # (1, 256, 256, 3)
    img_masked = img_batch.copy()
    img_masked[:, WAV2LIP_SIZE // 2 :, :, :] = 0.0  # hide the lower half (mouth) from the identity branch
    video_inp = np.concatenate([img_masked, img_batch], axis=3) / 255.0
    video_inp = video_inp.transpose(0, 3, 1, 2).astype(np.float32)  # (1, 6, 256, 256)

    video_only = os.path.join(out_dir, "video_only.mp4")
    cmd = [
        job["ffmpeg"], "-y", "-loglevel", "error",
        "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", f"{width}x{height}", "-r", str(FPS),
        "-i", "pipe:0", "-an",
        "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
        "-movflags", "+faststart", video_only,
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)

    total = len(chunks)
    last_report = 0.0
    pipe_broken = False
    try:
        for i, chunk in enumerate(chunks):
            mel_in = chunk.reshape(1, chunk.shape[0], MEL_STEP, 1).transpose(0, 3, 1, 2).astype(np.float32)
            pred = session.run(None, {mel_name: mel_in, video_name: video_inp})[0][0]  # (3, 256, 256)
            pred = (pred.transpose(1, 2, 0) * 255).clip(0, 255).astype(np.uint8)
            patch = cv2.resize(pred, (x2 - x1, y2 - y1), interpolation=cv2.INTER_LINEAR)
            frame_out = base_frame.copy()
            frame_out[y1:y2, x1:x2] = patch
            proc.stdin.write(frame_out.tobytes())

            now = time.time()
            if now - last_report >= HEARTBEAT_SECONDS or i == total - 1:
                progress = FRAME_PROGRESS_START + int(70 * (i + 1) / total)
                progress = min(FRAME_PROGRESS_MAX, progress)
                report(out_dir, progress, f"Membuat gerakan bibir... ({i + 1}/{total})")
                last_report = now
    except BrokenPipeError:
        pipe_broken = True  # ffmpeg exited early; its stderr explains why
    except Exception:
        proc.kill()
        proc.wait()
        raise
    try:
        proc.stdin.close()
    except OSError:
        pass
    stderr = proc.stderr.read().decode("utf-8", "replace").strip()
    code = proc.wait()
    if code != 0 or pipe_broken:
        raise RuntimeError(f"ffmpeg gagal membuat video (kode {code}): {stderr}")


def mux(job, out_dir, speech_file):
    """Combine the silent video with the original speech file into hasil.mp4."""
    video_only = os.path.join(out_dir, "video_only.mp4")
    out_path = os.path.join(out_dir, "hasil.mp4")
    cmd = [
        job["ffmpeg"], "-y", "-loglevel", "error",
        "-i", video_only, "-i", speech_file,
        "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest",
        "-movflags", "+faststart", out_path,
    ]
    proc = subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    if proc.returncode != 0:
        detail = proc.stderr.decode("utf-8", "replace").strip()
        raise RuntimeError(f"ffmpeg gagal menggabungkan video dan suara (kode {proc.returncode}): {detail}")
    return out_path


def render(job, out_dir, t0):
    report(out_dir, 3, "Menyiapkan suara...")
    speech_file, wav16_path = tts.synthesize(job, out_dir)

    report(out_dir, 12, "Mendeteksi wajah...")
    base_frame, box = face.detect_face(job["photo"], job["yunet"])

    report(out_dir, 15, "Membuat gerakan bibir...")
    chunks = mel.load_mel_chunks(wav16_path)
    session, mel_name, video_name = load_model(job["model"])
    render_frames(job, out_dir, base_frame, box, session, mel_name, video_name, chunks)

    report(out_dir, 92, "Menggabungkan video dan suara...")
    mux(job, out_dir, speech_file)

    duration = round(len(chunks) / FPS, 2)
    render_sec = round(time.time() - t0, 1)
    write_progress(
        out_dir, status="done", progress=100, stage="Selesai", error=None,
        duration_sec=duration, render_sec=render_sec, output="hasil.mp4",
    )


def friendly_error(exc):
    """Map an exception to a short Indonesian message for the UI."""
    if isinstance(exc, face.FaceNotFoundError):
        return str(exc)
    if isinstance(exc, tts.TtsError):
        return EDGE_ERROR if exc.kind == "edge" else PIPER_ERROR
    detail = " ".join(str(exc).split())[:240]
    return f"Gagal membuat video: {detail}" if detail else "Gagal membuat video."


def main():
    parser = argparse.ArgumentParser(description="BicaraFoto render worker")
    parser.add_argument("--job", required=True, help="Path to job.json")
    args = parser.parse_args()

    with open(args.job, "r", encoding="utf-8") as fh:
        job = json.load(fh)
    out_dir = job["outDir"]
    os.makedirs(out_dir, exist_ok=True)

    t0 = time.time()
    try:
        render(job, out_dir, t0)
    except Exception as exc:
        traceback.print_exc()
        message = friendly_error(exc)
        try:
            write_progress(out_dir, status="error", progress=0, stage="Gagal", error=message)
        except Exception:
            traceback.print_exc()
        print(message, file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
