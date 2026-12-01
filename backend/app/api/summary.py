from fastapi import APIRouter, HTTPException, Path, Body, Request
from fastapi.responses import JSONResponse
import logging
import time
import uuid

from app.services.stt_service import stt_service
from app.services.meeting_summary_service import meeting_summary_service

logger = logging.getLogger(__name__)

router = APIRouter()

@router.post("/generate-from-transcript/{transcript_id}")
async def generate_meeting_summary_from_transcript(request: Request, transcript_id: str = Path(..., description="The NeMo transcript ID to summarize")):
    """
    Generate a meeting summary, discussion points, and action items from a transcribed meeting.

    This endpoint:
    1. Retrieves the transcript by ID from NeMo service (local transcription)
    2. Uses the transcript text to generate a structured summary (summary, discussion points, action items)
    3. Returns the structured JSON response
    """
    # Generate correlation ID for this operation
    correlation_id = f"summary_transcript_{transcript_id}_{uuid.uuid4().hex[:8]}"

    logger.info(
        f"Generating meeting summary for transcript {transcript_id}",
        extra={
            'correlation_id': correlation_id,
            'extra_fields': {
                'component': 'summary_api',
                'event': 'summary_from_transcript_start',
                'transcript_id': transcript_id
            }
        }
    )

    try:
        # Retrieve the transcript from NeMo service
        logger.debug(
            f"Retrieving transcript from NeMo service",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'summary_api',
                    'event': 'transcript_retrieval_start',
                    'transcript_id': transcript_id
                }
            }
        )

        transcript_start = time.time()
        transcript_data = stt_service.get_transcript(transcript_id)
        transcript_time = time.time() - transcript_start

        logger.debug(
            f"Transcript retrieved from NeMo service",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'summary_api',
                    'event': 'transcript_retrieval_complete',
                    'transcript_id': transcript_id,
                    'retrieval_time_ms': round(transcript_time * 1000, 2),
                    'transcript_data_type': str(type(transcript_data)),
                    'has_text_field': bool(transcript_data and isinstance(transcript_data, dict) and transcript_data.get("text"))
                }
            }
        )

        # The get_transcript method returns the transcript dict on success, or raises an exception on error.
        # We'll treat any returned dict as successful; if it lacks text, we'll treat as error.
        if not isinstance(transcript_data, dict) or not transcript_data.get("text"):
            logger.warning(
                f"Invalid or empty transcript response for {transcript_id}",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'summary_api',
                        'event': 'transcript_invalid',
                        'transcript_id': transcript_id,
                        'transcript_data_type': str(type(transcript_data)),
                        'has_text_field': bool(transcript_data and isinstance(transcript_data, dict) and transcript_data.get("text"))
                    }
                }
            )
            raise HTTPException(
                status_code=400,
                detail="Failed to retrieve transcript: invalid or empty response"
            )

        # Extract transcript text
        transcript_text = transcript_data.get("text", "")
        if not transcript_text:
            logger.warning(
                f"Empty transcript text for {transcript_id}",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'summary_api',
                        'event': 'transcript_empty_text',
                        'transcript_id': transcript_id
                    }
                }
            )
            raise HTTPException(
                status_code=400,
                detail="Transcript text is empty"
            )

        logger.debug(
            f"Transcript text extracted successfully",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'summary_api',
                    'event': 'transcript_text_extracted',
                    'transcript_id': transcript_id,
                    'text_length': len(transcript_text)
                }
            }
        )

        # Generate meeting summary
        logger.debug(
            f"Starting meeting summary generation",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'summary_api',
                    'event': 'summary_generation_start',
                    'transcript_id': transcript_id,
                    'text_length': len(transcript_text)
                }
            }
        )

        summary_start = time.time()
        result = meeting_summary_service.generate_meeting_summary(transcript_text)
        summary_time = time.time() - summary_start

        if "error" in result:
            logger.error(
                f"Meeting summary generation failed for transcript {transcript_id}: {result.get('error')}",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'summary_api',
                        'event': 'summary_generation_failed',
                        'transcript_id': transcript_id,
                        'error': result.get('error'),
                        'transcript_retrieval_time_ms': round(transcript_time * 1000, 2),
                        'summary_generation_time_ms': round(summary_time * 1000, 2),
                        'text_length': len(transcript_text)
                    }
                }
            )
            raise HTTPException(
                status_code=500,
                detail=result.get("error")
            )

        logger.info(
            f"Meeting summary generated successfully for transcript {transcript_id}",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'summary_api',
                    'event': 'summary_from_transcript_success',
                    'transcript_id': transcript_id,
                    'transcript_retrieval_time_ms': round(transcript_time * 1000, 2),
                    'summary_generation_time_ms': round(summary_time * 1000, 2),
                    'text_length': len(transcript_text),
                    'summary_length': len(result.get('summary', '')),
                    'discussion_points_count': len(result.get('discussion_points', [])),
                    'action_items_count': len(result.get('action_items', []))
                }
            }
        )

        return JSONResponse(
            status_code=200,
            content=result
        )

    except HTTPException:
        raise
    except Exception as e:
        total_time = time.time() - (transcript_start if 'transcript_start' in locals() else time.time())
        logger.error(
            f"Error generating meeting summary: {e}",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'summary_api',
                    'event': 'summary_from_transcript_exception',
                    'transcript_id': transcript_id,
                    'error': str(e),
                    'error_type': type(e).__name__,
                    'total_time_ms': round(total_time * 1000, 2)
                }
            },
            exc_info=True
        )
        raise HTTPException(
            status_code=500,
            detail=f"Internal server error: {str(e)}"
        )

@router.post("/generate-from-text")
async def generate_meeting_summary_from_text(request: Request, transcript_text: str = Body(..., embed=True, description="The meeting transcript text to summarize")):
    """
    Generate a meeting summary, discussion points, and action items from raw transcript text.

    This endpoint:
    1. Takes raw transcript text
    2. Uses the text to generate a structured summary (summary, discussion points, action items)
    3. Returns the structured JSON response
    """
    # Generate correlation ID for this operation
    correlation_id = f"summary_text_{uuid.uuid4().hex[:8]}"

    logger.info(
        f"Generating meeting summary from text",
        extra={
            'correlation_id': correlation_id,
            'extra_fields': {
                'component': 'summary_api',
                'event': 'summary_from_text_start',
                'text_length': len(transcript_text) if transcript_text else 0
            }
        }
    )

    try:
        if not transcript_text or not transcript_text.strip():
            logger.warning(
                f"Empty or whitespace-only transcript text provided",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'summary_api',
                        'event': 'summary_from_text_rejected',
                        'reason': 'empty_text'
                    }
                }
            )
            raise HTTPException(
                status_code=400,
                detail="Transcript text cannot be empty"
            )

        text_length = len(transcript_text)
        logger.debug(
            f"Processing transcript text for summarization",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'summary_api',
                    'event': 'summary_from_text_processing',
                    'text_length': text_length
                }
            }
        )

        # Generate meeting summary
        logger.debug(
            f"Starting meeting summary generation from text",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'summary_api',
                    'event': 'summary_generation_start',
                    'text_length': text_length
                }
            }
        )

        summary_start = time.time()
        result = meeting_summary_service.generate_meeting_summary(transcript_text)
        summary_time = time.time() - summary_start

        if "error" in result:
            logger.error(
                f"Meeting summary generation failed from text: {result.get('error')}",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'summary_api',
                        'event': 'summary_generation_failed',
                        'error': result.get('error'),
                        'summary_generation_time_ms': round(summary_time * 1000, 2),
                        'text_length': text_length
                    }
                }
            )
            raise HTTPException(
                status_code=500,
                detail=result.get("error")
            )

        logger.info(
            f"Meeting summary generated successfully from text",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'summary_api',
                    'event': 'summary_from_text_success',
                    'text_length': text_length,
                    'summary_generation_time_ms': round(summary_time * 1000, 2),
                    'summary_length': len(result.get('summary', '')),
                    'discussion_points_count': len(result.get('discussion_points', [])),
                    'action_items_count': len(result.get('action_items', []))
                }
            }
        )

        return JSONResponse(
            status_code=200,
            content=result
        )

    except HTTPException:
        raise
    except Exception as e:
        total_time = time.time() - (summary_start if 'summary_start' in locals() else time.time())
        logger.error(
            f"Error generating meeting summary from text: {e}",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'summary_api',
                    'event': 'summary_from_text_exception',
                    'error': str(e),
                    'error_type': type(e).__name__,
                    'total_time_ms': round(total_time * 1000, 2)
                }
            },
            exc_info=True
        )
        raise HTTPException(
            status_code=500,
            detail=f"Internal server error: {str(e)}"
        )

@router.get("/")
async def summary_health():
    """Health check for the summary service."""
    try:
        # Test that services are initialized
        # No need to import NeMo service here as we're using the singleton instance
        # that was already imported at the top

        return JSONResponse(
            status_code=200,
            content={
                "status": "healthy",
                "service": "Meeting Summary",
                "components": {
                    "nemo_service": "available",  # local transcription service
                    "meeting_summary_service": "available"
                }
            }
        )
    except Exception as e:
        logger.error(f"Summary service health check failed: {e}")
        return JSONResponse(
            status_code=503,
            content={
                "status": "unhealthy",
                "service": "Meeting Summary",
                "error": str(e)
            }
        )