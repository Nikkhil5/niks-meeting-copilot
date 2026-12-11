"""Sarvam AI Speech-to-Text service matching the NeMoService transcript contract."""

import json
import logging
import mimetypes
import os
import subprocess
import tempfile
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional

import httpx
from dotenv import find_dotenv, load_dotenv

logger = logging.getLogger(__name__)

_VALID_SAARAS_MODES = {"transcribe", "translate", "verbatim", "translit", "codemix"}


class SarvamSTTService:
    """Transcribes audio files via Sarvam AI's speech-to-text REST API."""

    API_URL = "https://api.sarvam.ai/speech-to-text"

    def __init__(
        self,
        api_key: Optional[str] = None,
        model: Optional[str] = None,
        mode: Optional[str] = None,
    ):
        load_dotenv(find_dotenv())
        self.api_key = api_key or os.getenv("SARVAM_API_KEY") or os.getenv("sarvam_api")
        self.asr_model_name = model or os.getenv("SARVAM_STT_MODEL", "saaras:v4")
        raw_mode = (mode or os.getenv("SARVAM_STT_MODE", "transcribe")).strip().lower()
        self.stt_mode = raw_mode if raw_mode in _VALID_SAARAS_MODES else "transcribe"
        self.device = "cloud (sarvam)"

        self.transcript_dir = Path("./transcripts")
        self.transcript_dir.mkdir(exist_ok=True)
        logger.info(
            "SarvamSTTService initialized (model=%s, mode=%s)",
            self.asr_model_name,
            self.stt_mode,
        )

    def _get_audio_duration(self, file_path: str) -> float:
        """Best-effort audio duration in seconds without requiring heavy ML deps."""
        try:
            import wave

            if file_path.lower().endswith(".wav"):
                with wave.open(file_path, "rb") as wf:
                    frames = wf.getnframes()
                    rate = wf.getframerate()
                    if rate > 0:
                        return round(frames / float(rate), 2)
        except Exception:
            pass
        return 0.0

    def transcribe_audio_file(
        self,
        file_path: str,
        speaker_labels: bool = True,
        language_detection: bool = True,
    ) -> Dict[str, Any]:
        """Transcribe an audio file using Sarvam AI and persist the transcript JSON."""
        if not self.api_key:
            raise RuntimeError(
                "Sarvam API key is not configured. Set sarvam_api or SARVAM_API_KEY in .env."
            )

        path = Path(file_path)
        if not path.exists():
            raise FileNotFoundError(f"Audio file not found: {file_path}")

        mime_type, _ = mimetypes.guess_type(str(path))
        mime_type = mime_type or "audio/mpeg"

        data: Dict[str, Any] = {
            "model": self.asr_model_name,
            "language_code": "unknown" if language_detection else os.getenv("SARVAM_LANGUAGE_CODE", "en-IN"),
            "with_timestamps": "true",
        }
        if self.asr_model_name.startswith("saaras"):
            data["mode"] = self.stt_mode

        headers = {"api-subscription-key": self.api_key}

        with open(path, "rb") as audio_file:
            files = {"file": (path.name, audio_file, mime_type)}
            with httpx.Client(timeout=httpx.Timeout(120.0, connect=15.0)) as client:
                response = client.post(self.API_URL, headers=headers, data=data, files=files)

        if response.status_code == 400 and "30 seconds" in response.text:
            logger.info("Audio > 30s; splitting into 25s chunks for Sarvam REST STT")
            payload = self._transcribe_long_audio(path, headers, data)
        elif response.status_code >= 400:
            raise RuntimeError(
                f"Sarvam STT request failed ({response.status_code}): {response.text}"
            )
        else:
            payload = response.json()
        text = (payload.get("transcript") or "").strip()
        duration = self._get_audio_duration(file_path)

        words = self._extract_words(payload)
        if duration == 0.0 and words:
            duration = float(words[-1].get("end", 0.0))

        utterances = self._extract_utterances(payload, text, duration, speaker_labels)

        transcript_id = str(uuid.uuid4())
        result: Dict[str, Any] = {
            "transcript_id": transcript_id,
            "status": "completed",
            "audio_duration": duration,
            "confidence": 0.95,
            "text": text,
            "utterances": utterances,
            "words": words,
            "language_code": payload.get("language_code"),
            "provider": "sarvam",
            "model": self.asr_model_name,
        }

        self._save_transcript(transcript_id, result)
        logger.info("Sarvam transcription completed. ID=%s", transcript_id)
        return result

    def _transcribe_long_audio(
        self, path: Path, headers: Dict[str, str], data: Dict[str, Any]
    ) -> Dict[str, Any]:
        """Split >30s audio into 25s WAV chunks via ffmpeg and transcribe sequentially."""
        with tempfile.TemporaryDirectory() as tmpdir:
            pattern = str(Path(tmpdir) / "chunk_%03d.wav")
            cmd = [
                "ffmpeg", "-y", "-i", str(path),
                "-f", "segment", "-segment_time", "25",
                "-ac", "1", "-ar", "16000", pattern,
            ]
            proc = subprocess.run(cmd, capture_output=True, text=True)
            if proc.returncode != 0:
                raise RuntimeError(f"Audio > 30s and ffmpeg chunking failed: {proc.stderr[:200]}")

            chunks = sorted(Path(tmpdir).glob("chunk_*.wav"))
            texts: List[str] = []
            last_lang = None
            for chunk_path in chunks:
                with open(chunk_path, "rb") as cf:
                    files = {"file": (chunk_path.name, cf, "audio/wav")}
                    with httpx.Client(timeout=httpx.Timeout(120.0, connect=15.0)) as client:
                        res = client.post(self.API_URL, headers=headers, data=data, files=files)
                if res.status_code >= 400:
                    raise RuntimeError(f"Sarvam STT chunk failed ({res.status_code}): {res.text}")
                p = res.json()
                t = (p.get("transcript") or "").strip()
                if t:
                    texts.append(t)
                last_lang = p.get("language_code") or last_lang

            return {"transcript": " ".join(texts), "language_code": last_lang}

    def _extract_words(self, payload: Dict[str, Any]) -> List[Dict[str, Any]]:
        """Normalize word timestamps from Sarvam response if present."""
        ts = payload.get("timestamps") or {}
        raw_words = ts.get("words") or []
        starts = ts.get("start_time_seconds") or []
        ends = ts.get("end_time_seconds") or []

        words: List[Dict[str, Any]] = []
        for idx, word in enumerate(raw_words):
            start = float(starts[idx]) if idx < len(starts) else 0.0
            end = float(ends[idx]) if idx < len(ends) else start
            words.append({"text": word, "start": start, "end": end, "confidence": 0.95})
        return words

    def _extract_utterances(
        self,
        payload: Dict[str, Any],
        text: str,
        duration: float,
        speaker_labels: bool,
    ) -> List[Dict[str, Any]]:
        """Normalize diarized entries if present, otherwise return a single utterance."""
        diarized = payload.get("diarized_transcript") or {}
        entries = diarized.get("entries") or []
        if speaker_labels and entries:
            return [
                {
                    "speaker": str(entry.get("speaker_id") or "Speaker_1"),
                    "text": (entry.get("transcript") or "").strip(),
                    "start": float(entry.get("start_time_seconds") or 0.0),
                    "end": float(entry.get("end_time_seconds") or duration),
                    "confidence": 0.95,
                }
                for entry in entries
                if (entry.get("transcript") or "").strip()
            ]

        if not text:
            return []
        return [
            {
                "speaker": "Speaker_1",
                "text": text,
                "start": 0.0,
                "end": duration,
                "confidence": 0.95,
            }
        ]

    def get_transcript(self, transcript_id: str) -> Dict[str, Any]:
        """Retrieve a previously saved transcript by ID."""
        transcript_file = self.transcript_dir / f"{transcript_id}.json"
        if not transcript_file.exists():
            raise FileNotFoundError(f"Transcript not found: {transcript_id}")
        with open(transcript_file, "r") as f:
            return json.load(f)

    def _save_transcript(self, transcript_id: str, transcript_data: Dict[str, Any]) -> None:
        try:
            transcript_file = self.transcript_dir / f"{transcript_id}.json"
            with open(transcript_file, "w") as f:
                json.dump(transcript_data, f, indent=2)
        except Exception as e:
            logger.warning("Failed to save transcript %s: %s", transcript_id, e)


sarvam_stt_service = SarvamSTTService()
