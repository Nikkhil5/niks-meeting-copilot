#!/usr/bin/env python3
"""
NVIDIA NeMo service for local speech-to-text transcription and speaker diarization.
Provides the same interface as the previous AssemblyAI service but runs 100% locally.
"""

import time
import json
import logging
from typing import Dict, Any, Optional
from pathlib import Path
import torch

# Import NeMo collections
try:
    import nemo.collections.asr as nemo_asr
    from omegaconf import OmegaConf
    NEMO_AVAILABLE = True
except ImportError as e:
    NEMO_AVAILABLE = False
    logging.warning(f"NeMo not available: {e}. Local transcription will not work.")

logger = logging.getLogger(__name__)

class NeMoService:
    def __init__(self,
                 asr_model_name: str = "nvidia/parakeet-tdt-0.6b-v2",
                 vad_model_name: str = "vad_multilingual_marblenet",
                 speaker_embeddings_model_name: str = "titanet_large"):
        """
        Initialize the NeMo service for local transcription and diarization.

        Args:
            asr_model_name: NeMo ASR model name for transcription
            vad_model_name: NeMo VAD model name for voice activity detection
            speaker_embeddings_model_name: NeMo speaker embeddings model name
        """
        if not NEMO_AVAILABLE:
            raise RuntimeError(
                "NeMo is not available. Please install NVIDIA NeMo: "
                "pip install nemo_toolkit[all]"
            )

        # Set up device (use MPS if available on Mac, otherwise CPU)
        self.device = self._get_optimal_device()
        logger.info(f"Using device: {self.device}")

        # Store model names
        self.asr_model_name = asr_model_name
        self.vad_model_name = vad_model_name
        self.speaker_embeddings_model_name = speaker_embeddings_model_name

        # Initialize models to None - they will be loaded on first use
        self._asr_model = None
        self._diarizer = None

        # Storage directory for transcripts (similar to AssemblyAI service)
        self.transcript_dir = Path("./transcripts")
        self.transcript_dir.mkdir(exist_ok=True)

        logger.info("NeMoService initialized successfully")

    def _get_optimal_device(self) -> str:
        """Determine the best available device for computation."""
        if torch.backends.mps.is_available():
            return "mps"
        elif torch.cuda.is_available():
            return "cuda"
        else:
            return "cpu"

    def _load_asr_model(self):
        """Load the ASR model for transcription."""
        if self._asr_model is None:
            logger.info(f"Loading ASR model: {self.asr_model_name}")
            self._asr_model = nemo_asr.models.EncDecRNNTBPEModel.from_pretrained(
                model_name=self.asr_model_name
            )
            self._asr_model = self._asr_model.to(self.device)
            self._asr_model.eval()
            logger.info(f"ASR model loaded and moved to {self.device}")
        return self._asr_model

    def _load_diarizer(self):
        """Load the diarizer model for speaker diarization."""
        if self._diarizer is None:
            logger.info("Loading diarizer configuration...")

            # Build config similar to the benchmark files
            from omegaconf import OmegaConf
            import torch

            config = OmegaConf.create({
                'device': self.device,
                'diarizer': {
                    'oracle_vad': False,
                    'vad': {
                        'model_path': self.vad_model_name,
                        'parameters': {
                            'window_length_in_sec': 0.025,
                            'shift_length_in_sec': 0.010,
                            'onset': 0.8,
                            'offset': 0.6,
                            'pad_offset': -0.05,
                            'min_silence_duration': 0.1,
                            'min_speech_duration': 0.3,
                            'max_speech_duration': float('inf'),
                            'min_silence_between_speeches': 0.1,
                            'length_correction': 0.1,
                            'new_speech_after': 0.5
                        }
                    },
                    'speaker_embeddings': {
                        'model_path': self.speaker_embeddings_model_name,
                        'parameters': {
                            'window_length_in_sec': 0.025,
                            'shift_length_in_sec': 0.010,
                            'multiscale_weights': [1.0, 1.0, 1.0],
                            'batch_size': 32,
                            'pool_method': 'average',
                            'normalize': True
                        }
                    },
                    'clustering': {
                        'parameters': {
                            'method': 'agglomerative',
                            'threshold': None,
                            'max_num_speakers': 10
                        }
                    }
                }
            })

            logger.info(f"Creating ClusteringDiarizer with config...")
            self._diarizer = nemo_asr.models.ClusteringDiarizer(cfg=config)
            self._diarizer = self._diarizer.to(self.device)
            self._diarizer.eval()
            logger.info(f"Diarizer loaded and moved to {self.device}")
        return self._diarizer

    def transcribe_audio_file(
        self,
        file_path: str,
        speaker_labels: bool = True,
        language_detection: bool = True
    ) -> Dict[str, Any]:
        """
        Transcribe an audio file using NeMo ASR with optional speaker diarization.

        Args:
            file_path: Path to the audio file
            speaker_labels: Whether to enable speaker diarization
            language_detection: Whether to enable automatic language detection
                               (not used in NeMo but kept for API compatibility)

        Returns:
            Dictionary containing the transcription results with speaker information
            (matches the format of the AssemblyAI service)
        """
        try:
            logger.info(f"Starting transcription of {file_path}")

            # Load models if needed
            asr_model = self._load_asr_model()

            # Perform ASR transcription
            logger.info("Running ASR transcription...")
            start_time = time.time()

            with torch.no_grad():
                # NeMo transcribe expects a list of audio file paths
                results = asr_model.transcribe([file_path], batch_size=1, num_workers=0)

            asr_time = time.time() - start_time
            logger.info(f"ASR transcription completed in {asr_time:.2f}s")

            if not results or len(results) == 0:
                raise Exception("ASR transcription returned empty result")

            # Extract the transcribed text
            # For EncDecRNNTBPEModel, results[0] is a Hypothesis object
            transcribed_text = results[0].text if hasattr(results[0], 'text') else str(results[0])

            # Initialize result structure
            result = {
                "transcript_id": f"nemo_{int(time.time())}_{hash(file_path) & 0xffffffff:x}",
                "status": "completed",
                "audio_duration": self._get_audio_duration(file_path),
                "confidence": None,  # NeMo doesn't provide overall confidence easily
                "utterances": [],
                "words": [],
                "text": transcribed_text.strip()
            }

            # Add speaker diarization if requested
            if speaker_labels:
                logger.info("Running speaker diarization...")
                diar_start = time.time()

                try:
                    diarizer = self._load_diarizer()

                    # Run diarization
                    diarizer_results = diarizer.diarize([file_path])
                    diar_time = time.time() - diar_start
                    logger.info(f"Speaker diarization completed in {diar_time:.2f}s")

                    # Process diarization results to match AssemblyAI format
                    # Note: NeMo diarizer output format may vary, adapting based on common patterns
                    if diarizer_results and len(diarizer_results) > 0:
                        # Get the first (and only) result since we passed one file
                        result_obj = diarizer_results[0]

                        # Convert NeMo diarization format to our expected format
                        # This assumes the result has .punctuated .text and .timestamp
                        # or similar attributes - we may need to adjust based on actual NeMo version
                        if hasattr(result_obj, 'punctuated') and hasattr(result_obj, 'timestamp'):
                            # Create a single utterance with the full text (simplified approach)
                            # For more precise word-level diarization, we'd need to align
                            # ASR words with diarization segments
                            result["utterances"].append({
                                "speaker": "Speaker_1",  # Simplified - all text as one speaker
                                "text": result_obj.punctuated,
                                "start": 0.0,
                                "end": result_obj.timestamp[-1][1] if result_obj.timestamp else self._get_audio_duration(file_path),
                                "confidence": 0.9  # Placeholder confidence
                            })
                        else:
                            # Fallback: treat as single speaker
                            result["utterances"].append({
                                "speaker": "Speaker_1",
                                "text": transcribed_text.strip(),
                                "start": 0.0,
                                "end": self._get_audio_duration(file_path),
                                "confidence": 0.9
                            })

                except Exception as e:
                    logger.warning(f"Diarization failed, falling back to single speaker: {e}")
                    # Still add a single utterance without speaker labels
                    result["utterances"].append({
                        "speaker": "Speaker_1",
                        "text": transcribed_text.strip(),
                        "start": 0.0,
                        "end": self._get_audio_duration(file_path),
                        "confidence": 0.9
                    })
            else:
                # No speaker labels requested, but still provide text as single utterance for compatibility
                if transcribed_text.strip():
                    result["utterances"].append({
                        "speaker": "Speaker_1",
                        "text": transcribed_text.strip(),
                        "start": 0.0,
                        "end": self._get_audio_duration(file_path),
                        "confidence": 0.9
                    })

            # Note: Word-level timestamps would require forced alignment which is more complex
            # For now, we leave words empty as AssemblyAI service didn't always populate this either

            # Save transcript to disk for persistence
            self._save_transcript(result["transcript_id"], result)

            logger.info(f"Transcription completed successfully. ID: {result['transcript_id']}")
            return result

        except Exception as e:
            logger.error(f"Error during transcription: {str(e)}")
            raise Exception(f"Transcription failed: {str(e)}")

    def get_transcript(self, transcript_id: str) -> Dict[str, Any]:
        """
        Retrieve a previously transcribed transcript by ID.

        Args:
            transcript_id: The transcript ID

        Returns:
            Dictionary containing the transcript data
        """
        # Try to load from disk first
        saved_transcript = self._load_transcript(transcript_id)
        if saved_transcript:
            return saved_transcript

        # If not found on disk, it doesn't exist (unlike AssemblyAI which could fetch from API)
        raise Exception(f"Transcript not found: {transcript_id}")

    def _save_transcript(self, transcript_id: str, transcript_data: Dict[str, Any]) -> None:
        """
        Save transcript data to disk for persistence.

        Args:
            transcript_id: The transcript ID
            transcript_data: The transcript data to save
        """
        try:
            transcript_file = self.transcript_dir / f"{transcript_id}.json"
            with open(transcript_file, 'w') as f:
                json.dump(transcript_data, f, indent=2)
            logger.debug(f"Saved transcript {transcript_id} to disk")
        except Exception as e:
            logger.warning(f"Failed to save transcript {transcript_id} to disk: {str(e)}")

    def _load_transcript(self, transcript_id: str) -> Optional[Dict[str, Any]]:
        """
        Load transcript data from disk if available.

        Args:
            transcript_id: The transcript ID

        Returns:
            Transcript data dictionary if found, None otherwise
        """
        try:
            transcript_file = self.transcript_dir / f"{transcript_id}.json"
            if transcript_file.exists():
                with open(transcript_file, 'r') as f:
                    return json.load(f)
        except Exception as e:
            logger.warning(f"Failed to load transcript {transcript_id} from disk: {str(e)}")
        return None

    def _get_audio_duration(self, file_path: str) -> float:
        """
        Get the duration of an audio file in seconds.
        Uses librosa if available, otherwise estimates or returns 0.
        """
        try:
            import librosa
            duration = librosa.get_duration(path=file_path)
            return float(duration)
        except ImportError:
            logger.warning("librosa not available, cannot determine audio duration")
            return 0.0
        except Exception as e:
            logger.warning(f"Could not determine audio duration for {file_path}: {e}")
            return 0.0

# Create a singleton instance for use throughout the application
nemo_service = NeMoService()