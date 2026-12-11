"""Utterance Aligner: per-track audio clock, ~1s speaker label lock, and mic-vs-tab echo dedupe."""

from collections import deque
from dataclasses import dataclass
from difflib import SequenceMatcher
import os
import re
import time
from typing import Callable, Deque, Dict, Optional, Tuple


def _normalize_text(text: str) -> str:
    return re.sub(r"[^\w\s]", "", (text or "").lower()).strip()


def _text_similarity(a: str, b: str) -> float:
    na = _normalize_text(a)
    nb = _normalize_text(b)
    if not na or not nb:
        return 0.0
    if na == nb:
        return 1.0
    seq_ratio = SequenceMatcher(None, na, nb).ratio()
    wa = set(na.split())
    wb = set(nb.split())
    jaccard = len(wa & wb) / max(1, len(wa | wb))
    return max(seq_ratio, jaccard)


@dataclass
class ActiveUtterance:
    start_ms: int
    started_wall: float
    locked_label: Optional[str] = None
    locked_pitch_hz: Optional[float] = None


@dataclass
class TabFinalRecord:
    text: str
    start_ms: int
    end_ms: int
    wall_ts: float


class UtteranceAligner:
    """Tracks per-track audio clocks, locks speaker labels per utterance, and dedupes mic echo."""

    SAMPLE_RATE = 16000

    def __init__(
        self,
        label_lock_ms: Optional[int] = None,
        echo_window_ms: Optional[int] = None,
        echo_similarity_threshold: Optional[float] = None,
    ) -> None:
        self.label_lock_ms = (
            label_lock_ms
            if label_lock_ms is not None
            else int(os.getenv("UTTERANCE_LABEL_LOCK_MS", "1000"))
        )
        self.echo_window_ms = (
            echo_window_ms
            if echo_window_ms is not None
            else int(os.getenv("ECHO_DEDUPE_WINDOW_MS", "3500"))
        )
        self.echo_similarity_threshold = (
            echo_similarity_threshold
            if echo_similarity_threshold is not None
            else float(os.getenv("ECHO_DEDUPE_SIMILARITY_THRESHOLD", "0.72"))
        )
        self._cumulative_samples: Dict[str, int] = {}
        self._active: Dict[str, ActiveUtterance] = {}
        self._recent_tab_finals: Deque[TabFinalRecord] = deque(maxlen=40)

    def advance_audio_clock(self, track_id: str, pcm16_bytes: bytes) -> int:
        """Advance track audio clock by samples in pcm16_bytes and return elapsed ms."""
        num_samples = len(pcm16_bytes) // 2
        total = self._cumulative_samples.get(track_id, 0) + num_samples
        self._cumulative_samples[track_id] = total
        return int((total * 1000) // self.SAMPLE_RATE)

    def current_audio_ms(self, track_id: str) -> int:
        total = self._cumulative_samples.get(track_id, 0)
        return int((total * 1000) // self.SAMPLE_RATE)

    def align_transcript(
        self,
        track_id: str,
        source_type: str,
        text: str,
        is_final: bool,
        assign_fn: Callable[[bool], Tuple[str, Optional[float]]],
    ) -> Tuple[bool, str, Optional[float], int, int]:
        """
        Align a partial/final transcript with audio timestamps and locked speaker label.

        Returns:
            (should_drop_as_echo, speaker_label, pitch_hz, start_ms, end_ms)
        """
        now_ms = self.current_audio_ms(track_id)
        now_wall = time.monotonic()

        active = self._active.get(track_id)
        if active is None:
            active = ActiveUtterance(start_ms=now_ms, started_wall=now_wall)
            self._active[track_id] = active

        if source_type == "microphone_audio":
            speaker_label = "You"
            pitch_hz = None
            active.locked_label = "You"
        else:
            if active.locked_label is None:
                candidate_label, candidate_pitch = assign_fn(is_final)
                elapsed_ms = now_ms - active.start_ms
                if is_final or elapsed_ms >= self.label_lock_ms or candidate_label:
                    active.locked_label = candidate_label
                    active.locked_pitch_hz = candidate_pitch
            speaker_label = active.locked_label or "Speaker 1"
            pitch_hz = active.locked_pitch_hz

        start_ms = active.start_ms
        end_ms = max(start_ms, now_ms)

        if not is_final:
            return False, speaker_label, pitch_hz, start_ms, end_ms

        # Finalized utterance: close active state
        self._active.pop(track_id, None)

        if source_type == "tab_audio":
            self._recent_tab_finals.append(
                TabFinalRecord(
                    text=text,
                    start_ms=start_ms,
                    end_ms=end_ms,
                    wall_ts=now_wall,
                )
            )
            return False, speaker_label, pitch_hz, start_ms, end_ms

        # Check mic-vs-tab echo dedupe on finalized mic utterance
        if self._is_mic_echo(text, start_ms, end_ms, now_wall):
            return True, speaker_label, pitch_hz, start_ms, end_ms

        return False, speaker_label, pitch_hz, start_ms, end_ms

    def _is_mic_echo(self, mic_text: str, mic_start_ms: int, mic_end_ms: int, now_wall: float) -> bool:
        if not self._recent_tab_finals:
            return False
        window_s = self.echo_window_ms / 1000.0
        for tab in reversed(self._recent_tab_finals):
            wall_close = abs(now_wall - tab.wall_ts) <= window_s
            audio_overlap = (
                mic_start_ms <= tab.end_ms + self.echo_window_ms
                and mic_end_ms >= tab.start_ms - self.echo_window_ms
            )
            if (wall_close or audio_overlap) and _text_similarity(mic_text, tab.text) >= self.echo_similarity_threshold:
                return True
        return False
