"""Real-time acoustic speaker diarization using pitch (F0), spectral centroid, and ZCR."""

from collections import deque
from dataclasses import dataclass
from typing import Deque, Optional, Tuple

import numpy as np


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
    ANALYSIS_WINDOW_BYTES = 1280  # 40ms @ 16kHz mono PCM16 (640 samples > max_lag 213)
    MIN_F0_HZ = 75.0
    MAX_F0_HZ = 350.0
    MIN_RMS = 0.010
    MAX_SPEAKERS = 6
    MATCH_THRESHOLD = 1.15
    STRONG_MATCH_THRESHOLD = 0.65

    def __init__(self, prefix: str = "Speaker", max_utterance_frames: int = 120) -> None:
        self.prefix = prefix
        self._pcm_buffer = bytearray()
        self._utterance_features: Deque[Tuple[float, float, float]] = deque(
            maxlen=max_utterance_frames
        )
        self._profiles: list[SpeakerProfile] = []
        self._last_speaker: str = f"{prefix} 1"
        self._last_pitch: Optional[float] = None

    def process_pcm16(self, pcm16_bytes: bytes) -> None:
        """Buffer 10ms LiveKit frames into 40ms windows and extract pitch & timbre."""
        if not pcm16_bytes:
            return
        self._pcm_buffer.extend(pcm16_bytes)

        while len(self._pcm_buffer) >= self.ANALYSIS_WINDOW_BYTES:
            chunk = bytes(self._pcm_buffer[: self.ANALYSIS_WINDOW_BYTES])
            del self._pcm_buffer[: self.ANALYSIS_WINDOW_BYTES]
            self._analyze_window(chunk)

    def _analyze_window(self, window_bytes: bytes) -> None:
        samples = np.frombuffer(window_bytes, dtype=np.int16).astype(np.float32) / 32768.0
        if samples.size < 256:
            return

        rms = float(np.sqrt(np.mean(samples * samples)))
        if rms < self.MIN_RMS:
            return

        centered = samples - float(np.mean(samples))
        pitch_hz = self._estimate_pitch_hz(centered)
        if pitch_hz is None:
            return

        centroid_hz = self._estimate_spectral_centroid(centered)
        zcr = self._estimate_zcr(centered)
        self._utterance_features.append((pitch_hz, centroid_hz, zcr))

    def _estimate_pitch_hz(self, samples: np.ndarray) -> Optional[float]:
        """Autocorrelation-based fundamental frequency (F0) estimator."""
        min_lag = int(self.SAMPLE_RATE / self.MAX_F0_HZ)
        max_lag = int(self.SAMPLE_RATE / self.MIN_F0_HZ)
        if samples.size <= max_lag + 1:
            return None

        corr = np.correlate(samples, samples, mode="full")[samples.size - 1 :]
        if corr[0] <= 1e-8:
            return None
        corr = corr / corr[0]

        search = corr[min_lag : max_lag + 1]
        if search.size == 0:
            return None
        best_idx = int(np.argmax(search))
        peak = float(search[best_idx])
        if peak < 0.28:
            return None

        lag = min_lag + best_idx
        return float(self.SAMPLE_RATE / lag)

    def _estimate_spectral_centroid(self, samples: np.ndarray) -> float:
        """Compute spectral centroid in Hz to distinguish vocal brightness/timbre."""
        windowed = samples * np.hanning(samples.size)
        mag = np.abs(np.fft.rfft(windowed))
        freqs = np.fft.rfftfreq(samples.size, d=1.0 / self.SAMPLE_RATE)
        mag_sum = float(np.sum(mag))
        if mag_sum <= 1e-8:
            return 1000.0
        return float(np.sum(freqs * mag) / mag_sum)

    def _estimate_zcr(self, samples: np.ndarray) -> float:
        """Compute zero-crossing rate to capture breathiness / sibilance differences."""
        signs = np.signbit(samples)
        crossings = np.count_nonzero(signs[1:] != signs[:-1])
        return float(crossings / max(1, samples.size - 1))

    def assign_speaker(self, is_final: bool = False) -> Tuple[str, Optional[float]]:
        """Assign Speaker 1 first, then match or create Speaker 2+ by pitch & sound."""
        recent = list(self._utterance_features)

        if len(recent) < 2:
            if is_final:
                self._utterance_features.clear()
            return self._last_speaker, self._last_pitch

        med_pitch = float(np.median([p for p, _, _ in recent]))
        med_centroid = float(np.median([c for _, c, _ in recent]))
        med_zcr = float(np.median([z for _, _, z in recent]))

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
        return self._last_speaker, self._last_pitch
