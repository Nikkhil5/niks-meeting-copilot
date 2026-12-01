from fastapi import APIRouter, HTTPException, Path, Body, Request
from fastapi.responses import JSONResponse
import logging
import time
import uuid
from typing import Optional

from app.services.qa_service import qa_service
from app.services.stt_service import stt_service

logger = logging.getLogger(__name__)

router = APIRouter()

@router.post("/process-transcript/{transcript_id}")
async def process_transcript_qa(request: Request, transcript_id: str = Path(..., description="The NeMo transcript ID to process"), max_questions: Optional[int] = Body(None, description="Maximum number of questions to process"), max_context_chunks: int = Body(5, description="Maximum context chunks to retrieve per question")):
    """
    Process a transcribed meeting to generate personalized Q&A.

    This endpoint:
    1. Retrieves the transcript by ID from NeMo service (local transcription)
    2. Extracts questions from the transcript
    3. For each question, retrieves relevant personal context using the RAG pipeline
    4. Sends question + context to the LLM gateway to generate personalized answers
    5. Returns structured Q&A results with source citations
    """
    # Generate correlation ID for this operation
    correlation_id = f"qa_transcript_{transcript_id}_{uuid.uuid4().hex[:8]}"

    logger.info(
        f"Processing transcript {transcript_id} for Q&A",
        extra={
            'correlation_id': correlation_id,
            'extra_fields': {
                'component': 'qa_api',
                'event': 'process_transcript_start',
                'transcript_id': transcript_id,
                'max_questions': max_questions,
                'max_context_chunks': max_context_chunks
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
                    'component': 'qa_api',
                    'event': 'transcript_retrieval_start',
                    'transcript_id': transcript_id
                }
            }
        )

        transcript_start = time.time()
        transcript_data = stt_service.get_transcript(transcript_id)
        transcript_time = time.time() - transcript_start

        logger.debug(
            f"Transcript retrieved successfully from NeMo service",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'qa_api',
                    'event': 'transcript_retrieval_success',
                    'transcript_id': transcript_id,
                    'retrieval_time_ms': round(transcript_time * 1000, 2),
                    'transcript_length': len(str(transcript_data)) if transcript_data else 0
                }
            }
        )

        # Process the transcript for Q&A
        logger.debug(
            f"Starting Q&A processing on transcript",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'qa_api',
                    'event': 'qa_processing_start',
                    'transcript_id': transcript_id
                }
            }
        )

        qa_start = time.time()
        result = qa_service.process_transcript(
            transcript_data=transcript_data,
            max_questions=max_questions,
            max_context_chunks=max_context_chunks
        )
        qa_time = time.time() - qa_start

        if not result["success"]:
            logger.error(
                f"Q&A processing failed for transcript {transcript_id}: {result.get('error')}",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'qa_api',
                        'event': 'qa_processing_failed',
                        'transcript_id': transcript_id,
                        'error': result.get('error', 'Q&A processing failed'),
                        'transcript_retrieval_time_ms': round(transcript_time * 1000, 2),
                        'qa_processing_time_ms': round(qa_time * 1000, 2)
                    }
                }
            )
            raise HTTPException(
                status_code=500,
                detail=result.get("error", "Q&A processing failed")
            )

        logger.info(
            f"Transcript {transcript_id} processed successfully for Q&A",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'qa_api',
                    'event': 'qa_processing_success',
                    'transcript_id': transcript_id,
                    'transcript_retrieval_time_ms': round(transcript_time * 1000, 2),
                    'qa_processing_time_ms': round(qa_time * 1000, 2),
                    'total_questions_processed': result.get('total_questions_processed', 0),
                    'questions_with_answers': result.get('processing_summary', {}).get('questions_with_answers', 0)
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
            f"Error processing transcript Q&A: {e}",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'qa_api',
                    'event': 'process_transcript_exception',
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

@router.post("/ask-question")
async def ask_direct_question(request: Request, question: str = Body(..., embed=True, description="The question to answer"), max_context_chunks: int = Body(5, description="Maximum context chunks to retrieve")):
    """
    Answer a question directly using personal documents.

    This endpoint:
    1. Takes a direct question
    2. Retrieves relevant personal context using the RAG pipeline
    3. Sends question + context to the LLM gateway to generate a personalized answer
    4. Returns the answer with source citations
    """
    # Generate correlation ID for this operation
    correlation_id = f"qa_direct_{uuid.uuid4().hex[:8]}"

    logger.info(
        f"Received direct question request",
        extra={
            'correlation_id': correlation_id,
            'extra_fields': {
                'component': 'qa_api',
                'event': 'direct_question_start',
                'question_length': len(question) if question else 0,
                'max_context_chunks': max_context_chunks
            }
        }
    )

    try:
        if not question or not question.strip():
            logger.warning(
                f"Empty question provided",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'qa_api',
                        'event': 'direct_question_rejected',
                        'reason': 'empty_question'
                    }
                }
            )
            raise HTTPException(
                status_code=400,
                detail="Question cannot be empty"
            )

        question_clean = question.strip()
        logger.debug(
            f"Processing direct question: {question_clean[:50]}...",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'qa_api',
                    'event': 'direct_question_processing',
                    'question': question_clean[:100] + ("..." if len(question_clean) > 100 else ""),
                    'question_length': len(question_clean),
                    'max_context_chunks': max_context_chunks
                }
            }
        )

        start_time = time.time()
        result = qa_service.answer_direct_question(
            question=question_clean,
            max_context_chunks=max_context_chunks
        )
        process_time = time.time() - start_time

        if not result["success"]:
            # For direct questions, we might still want to return partial results
            # but mark as unsuccessful
            logger.info(
                f"Direct question processed with unsuccessful result",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'qa_api',
                        'event': 'direct_question_completed',
                        'question': question_clean[:100] + ("..." if len(question_clean) > 100 else ""),
                        'success': False,
                        'process_time_ms': round(process_time * 1000, 2),
                        'error': result.get('error', 'Unknown error')
                    }
                }
            )
            return JSONResponse(
                status_code=200,  # Still return 200 for partial results
                content=result
            )

        logger.info(
            f"Direct question answered successfully",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'qa_api',
                    'event': 'direct_question_success',
                    'question': question_clean[:100] + ("..." if len(question_clean) > 100 else ""),
                    'success': True,
                    'process_time_ms': round(process_time * 1000, 2),
                    'professional_answer_length': len(result.get('answer', {}).get('professional_answer', '')),
                    'simple_explanation_length': len(result.get('answer', {}).get('simple_explanation', '')),
                    'sources_cited': len(result.get('answer', {}).get('sources_cited', []))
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
        total_time = time.time() - (start_time if 'start_time' in locals() else time.time())
        logger.error(
            f"Error answering direct question: {e}",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'qa_api',
                    'event': 'direct_question_exception',
                    'question': question[:100] + ("..." if question and len(question) > 100 else "") if question else "",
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
async def qa_health(request: Request):
    """Health check for the QA service."""
    # Generate correlation ID for this health check
    correlation_id = f"qa_health_{uuid.uuid4().hex[:8]}"

    logger.debug(
        f"QA service health check requested",
        extra={
            'correlation_id': correlation_id,
            'extra_fields': {
                'component': 'qa_api',
                'event': 'health_check_start',
                'client_host': request.client.host if request.client else None
            }
        }
    )

    try:
        # Test that services are initialized
        logger.debug(
            f"Initializing services for health check",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'qa_api',
                    'event': 'health_check_init_start'
                }
            }
        )

        init_start = time.time()
        from app.services.qa_service import qa_service
        from app.services.rag_service import rag_service
        from app.services.llm_gateway import llm_gateway
        init_time = time.time() - init_start

        logger.debug(
            f"Services initialized for health check",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'qa_api',
                    'event': 'health_check_init_complete',
                    'init_time_ms': round(init_time * 1000, 2)
                }
            }
        )

        return JSONResponse(
            status_code=200,
            content={
                "status": "healthy",
                "service": "Q&A",
                "components": {
                    "question_extractor": "available",
                    "rag_service": "available",
                    "llm_gateway": "available",
                    "nemo_service": "available"  # local transcription service
                }
            }
        )
    except Exception as e:
        logger.error(
            f"QA service health check failed: {e}",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'qa_api',
                    'event': 'health_check_failed',
                    'error': str(e),
                    'error_type': type(e).__name__
                }
            },
            exc_info=True
        )
        return JSONResponse(
            status_code=503,
            content={
                "status": "unhealthy",
                "service": "Q&A",
                "error": str(e)
            }
        )

@router.get("/stats")
async def qa_stats(request: Request):
    """Get statistics about the QA service capabilities."""
    # Generate correlation ID for this stats request
    correlation_id = f"qa_stats_{uuid.uuid4().hex[:8]}"

    logger.debug(
        f"QA service stats requested",
        extra={
            'correlation_id': correlation_id,
            'extra_fields': {
                'component': 'qa_api',
                'event': 'stats_request_start',
                'client_host': request.client.host if request.client else None
            }
        }
    )

    try:
        # Get RAG stats
        logger.debug(
            f"Retrieving RAG service stats",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'qa_api',
                    'event': 'stats_rag_start'
                }
            }
        )

        rag_start = time.time()
        rag_stats = rag_service.get_collection_stats()
        rag_time = time.time() - rag_start

        logger.debug(
            f"RAG service stats retrieved",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'qa_api',
                    'event': 'stats_rag_complete',
                    'rag_time_ms': round(rag_time * 1000, 2),
                    'rag_success': rag_stats.get("success", False)
                }
            }
        )

        return JSONResponse(
            status_code=200,
            content={
                "service": "Q&A",
                "rag_collection": rag_stats if rag_stats["success"] else {"error": rag_stats.get("error")},
                "capabilities": [
                    "Question extraction from transcripts",
                    "Context retrieval from personal documents",
                    "Personalized answer generation via LLM gateway",
                    "Source citation and attribution"
                ]
            }
        )
    except Exception as e:
        logger.error(
            f"Error getting QA stats: {e}",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'qa_api',
                    'event': 'stats_exception',
                    'error': str(e),
                    'error_type': type(e).__name__
                }
            },
            exc_info=True
        )
        return JSONResponse(
            status_code=500,
            content={
                "service": "Q&A",
                "error": str(e)
            }
        )