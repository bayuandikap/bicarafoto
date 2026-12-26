# BicaraFoto

BicaraFoto turns one photo, a typed script and a voice into a talking-head video. Everything runs locally and free: a Python worker detects the face with YuNet, synthesises Indonesian speech (Edge TTS online or Piper offline), drives a Wav2Lip 256 ONNX model at 25 fps in the browser-less background and muxes the result into an H.264/AAC MP4 with ffmpeg. It runs on CPU, and uses a CUDA GPU automatically when one is available (for example on Google Colab). The Next.js UI stores projects in SQLite and shows live render progress.

## Requirements

- Node.js 20 or newer (npm included)
- Python 3.10-3.12 (with `venv`; on Debian/Ubuntu: `sudo apt install python3 python3-venv`)
- About 1.5 GB of free disk space for models and the Python environment
- CPU is enough, no GPU needed. Windows 11 with 8 GB RAM works. A CUDA GPU (for example a free Colab T4) makes rendering faster; see [Run on Google Colab (GPU)](#run-on-google-colab-gpu).
- Internet access for `npm run setup` (downloads models) and for the Edge voices (Gadis, Ardi). The Piper voice works offline.

## Quick start

```bash
npm install
npm run setup      # downloads models, creates .venv, installs Python packages (incl. Piper), prepares SQLite
npm run build
npm start
```

Open <http://localhost:8080>.

`npm run setup` is safe to run again: files that already exist are skipped. To use a different port, run `npx next start -H 0.0.0.0 -p 3000` instead of `npm start`.

## How to use

1. Open the app and click **Proyek Baru** (or **Buat proyek baru**).
2. Enter a **Judul** (1-80 characters) and pick a photo: a clear, front-facing, uncovered face in JPG, PNG or WEBP up to 15 MB. **Pakai contoh** fills the form with the bundled sample photo and a sample script.
3. Choose a **Suara**, write a **Naskah** (10-3000 characters) and click **Buat Proyek**.
4. On the project page click **Buat Video**. Unsaved edits are saved automatically first.
5. Watch the progress bar. Rendering continues in the background, so you may close the page and come back later.
6. When the status is **Selesai**, play the video or click **Unduh MP4**. Changing the script or voice afterwards shows a note that you can render a new version.

**Simpan Perubahan** saves edits without rendering. **Hapus Proyek** deletes the project and its files.

## Voices

| Voice | Engine | Needs internet | Notes |
| --- | --- | --- | --- |
| Gadis (`edge:gadis`) | Edge TTS `id-ID-GadisNeural` | Yes | Female, natural sounding |
| Ardi (`edge:ardi`) | Edge TTS `id-ID-ArdiNeural` | Yes | Male, natural sounding |
| Suara offline (`piper`) | Piper `id_ID-news_tts-medium` | No | Runs fully offline on CPU |

## Tests

The end-to-end test expects the app to be running (`npm start`).

```bash
npm run test:e2e              # renders with Piper, checks codecs, duration and mouth motion
npm run test:edge             # same with the Edge voice Gadis (needs internet)
node scripts/e2e.mjs --help   # options: --base, --voice, --photo, --script, --timeout, --keep, --out
```

`test:e2e` creates a temporary project, polls it until done, downloads the MP4 to `data/e2e/`, inspects it with `ffprobe` (h264, aac, 25 fps, even dimensions, duration), compares a frame pair to make sure pixels change near the mouth while the background stays still, prints a PASS/FAIL summary and deletes the test project unless `--keep` is given.

## How it works

```text
script + voice
      |
      v
TTS: edge-tts (online) or Piper (offline)  ->  suara.mp3 / suara.wav
      |
      v
ffmpeg -> 16 kHz mono WAV -> mel spectrogram (80 mels, numpy only) -> 16-column mel chunks
      |
      v
photo -> resize to <= 720p/1280 (even dims) -> YuNet face detect -> largest face crop
      |
      v
Wav2Lip 256 ONNX (onnxruntime; CUDA when available, else CPU) for each mel chunk -> 25 fps frames -> ffmpeg libx264
      |
      v
ffmpeg mux with original speech (AAC 192k, +faststart) -> hasil.mp4
```

The Next.js render route prepares `job.json` and starts `worker/main.py` in the background. The worker writes `progress.json` (status, progress, stage, errors) via atomic replace at least every two seconds; the UI polls the project API every 1.5 s while rendering. Failed renders write a short Indonesian message that the UI shows with a **Coba Lagi** button.

## Models and licences

| Component | Source | Licence / terms |
| --- | --- | --- |
| Wav2Lip 256 ONNX | `instant-high/wav2lip-onnx-256` release v1.0.0 | Wav2Lip is for non-commercial use only |
| YuNet face detector | OpenCV Zoo `face_detection_yunet_2023mar.onnx` | MIT |
| Piper voice `id_ID-news_tts-medium` | `rhasspy/piper-voices` | MIT (voice model) |
| Piper runtime | `piper-tts` Python package (piper1-gpl) | GPL-3.0 |
| Edge TTS | `edge-tts` Python package | Unofficial client for Microsoft's online service; needs internet |

Because the Wav2Lip model is non-commercial, use BicaraFoto for personal, research or other non-commercial projects unless you have the rights for commercial use.

## Performance

Measured with `scripts/e2e.mjs` on a 2 vCPU Linux container, photo `public/samples/contoh.jpg` (534x720 output, 25 fps, CPU only):

| Clip | Machine | Render time |
| --- | --- | --- |
| 6.7 s clip, Piper offline (`npm run test:e2e`) | 2 vCPU | 73 s |
| 10.8 s clip, Edge TTS Gadis (`npm run test:edge`) | 2 vCPU | 116 s |

Rendering is CPU bound; a longer script means more frames and roughly linear render time. The first frame is slower because the ONNX model is loaded into memory.

On a machine with a CUDA GPU, `worker/main.py` uses the `CUDAExecutionProvider` of onnxruntime when the installed runtime supports it, and falls back to CPU otherwise. No GPU render time is measured in this table yet.

## Run on Google Colab (GPU)

The notebook [`colab/BicaraFoto_GPU.ipynb`](colab/BicaraFoto_GPU.ipynb) runs BicaraFoto on a free Colab GPU and gives you a public link.

1. Open the notebook in [Google Colab](https://colab.research.google.com/) (File > Upload notebook, or open it from GitHub).
2. Choose **Runtime > Change runtime type > T4 GPU**, then **Save**.
3. Choose **Runtime > Run all** and wait a few minutes. The notebook installs Node.js 22, clones this repository, runs `npm install`, `npm run setup` and `npm run build`, replaces the CPU `onnxruntime` in `.venv` with `onnxruntime-gpu` (with CUDA and cuDNN wheels), checks that the Wav2Lip session uses CUDA, starts the app on port 8080 and opens a Cloudflare quick tunnel.
4. The last cell prints the public URL (for example `https://....trycloudflare.com`). Open it and make a video.

Notes:
- The link is public and has no login. Anyone with the link can use the app.
- The link works only while the Colab session is running. When the session stops, the link dies; run the notebook again to get a new link.
- If cell 4 prints `CUDA tidak aktif`, the render still works on CPU. Check the GPU runtime and the `onnxruntime-gpu` install output.
- The Wav2Lip model is for non-commercial use only, also on Colab.

## Project layout

```text
app/                    Next.js App Router pages and API routes
  page.tsx              project list + health warning
  baru/                 new project form
  proyek/[id]/          project editor + video result
  api/health, projects  JSON API (projects, photo, video, render)
components/             client components (NewProjectForm, ProjectEditor)
lib/                    shared server helpers (db, paths, projects, health, voices)
prisma/schema.prisma    SQLite schema
worker/                 Python worker
  main.py               pipeline, progress.json, ffmpeg piping
  tts.py                Edge TTS / Piper synthesis
  face.py               YuNet face detection
  mel.py                Wav2Lip mel spectrogram (numpy only)
scripts/setup.mjs       download models, venv + pip, prisma generate / db push
scripts/e2e.mjs         end-to-end test
colab/                  Google Colab notebook (GPU + public link)
models/                 downloaded models incl. Piper voice (not in git)
data/                   SQLite database and per-project files (not in git)
```

`models/` and `data/` are ignored by git; `npm run setup` recreates the models and database, while `data/projects/` holds uploaded photos and rendered videos.

## Troubleshooting

- **"Wajah tidak terdeteksi di foto"** - use a clear, front-facing photo where the face is not covered by sunglasses, a mask or hair, and is large enough in the frame.
- **Edge TTS fails / no internet** - Gadis and Ardi need internet to reach Microsoft's TTS service. Choose **Suara offline (Piper)** to render without a connection.
- **Tools missing or setup was interrupted** - run `npm run setup` again; completed downloads are skipped. Delete a broken model file or `.venv` and rerun if a download or install failed halfway.
- **Render failed for another reason** - open the project folder `data/projects/<project-id>/worker.log` (full Python traceback); the UI shows the short user-facing error. `progress.json` and `job.json` live in the same folder.
- **FFmpeg missing after `npm install`** - the `ffmpeg-static` package downloads its binary in an install script. If your npm version blocks install scripts, approve it (for example `npm install-scripts approve ffmpeg-static`) and reinstall.
