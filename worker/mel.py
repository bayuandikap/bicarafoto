"""Wav2Lip-compatible log-mel spectrogram in pure numpy.

Follows the classic Wav2Lip audio pipeline: 16 kHz mono, pre-emphasis 0.97,
STFT (n_fft=800, hop=200, periodic Hann window, reflect padding), an 80-bin
Slaney mel filter bank and symmetric dB normalisation to [-4, 4].
"""
import wave

import numpy as np

SAMPLE_RATE = 16000
N_FFT = 800
HOP = 200
WIN = 800
N_MELS = 80
FMIN = 55.0
FMAX = 7600.0
MEL_STEP = 16
PREEMPHASIS = 0.97
MEL_STEP_SECONDS = 80.0 / 25.0  # mel columns advance 3.2 per frame at 25 fps

# Slaney mel scale: linear below 1 kHz, logarithmic above.
_F_SP = 200.0 / 3.0
_MIN_LOG_HZ = 1000.0
_MIN_LOG_MEL = _MIN_LOG_HZ / _F_SP  # 15
_LOGSTEP = float(np.log(6.4) / 27.0)


def hz_to_mel(freq):
    freq = np.asarray(freq, dtype=np.float64)
    linear = freq / _F_SP
    log_part = _MIN_LOG_MEL + np.log(np.maximum(freq, 1e-10) / _MIN_LOG_HZ) / _LOGSTEP
    return np.where(freq >= _MIN_LOG_HZ, log_part, linear)


def mel_to_hz(mel):
    mel = np.asarray(mel, dtype=np.float64)
    linear = _F_SP * mel
    log_part = _MIN_LOG_HZ * np.exp(_LOGSTEP * (mel - _MIN_LOG_MEL))
    return np.where(mel >= _MIN_LOG_MEL, log_part, linear)


def mel_filter_bank():
    """Slaney-normalised triangular filters over the rfft bins of an 800-sample FFT."""
    mel_edges = mel_to_hz(np.linspace(hz_to_mel(FMIN), hz_to_mel(FMAX), N_MELS + 2))
    fft_freqs = np.fft.rfftfreq(N_FFT, 1.0 / SAMPLE_RATE)
    fdiff = np.diff(mel_edges)
    ramps = np.subtract.outer(mel_edges, fft_freqs)
    bank = np.zeros((N_MELS, fft_freqs.size), dtype=np.float64)
    for i in range(N_MELS):
        lower = -ramps[i] / fdiff[i]
        upper = ramps[i + 2] / fdiff[i + 1]
        bank[i] = np.maximum(0.0, np.minimum(lower, upper))
    enorm = 2.0 / (mel_edges[2 : N_MELS + 2] - mel_edges[:N_MELS])
    return bank * enorm[:, None]


_MEL_BASIS = mel_filter_bank().astype(np.float32)
_WINDOW = (0.5 - 0.5 * np.cos(2.0 * np.pi * np.arange(WIN) / WIN)).astype(np.float32)


def load_wav(path):
    """Read a 16 kHz mono 16-bit WAV file as float32 in [-1, 1)."""
    with wave.open(path, "rb") as w:
        if w.getnchannels() != 1 or w.getsampwidth() != 2:
            raise ValueError("File suara harus WAV mono 16-bit.")
        if w.getframerate() != SAMPLE_RATE:
            raise ValueError("Sample rate file suara harus 16000 Hz.")
        raw = w.readframes(w.getnframes())
    if not raw:
        raise ValueError("File suara kosong.")
    return np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0


def preemphasis(x, coef=PREEMPHASIS):
    out = np.empty_like(x)
    out[0] = x[0]
    out[1:] = x[1:] - coef * x[:-1]
    return out


def stft_magnitude(y):
    """Magnitude STFT with center=True (reflect pad of WIN//2), shape (401, T)."""
    pad = WIN // 2
    mode = "reflect" if len(y) > 1 else "edge"
    padded = np.pad(y, (pad, pad), mode=mode)
    n_frames = 1 + len(y) // HOP
    idx = np.arange(WIN)[None, :] + HOP * np.arange(n_frames)[:, None]
    frames = padded[idx] * _WINDOW
    return np.abs(np.fft.rfft(frames, n=N_FFT, axis=1)).T.astype(np.float32)


def wav_to_mel(x):
    """Float32 waveform -> normalised log-mel spectrogram of shape (80, T)."""
    spectrum = stft_magnitude(preemphasis(np.asarray(x, dtype=np.float32)))
    mel_spec = _MEL_BASIS @ spectrum
    db = 20.0 * np.log10(np.maximum(1e-5, mel_spec)) - 20.0
    mel = np.clip(8.0 * ((db + 100.0) / 100.0) - 4.0, -4.0, 4.0).astype(np.float32)
    if np.isnan(mel).any():
        raise ValueError("Mel mengandung NaN.")
    return mel


def mel_chunks(mel):
    """Split a mel spectrogram into overlapping 16-column chunks (one per video frame)."""
    if np.isnan(mel).any():
        raise ValueError("Mel mengandung NaN.")
    total = mel.shape[1]
    if total < MEL_STEP:
        pad = np.full((mel.shape[0], MEL_STEP - total), float(mel.min()), dtype=np.float32)
        return [np.concatenate([pad, mel], axis=1)]
    chunks = []
    i = 0
    while True:
        start = int(i * MEL_STEP_SECONDS)
        if start + MEL_STEP > total:
            chunks.append(mel[:, total - MEL_STEP : total])
            break
        chunks.append(mel[:, start : start + MEL_STEP])
        i += 1
    return chunks


def load_mel_chunks(wav_path):
    """Load a 16 kHz mono WAV file and return its 16-column mel chunks."""
    return mel_chunks(wav_to_mel(load_wav(wav_path)))
