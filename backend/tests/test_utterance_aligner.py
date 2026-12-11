import unittest

from agents.utterance_aligner import UtteranceAligner


class UtteranceAlignerTests(unittest.TestCase):
    def test_audio_clock_advances_per_track_and_locks_label(self):
        aligner = UtteranceAligner(label_lock_ms=500)
        # 16000 samples = 1000ms @ 16kHz mono PCM16 (32000 bytes)
        pcm_1s = b"\x00\x01" * 16000
        self.assertEqual(aligner.advance_audio_clock("tab-1", pcm_1s), 1000)

        calls = []

        def assign_fn(is_final: bool):
            calls.append(is_final)
            return ("Speaker 1", 120.0) if len(calls) == 1 else ("Speaker 2", 220.0)

        # Partial locks Speaker 1
        drop1, lbl1, pitch1, s1, e1 = aligner.align_transcript(
            "tab-1", "tab_audio", "Hello", False, assign_fn
        )
        self.assertFalse(drop1)
        self.assertEqual(lbl1, "Speaker 1")
        self.assertEqual(s1, 1000)

        # Advance another 500ms; final must keep locked Speaker 1 (no flicker)
        aligner.advance_audio_clock("tab-1", b"\x00\x01" * 8000)
        drop2, lbl2, pitch2, s2, e2 = aligner.align_transcript(
            "tab-1", "tab_audio", "Hello everyone", True, assign_fn
        )
        self.assertFalse(drop2)
        self.assertEqual(lbl2, "Speaker 1")
        self.assertEqual(pitch2, 120.0)
        self.assertEqual(s2, 1000)
        self.assertEqual(e2, 1500)
        self.assertEqual(len(calls), 1)

    def test_mic_vs_tab_echo_dedupe(self):
        aligner = UtteranceAligner(echo_window_ms=3500, echo_similarity_threshold=0.72)
        aligner.advance_audio_clock("tab-1", b"\x00\x01" * 16000)
        aligner.advance_audio_clock("mic-1", b"\x00\x01" * 16000)

        # Tab speaker says a question
        drop_tab, lbl_tab, _, _, _ = aligner.align_transcript(
            "tab-1",
            "tab_audio",
            "How does your vector database handle scaling?",
            True,
            lambda _: ("Speaker 1", 150.0),
        )
        self.assertFalse(drop_tab)
        self.assertEqual(lbl_tab, "Speaker 1")

        # Overlapping mic picks up the same speaker audio -> dropped as echo
        aligner.advance_audio_clock("mic-1", b"\x00\x01" * 4000)
        drop_mic, _, _, _, _ = aligner.align_transcript(
            "mic-1",
            "microphone_audio",
            "How does your vector database handle scaling",
            True,
            lambda _: ("You", None),
        )
        self.assertTrue(drop_mic)

        # Distinct user reply on mic -> NOT dropped
        aligner.advance_audio_clock("mic-1", b"\x00\x01" * 8000)
        drop_reply, lbl_reply, _, _, _ = aligner.align_transcript(
            "mic-1",
            "microphone_audio",
            "We use ChromaDB with HNSW indexing.",
            True,
            lambda _: ("You", None),
        )
        self.assertFalse(drop_reply)
        self.assertEqual(lbl_reply, "You")


if __name__ == "__main__":
    unittest.main()
