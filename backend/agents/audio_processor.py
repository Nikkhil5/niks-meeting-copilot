"""Audio frame conversion (16kHz Mono PCM16) and bounded async queue with backpressure."""

import asyncio
import logging
from typing import Optional

import numpy as np

logger = logging.getLogger(__name__)

TARGET_SAMPLE_RATE = 16000
TARGET_CHANNELS = 1
BYTES_PER_SAMPLE = 2  # int16 little-endian


def downmix_to_mono_int16(pcm_bytes: bytes, channels: int) -> bytes:
    """Downmix interleaved int16 little-endian PCM bytes to mono in vectorized O(n)."""
    if channels <= 1 or not pcm_bytes:
        return pcm_bytes

    total_samples = len(pcm_bytes) // BYTES_PER_SAMPLE
    usable_samples = (total_samples // channels) * channels
    if usable_samples == 0:
        return b""

    samples = np.frombuffer(pcm_bytes, dtype="<i2", count=usable_samples)
    mono = samples.reshape(-1, channels).astype(np.int32).mean(axis=1)
    return np.clip(mono, -32768, 32767).astype("<i2").tobytes()


def resample_pcm16_linear(pcm_bytes: bytes, src_rate: int, dst_rate: int = TARGET_SAMPLE_RATE) -> bytes:
    """Resample mono int16 little-endian PCM bytes using vectorized O(n) linear interpolation."""
    if src_rate <= 0 or src_rate == dst_rate or not pcm_bytes:
        return pcm_bytes

    count = len(pcm_bytes) // BYTES_PER_SAMPLE
    if count < 2:
        return pcm_bytes

    samples = np.frombuffer(pcm_bytes, dtype="<i2", count=count).astype(np.float32)
    out_count = max(1, int(round(count * dst_rate / src_rate)))
    x_new = np.linspace(0.0, float(count - 1), num=out_count, dtype=np.float32)
    x_old = np.arange(count, dtype=np.float32)
    resampled = np.interp(x_new, x_old, samples)
    return np.clip(np.rint(resampled), -32768, 32767).astype("<i2").tobytes()


def convert_to_sarvam_pcm16(pcm_bytes: bytes, sample_rate: int, channels: int) -> bytes:
    """Convert raw int16 PCM audio frames to 16 kHz mono signed 16-bit LE PCM."""
    mono = downmix_to_mono_int16(pcm_bytes, channels)
    return resample_pcm16_linear(mono, sample_rate, TARGET_SAMPLE_RATE)


class BoundedAudioQueue:
    """Bounded asyncio queue that drops oldest frames on overflow instead of growing unbounded."""

    def __init__(self, maxsize: int = 100) -> None:
        self._queue: asyncio.Queue[Optional[bytes]] = asyncio.Queue(maxsize=maxsize)
        self.dropped_frames: int = 0

    def put_nowait_drop_oldest(self, frame: bytes) -> None:
        if self._queue.full():
            try:
                self._queue.get_nowait()
                self.dropped_frames += 1
            except asyncio.QueueEmpty:
                pass
        try:
            self._queue.put_nowait(frame)
        except asyncio.QueueFull:
            self.dropped_frames += 1

    async def close(self) -> None:
        if self._queue.full():
            try:
                self._queue.get_nowait()
            except asyncio.QueueEmpty:
                pass
        await self._queue.put(None)

    async def get(self) -> Optional[bytes]:
        return await self._queue.get()

    @property
    def qsize(self) -> int:
        return self._queue.qsize()
