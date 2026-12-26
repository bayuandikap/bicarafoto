"""Speech synthesis for BicaraFoto: Edge TTS (online) or Piper (offline)."""
import asyncio
import os
import subprocess
import sys

import edge_tts

EDGE_VOICES = {
    "edge:gadis": "id-ID-GadisNeural",
    "edge:ardi": "id-ID-ArdiNeural",
}
PIPER_TIMEOUT = 600


class TtsError(Exception):
    """Speech synthesis failed. kind is 'edge' or 'piper'."""

    def __init__(self, kind, message=""):
        super().__init__(message)
        self.kind = kind


def _edge_tts(script, voice_id, mp3_path):
    try:
        asyncio.run(edge_tts.Communicate(script, voice_id).save(mp3_path))
    except Exception as exc:  # network errors, service errors, timeouts
        raise TtsError("edge", str(exc)) from exc
    if not os.path.isfile(mp3_path) or os.path.getsize(mp3_path) == 0:
        raise TtsError("edge", "Edge TTS returned no audio.")


def _piper(script, piper_model, wav_path):
    # piper-tts (pip package) runs as a module in the same venv as the worker.
    cmd = [sys.executable, "-m", "piper", "-m", piper_model, "-f", wav_path]
    try:
        proc = subprocess.run(
            cmd,
            input=script.encode("utf-8"),
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            timeout=PIPER_TIMEOUT,
        )
    except (OSError, subprocess.SubprocessError) as exc:
        raise TtsError("piper", str(exc)) from exc
    if proc.returncode != 0:
        detail = proc.stderr.decode("utf-8", "replace").strip()
        raise TtsError("piper", f"Piper exited with code {proc.returncode}: {detail}")
    if not os.path.isfile(wav_path) or os.path.getsize(wav_path) <= 44:
        raise TtsError("piper", "Piper returned no audio.")


def _to_16k_wav(ffmpeg, speech_file, wav16_path):
    cmd = [ffmpeg, "-y", "-i", speech_file, "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", wav16_path]
    proc = subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    if proc.returncode != 0:
        detail = proc.stderr.decode("utf-8", "replace").strip()
        raise RuntimeError(f"ffmpeg gagal mengubah suara (kode {proc.returncode}): {detail}")
    if not os.path.isfile(wav16_path) or os.path.getsize(wav16_path) <= 44:
        raise RuntimeError("ffmpeg tidak menghasilkan file suara.")


def synthesize(job, out_dir):
    """Create speech for the job.

    Returns (speech_file, wav16_path): the original mp3/wav for muxing and the
    16 kHz mono WAV used for the mel spectrogram.
    """
    voice = job["voice"]
    if voice in EDGE_VOICES:
        speech_file = os.path.join(out_dir, "suara.mp3")
        _edge_tts(job["script"], EDGE_VOICES[voice], speech_file)
    elif voice == "piper":
        if not job.get("piperModel"):
            raise TtsError("piper", "Piper model is not configured.")
        speech_file = os.path.join(out_dir, "suara.wav")
        _piper(job["script"], job["piperModel"], speech_file)
    else:
        raise ValueError(f"Pilihan suara tidak dikenal: {voice}")

    wav16_path = os.path.join(out_dir, "suara16k.wav")
    _to_16k_wav(job["ffmpeg"], speech_file, wav16_path)
    return speech_file, wav16_path
