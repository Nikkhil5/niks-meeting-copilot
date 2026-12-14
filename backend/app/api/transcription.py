from fastapi import APIRouter, File, UploadFile, HTTPException, BackgroundTasks
from fastapi.responses import JSONResponse
import os
import shutil
from pathlib import Path
import logging

from app.services.sarvam_stt_service import sarvam_stt_service

logger = logging.getLogger(__name__)

router = APIRouter()

# Directory to store uploaded audio files
AUDIO_UPLOAD_DIR = Path("./uploaded_audio")
AUDIO_UPLOAD_DIR.mkdir(exist_ok=True)

# Allowed audio file extensions
ALLOWED_EXTENSIONS = {
    ".mp3", ".wav", ".m4a", ".flac", ".aac", ".ogg", ".wma", ".webm", ".opus"
}

def _get_file_extension(filename: str) -> str:
    """Get the file extension in lowercase."""
    return Path(filename).suffix.lower()

def _is_allowed_file(filename: str) -> bool:
    """Check if the file extension is allowed."""
    return _get_file_extension(filename) in ALLOWED_EXTENSIONS

@router.post("/upload")
async def upload_audio(file: UploadFile = File(...)):
    """
    Upload an audio file for transcription.
    """
    # Validate file type
    if not _is_allowed_file(file.filename):
        raise HTTPException(
            status_code=400,
            detail=f"File type not allowed. Allowed types: {', '.join(ALLOWED_EXTENSIONS)}"
        )

    # Save the file
    file_path = AUDIO_UPLOAD_DIR / file.filename
    try:
        with open(file_path, "wb") as buffer:
            shutil.copyfileobj(file.file, buffer)
    except Exception as e:
        logger.error(f"Could not save file: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Could not save file: {str(e)}")
    finally:
        file.file.close()

    logger.info(f"Audio file uploaded: {file.filename}")
    return JSONResponse(
        status_code=200,
        content={
            "message": f"File '{file.filename}' uploaded successfully",
            "filename": file.filename,
            "file_path": str(file_path),
            "size": file_path.stat().st_size
        }
    )

@router.post("/transcribe")
async def transcribe_audio(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    speaker_labels: bool = True,
    language_detection: bool = True
):
    """
    Upload and transcribe an audio file using Sarvam speech-to-text.
    """
    # Validate file type
    if not _is_allowed_file(file.filename):
        raise HTTPException(
            status_code=400,
            detail=f"File type not allowed. Allowed types: {', '.join(ALLOWED_EXTENSIONS)}"
        )

    # Save the file temporarily
    file_path = AUDIO_UPLOAD_DIR / file.filename
    try:
        with open(file_path, "wb") as buffer:
            shutil.copyfileobj(file.file, buffer)
    except Exception as e:
        logger.error(f"Could not save file: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Could not save file: {str(e)}")
    finally:
        file.file.close()

    try:
        # Perform transcription using active STT service
        logger.info(f"Starting transcription for {file.filename}")
        result = sarvam_stt_service.transcribe_audio_file(
            file_path=str(file_path),
            speaker_labels=speaker_labels,
            language_detection=language_detection
        )

        # Clean up the uploaded file after successful transcription
        # In production, you might want to keep files for a certain period
        background_tasks.add_task(_cleanup_file, file_path)

        return JSONResponse(
            status_code=200,
            content={
                "message": "Transcription completed successfully",
                "filename": file.filename,
                "transcript_id": result["transcript_id"],
                "status": result["status"],
                "audio_duration": result["audio_duration"],
                "confidence": result["confidence"],
                "text": result["text"],
                "utterances": result["utterances"],
                "words": result["words"][:100] if len(result["words"]) > 100 else result["words"]  # Limit words in response
            }
        )

    except Exception as e:
        # Clean up the file on error
        if os.path.exists(file_path):
            os.remove(file_path)
        logger.error(f"Transcription failed: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Transcription failed: {str(e)}")

@router.get("/transcript/{transcript_id}")
async def get_transcript(transcript_id: str):
    """
    Retrieve a previously transcribed transcript by ID.
    """
    try:
        result = sarvam_stt_service.get_transcript(transcript_id)
        return JSONResponse(
            status_code=200,
            content=result
        )
    except Exception as e:
        logger.error(f"Failed to retrieve transcript: {str(e)}")
        raise HTTPException(status_code=404, detail=f"Transcript not found: {str(e)}")

@router.get("/")
async def list_audio_files():
    """
    List all uploaded audio files.
    """
    files = []
    for file_path in AUDIO_UPLOAD_DIR.iterdir():
        if file_path.is_file() and _is_allowed_file(file_path.name):
            files.append({
                "filename": file_path.name,
                "file_path": str(file_path),
                "size": file_path.stat().st_size
            })
    return {"audio_files": files}

def _cleanup_file(file_path: Path):
    """
    Clean up uploaded file after processing.
    """
    try:
        if file_path.exists():
            os.remove(file_path)
            logger.info(f"Cleaned up uploaded file: {file_path}")
    except Exception as e:
        logger.warning(f"Failed to cleanup file {file_path}: {str(e)}")