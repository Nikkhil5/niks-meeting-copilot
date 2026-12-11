"""Audio frame conversion (16kHz Mono PCM16) and bounded async queue with backpressure."""

import asyncio
import logging
import struct
from typing import Optional

logger = logging.getLogger(__name__)

TARGET_SAMPLE_RATE = 16000
TARGET_CHANNELS = 1
BYTES_PER_SAMPLE = 2  # int16 little-endian


def downmix_to_mono_int16(pcm_bytes: bytes, channels: int) -> bytes:
    """Downmix interleaved int16 little-endian PCM bytes to mono."""
    if channels <= 1 or not pcm_bytes:
        return pcm_bytes

    total_samples = len(pcm_bytes) // BYTES_PER_SAMPLE
    usable_samples = (total_samples // channels) * channels
    if usable_samples == 0:
        return b""

    samples = struct.unpack(f"<{usable_samples}h", pcm_bytes[: usable_samples * BYTES_PER_SAMPLE])
    mono = []
    for i in range(0, usable_samples, channels):
        avg = sum(samples[i : i + channels]) // channels
        mono.append(max(-32768, min(32767, avg)))
    return struct.pack(f"<{len(mono)}h", *mono)


def resample_pcm16_linear(pcm_bytes: bytes, src_rate: int, dst_rate: int = TARGET_SAMPLE_RATE) -> bytes:
    """Resample mono int16 little-endian PCM bytes using linear interpolation."""
    if src_rate <= 0 or src_rate == dst_rate or not pcm_bytes:
        return pcm_bytes

    count = len(pcm_bytes) // BYTES_PER_SAMPLE
    if count < 2:
        return pcm_bytes

    samples = struct.unpack(f"<{count}h", pcm_bytes[: count * BYTES_PER_SAMPLE])
    out_count = max(1, int(round(count * dst_rate / src_rate)))
    ratio = (count - 1) / max(1, out_count - 1) if out_count > 1 else 0.0

    resampled = []
    for i in range(out_count):
        pos = i * ratio
        idx = int(pos)
        frac = pos - idx
        s0 = samples[idx]
        s1 = samples[min(idx + 1, count - 1)]
        val = int(round(s0 + (s1 - s0) * frac))
        resampled.append(max(-32768, min(32767, val)))

    return struct.pack(f"<{len(resampled)}h", *resampled)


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
