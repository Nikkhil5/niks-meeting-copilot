import os
import unittest
import numpy as np

from agents.acoustic_diarizer import AcousticDiarizer, EmbeddingDiarizer, create_diarizer


def _make_pcm16_tone(freq_hz: float, harmonic_weight: float = 0.0, duration_s: float = 0.2) -> bytes:
    sr = 16000
    t = np.arange(int(sr * duration_s), dtype=np.float32) / sr
    signal = 0.4 * np.sin(2 * np.pi * freq_hz * t)
    if harmonic_weight > 0:
        signal += harmonic_weight * np.sin(2 * np.pi * (freq_hz * 3.0) * t)
    pcm16 = np.clip(signal * 32767.0, -32768, 32767).astype(np.int16)
    return pcm16.tobytes()


class AcousticDiarizerTests(unittest.TestCase):
    def test_separates_speakers_by_pitch_and_timbre(self):
        diarizer = AcousticDiarizer(prefix="Speaker")

        # Speaker 1: ~120 Hz low pitch (first speaker locked as Speaker 1)
        tone_120 = _make_pcm16_tone(120.0, harmonic_weight=0.05)
        for _ in range(4):
            diarizer.process_pcm16(tone_120)
        s1_label, s1_pitch = diarizer.assign_speaker(is_final=True)
        self.assertEqual(s1_label, "Speaker 1")
        self.assertIsNotNone(s1_pitch)
        self.assertAlmostEqual(s1_pitch, 120.0, delta=10.0)

        # Speaker 2: ~230 Hz higher pitch + brighter harmonics (no manual buffer clear needed)
        tone_230 = _make_pcm16_tone(230.0, harmonic_weight=0.35)
        for _ in range(4):
            diarizer.process_pcm16(tone_230)
        s2_label, s2_pitch = diarizer.assign_speaker(is_final=True)
        self.assertEqual(s2_label, "Speaker 2")
        self.assertIsNotNone(s2_pitch)

    def test_embedding_diarizer_online_cosine_clustering_and_fallback(self):
        # Deterministic embedding stub: positive mean => [1,0,0], negative mean => [0,1,0]
        def fake_embed(samples: np.ndarray) -> np.ndarray:
            return np.array([1.0, 0.0, 0.0], dtype=np.float32) if np.mean(samples) >= 0 else np.array([0.0, 1.0, 0.0], dtype=np.float32)

        emb_d = EmbeddingDiarizer(prefix="Speaker", cosine_threshold=0.72, embed_fn=fake_embed)
        pos_pcm = (np.ones(8000, dtype=np.int16) * 5000).tobytes()
        neg_pcm = (np.ones(8000, dtype=np.int16) * -5000).tobytes()

        emb_d.process_pcm16(pos_pcm)
        lbl1, _ = emb_d.assign_speaker(is_final=True)
        self.assertEqual(lbl1, "Speaker 1")

        emb_d.process_pcm16(neg_pcm)
        lbl2, _ = emb_d.assign_speaker(is_final=True)
        self.assertEqual(lbl2, "Speaker 2")

        emb_d.process_pcm16(pos_pcm)
        lbl3, _ = emb_d.assign_speaker(is_final=True)
        self.assertEqual(lbl3, "Speaker 1")

        # Fallback factory when DIARIZER_BACKEND=embedding without speechbrain installed
        old = os.environ.get("DIARIZER_BACKEND")
        os.environ["DIARIZER_BACKEND"] = "embedding"
        try:
            d = create_diarizer()
            self.assertIsInstance(d, AcousticDiarizer)
        finally:
            if old is None:
                os.environ.pop("DIARIZER_BACKEND", None)
            else:
                os.environ["DIARIZER_BACKEND"] = old
        self.assertAlmostEqual(s2_pitch, 230.0, delta=15.0)

        # Returning to ~120 Hz should match Speaker 1 again
        for _ in range(4):
            diarizer.process_pcm16(tone_120)
        back_label, _ = diarizer.assign_speaker(is_final=True)
        self.assertEqual(back_label, "Speaker 1")

    def test_handles_10ms_livekit_frames(self):
        diarizer = AcousticDiarizer(prefix="Speaker")
        tone_120 = _make_pcm16_tone(120.0, harmonic_weight=0.05, duration_s=0.4)
        for i in range(0, len(tone_120), 320):  # 10ms = 320 bytes
            diarizer.process_pcm16(tone_120[i : i + 320])
        s1_label, s1_pitch = diarizer.assign_speaker(is_final=True)
        self.assertEqual(s1_label, "Speaker 1")
        self.assertIsNotNone(s1_pitch)

        tone_230 = _make_pcm16_tone(230.0, harmonic_weight=0.35, duration_s=0.4)
        for i in range(0, len(tone_230), 320):
            diarizer.process_pcm16(tone_230[i : i + 320])
        s2_label, s2_pitch = diarizer.assign_speaker(is_final=True)
        self.assertEqual(s2_label, "Speaker 2")
        self.assertIsNotNone(s2_pitch)

    def test_embedding_diarizer_online_cosine_clustering_and_fallback(self):
        # Deterministic embedding stub: positive mean => [1,0,0], negative mean => [0,1,0]
        def fake_embed(samples: np.ndarray) -> np.ndarray:
            return np.array([1.0, 0.0, 0.0], dtype=np.float32) if np.mean(samples) >= 0 else np.array([0.0, 1.0, 0.0], dtype=np.float32)

        emb_d = EmbeddingDiarizer(prefix="Speaker", cosine_threshold=0.72, embed_fn=fake_embed)
        pos_pcm = (np.ones(8000, dtype=np.int16) * 5000).tobytes()
        neg_pcm = (np.ones(8000, dtype=np.int16) * -5000).tobytes()

        emb_d.process_pcm16(pos_pcm)
        lbl1, _ = emb_d.assign_speaker(is_final=True)
        self.assertEqual(lbl1, "Speaker 1")

        emb_d.process_pcm16(neg_pcm)
        lbl2, _ = emb_d.assign_speaker(is_final=True)
        self.assertEqual(lbl2, "Speaker 2")

        emb_d.process_pcm16(pos_pcm)
        lbl3, _ = emb_d.assign_speaker(is_final=True)
        self.assertEqual(lbl3, "Speaker 1")

        # Fallback factory when DIARIZER_BACKEND=embedding without speechbrain installed
        old = os.environ.get("DIARIZER_BACKEND")
        os.environ["DIARIZER_BACKEND"] = "embedding"
        try:
            d = create_diarizer()
            self.assertIsInstance(d, AcousticDiarizer)
        finally:
            if old is None:
                os.environ.pop("DIARIZER_BACKEND", None)
            else:
                os.environ["DIARIZER_BACKEND"] = old


if __name__ == "__main__":
    unittest.main()
