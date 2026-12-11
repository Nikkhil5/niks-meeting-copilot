"""Real-time acoustic speaker diarization using FFT pitch (F0), spectral centroid, and ZCR."""

from collections import deque
from dataclasses import dataclass
import logging
import os
from typing import Callable, Deque, Optional, Tuple

import numpy as np

logger = logging.getLogger(__name__)


def _fast_median(values: np.ndarray) -> float:
    """O(n) quickselect median via np.partition."""
    n = values.size
    mid = n // 2
    if n % 2 == 1:
        return float(np.partition(values, mid)[mid])
    part = np.partition(values, (mid - 1, mid))
    return float(0.5 * (part[mid - 1] + part[mid]))


@dataclass
class SpeakerProfile:
    speaker_label: str
    pitch_hz: float
    centroid_hz: float
    zcr: float
    sample_count: int = 1


class AcousticDiarizer:
    """Locks Speaker 1 to the first speaker and separates new voices by pitch & timbre."""

    SAMPLE_RATE = 16000
    ANALYSIS_WINDOW_BYTES = 1280  # 40ms @ 16kHz mono PCM16 (640 samples)
    MIN_F0_HZ = 75.0
    MAX_F0_HZ = 350.0
    MIN_RMS = 0.010
    MAX_SPEAKERS = 6
    MATCH_THRESHOLD = 1.15
    STRONG_MATCH_THRESHOLD = 0.65

    def __init__(self, prefix: str = "Speaker", max_utterance_frames: int = 120) -> None:
        self.prefix = prefix
        self._pcm_buffer = bytearray()
        self._pcm_offset = 0
        self._utterance_features: Deque[Tuple[float, float, float]] = deque(
            maxlen=max_utterance_frames
        )
        self._profiles: list[SpeakerProfile] = []
        self._last_speaker: str = f"{prefix} 1"
        self._last_pitch: Optional[float] = None
        # Precompute Hann window and frequency grid for 640-sample analysis frames
        self._hann_640 = np.hanning(640).astype(np.float32)
        self._freqs_640 = np.fft.rfftfreq(640, d=1.0 / self.SAMPLE_RATE).astype(np.float32)

    def process_pcm16(self, pcm16_bytes: bytes) -> None:
        """Buffer 10ms LiveKit frames into 40ms windows with O(1) amortized cursor."""
        if not pcm16_bytes:
            return
        self._pcm_buffer.extend(pcm16_bytes)

        buf_len = len(self._pcm_buffer)
        while buf_len - self._pcm_offset >= self.ANALYSIS_WINDOW_BYTES:
            start = self._pcm_offset
            end = start + self.ANALYSIS_WINDOW_BYTES
            self._pcm_offset = end
            self._analyze_window(memoryview(self._pcm_buffer)[start:end])

        # Compact buffer only when consumed prefix grows large
        if self._pcm_offset >= 8192:
            del self._pcm_buffer[: self._pcm_offset]
            self._pcm_offset = 0

    def _analyze_window(self, window_bytes: memoryview) -> None:
        samples = np.frombuffer(window_bytes, dtype="<i2").astype(np.float32) / 32768.0
        n = samples.size
        if n < 256:
            return

        rms = float(np.sqrt(np.mean(samples * samples)))
        if rms < self.MIN_RMS:
            return

        centered = samples - float(np.mean(samples))

        # Single O(n log n) FFT pass for both autocorrelation pitch and spectral centroid
        nfft = 1 << (2 * n - 1).bit_length()
        spec_pad = np.fft.rfft(centered, n=nfft)
        acf = np.fft.irfft(spec_pad * np.conj(spec_pad), n=nfft)[:n]
        if acf[0] <= 1e-8:
            return
        acf = acf / acf[0]

        min_lag = int(self.SAMPLE_RATE / self.MAX_F0_HZ)
        max_lag = int(self.SAMPLE_RATE / self.MIN_F0_HZ)
        if n <= max_lag + 1:
            return
        search = acf[min_lag : max_lag + 1]
        best_idx = int(np.argmax(search))
        if float(search[best_idx]) < 0.28:
            return
        pitch_hz = float(self.SAMPLE_RATE / (min_lag + best_idx))

        # Spectral centroid from precomputed Hann window when n == 640
        hann = self._hann_640 if n == 640 else np.hanning(n).astype(np.float32)
        freqs = self._freqs_640 if n == 640 else np.fft.rfftfreq(n, d=1.0 / self.SAMPLE_RATE)
        mag = np.abs(np.fft.rfft(centered * hann))
        mag_sum = float(np.sum(mag))
        centroid_hz = float(np.sum(freqs * mag) / mag_sum) if mag_sum > 1e-8 else 1000.0

        # O(n) vectorized zero-crossing rate
        signs = np.signbit(centered)
        zcr = float(np.count_nonzero(signs[1:] != signs[:-1]) / max(1, n - 1))

        self._utterance_features.append((pitch_hz, centroid_hz, zcr))

    def assign_speaker(self, is_final: bool = False) -> Tuple[str, Optional[float]]:
        """Assign Speaker 1 first, then match or create Speaker 2+ by pitch & sound."""
        if len(self._utterance_features) < 2:
            if is_final:
                self._utterance_features.clear()
                self._pcm_buffer.clear()
                self._pcm_offset = 0
            return self._last_speaker, self._last_pitch

        arr = np.asarray(self._utterance_features, dtype=np.float32)
        med_pitch = _fast_median(arr[:, 0])
        med_centroid = _fast_median(arr[:, 1])
        med_zcr = _fast_median(arr[:, 2])

        if not self._profiles:
            if not is_final:
                return f"{self.prefix} 1", round(med_pitch, 1)
            profile = SpeakerProfile(
                speaker_label=f"{self.prefix} 1",
                pitch_hz=med_pitch,
                centroid_hz=med_centroid,
                zcr=med_zcr,
            )
            self._profiles.append(profile)
            self._last_speaker = profile.speaker_label
            self._last_pitch = round(med_pitch, 1)
            self._utterance_features.clear()
            self._pcm_buffer.clear()
            self._pcm_offset = 0
            return self._last_speaker, self._last_pitch

        best_profile: Optional[SpeakerProfile] = None
        best_dist = float("inf")
        for prof in self._profiles:
            pitch_dist = abs(med_pitch - prof.pitch_hz) / 30.0
            centroid_dist = abs(med_centroid - prof.centroid_hz) / 380.0
            zcr_dist = abs(med_zcr - prof.zcr) / 0.045
            dist = pitch_dist + 0.55 * centroid_dist + 0.45 * zcr_dist
            if dist < best_dist:
                best_dist = dist
                best_profile = prof

        if best_profile is not None and best_dist <= self.MATCH_THRESHOLD:
            if is_final and best_dist <= self.STRONG_MATCH_THRESHOLD:
                alpha = 0.12
                best_profile.pitch_hz = (1 - alpha) * best_profile.pitch_hz + alpha * med_pitch
                best_profile.centroid_hz = (1 - alpha) * best_profile.centroid_hz + alpha * med_centroid
                best_profile.zcr = (1 - alpha) * best_profile.zcr + alpha * med_zcr
            if is_final:
                best_profile.sample_count += 1
            self._last_speaker = best_profile.speaker_label
            self._last_pitch = round(med_pitch, 1)
        elif is_final and len(self._profiles) < self.MAX_SPEAKERS:
            new_label = f"{self.prefix} {len(self._profiles) + 1}"
            new_prof = SpeakerProfile(
                speaker_label=new_label,
                pitch_hz=med_pitch,
                centroid_hz=med_centroid,
                zcr=med_zcr,
            )
            self._profiles.append(new_prof)
            self._last_speaker = new_label
            self._last_pitch = round(med_pitch, 1)
        else:
            assert best_profile is not None
            self._last_speaker = best_profile.speaker_label
            self._last_pitch = round(med_pitch, 1)

        if is_final:
            self._utterance_features.clear()
            self._pcm_buffer.clear()
            self._pcm_offset = 0
        return self._last_speaker, self._last_pitch


@dataclass
class EmbeddingProfile:
    speaker_label: str
    centroid: np.ndarray
    sample_count: int = 1


class EmbeddingDiarizer:
    """Speaker-embedding diarizer (ECAPA-TDNN + online cosine clustering) for tab_audio."""

    SAMPLE_RATE = 16000
    MAX_SPEAKERS = 6
    MIN_SAMPLES_FOR_EMBED = 6400  # 400ms @ 16kHz

    def __init__(
        self,
        prefix: str = "Speaker",
        cosine_threshold: Optional[float] = None,
        embed_fn: Optional[Callable[[np.ndarray], np.ndarray]] = None,
    ) -> None:
        self.prefix = prefix
        self.cosine_threshold = (
            cosine_threshold
            if cosine_threshold is not None
            else float(os.getenv("DIARIZER_COSINE_THRESHOLD", "0.72"))
        )
        self._embed_fn = embed_fn
        self._classifier = None
        self._pcm_buffer = bytearray()
        self._profiles: list[EmbeddingProfile] = []
        self._last_speaker: str = f"{prefix} 1"

    def _get_embedding(self, samples: np.ndarray) -> Optional[np.ndarray]:
        if self._embed_fn is not None:
            vec = np.asarray(self._embed_fn(samples), dtype=np.float32).reshape(-1)
        else:
            if self._classifier is None:
                from speechbrain.inference.speaker import EncoderClassifier  # type: ignore
                import torch  # noqa: F401

                self._classifier = EncoderClassifier.from_hparams(
                    source="speechbrain/spkrec-ecapa-voxceleb",
                    run_opts={"device": "cpu"},
                )
            import torch

            tensor = torch.from_numpy(samples).unsqueeze(0)
            with torch.no_grad():
                emb = self._classifier.encode_batch(tensor)
            vec = emb.squeeze().cpu().numpy().astype(np.float32).reshape(-1)

        norm = float(np.linalg.norm(vec))
        if norm <= 1e-8:
            return None
        return vec / norm

    def process_pcm16(self, pcm16_bytes: bytes) -> None:
        if pcm16_bytes:
            # Cap utterance audio buffer to ~6 seconds (192KB) to bound latency/memory
            if len(self._pcm_buffer) < 192000:
                self._pcm_buffer.extend(pcm16_bytes)

    def assign_speaker(self, is_final: bool = False) -> Tuple[str, Optional[float]]:
        if len(self._pcm_buffer) < self.MIN_SAMPLES_FOR_EMBED * 2:
            if is_final:
                self._pcm_buffer.clear()
            return self._last_speaker, None

        samples = np.frombuffer(bytes(self._pcm_buffer), dtype="<i2").astype(np.float32) / 32768.0
        emb = self._get_embedding(samples)
        if emb is None:
            if is_final:
                self._pcm_buffer.clear()
            return self._last_speaker, None

        if not self._profiles:
            if not is_final:
                return f"{self.prefix} 1", None
            self._profiles.append(EmbeddingProfile(speaker_label=f"{self.prefix} 1", centroid=emb))
            self._last_speaker = f"{self.prefix} 1"
            self._pcm_buffer.clear()
            return self._last_speaker, None

        best_prof: Optional[EmbeddingProfile] = None
        best_sim = -1.0
        for prof in self._profiles:
            sim = float(np.dot(emb, prof.centroid))
            if sim > best_sim:
                best_sim = sim
                best_prof = prof

        if best_prof is not None and best_sim >= self.cosine_threshold:
            if is_final:
                updated = 0.85 * best_prof.centroid + 0.15 * emb
                norm = float(np.linalg.norm(updated))
                if norm > 1e-8:
                    best_prof.centroid = updated / norm
                best_prof.sample_count += 1
            self._last_speaker = best_prof.speaker_label
        elif is_final and len(self._profiles) < self.MAX_SPEAKERS:
            label = f"{self.prefix} {len(self._profiles) + 1}"
            self._profiles.append(EmbeddingProfile(speaker_label=label, centroid=emb))
            self._last_speaker = label
        elif best_prof is not None:
            self._last_speaker = best_prof.speaker_label

        if is_final:
            self._pcm_buffer.clear()
        return self._last_speaker, None


def create_diarizer(prefix: str = "Speaker"):
    """Select DIARIZER_BACKEND=embedding|pitch (falls back to pitch if speechbrain unavailable)."""
    backend = os.getenv("DIARIZER_BACKEND", "pitch").strip().lower()
    if backend == "embedding":
        try:
            import speechbrain  # noqa: F401
            import torchaudio  # noqa: F401

            return EmbeddingDiarizer(prefix=prefix)
        except Exception as exc:
            logger.warning("DIARIZER_BACKEND=embedding unavailable (%s); falling back to pitch diarizer.", exc)
    return AcousticDiarizer(prefix=prefix)

