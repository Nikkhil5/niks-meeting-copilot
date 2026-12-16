from fastapi import APIRouter, File, UploadFile, HTTPException, Form, BackgroundTasks, Request
from fastapi.responses import JSONResponse
from datetime import datetime, timezone
import json
import os
import shutil
import time
import uuid
from pathlib import Path
from typing import Optional
from app.services.rag_service import rag_service
from app.services.task_manager import task_manager
from dataclasses import asdict
import logging

logger = logging.getLogger(__name__)

router = APIRouter()

# Directory to store uploaded documents. Resolved from the package location so
# the path does not depend on the current working directory.
UPLOAD_DIR = Path(__file__).resolve().parents[2] / "uploaded_documents"
UPLOAD_DIR.mkdir(exist_ok=True)

# Processed documents are recorded here. Uploaded files are deleted after
# indexing, so this manifest is the source of truth for the knowledge list.
MANIFEST_PATH = UPLOAD_DIR / "documents.json"


def _load_documents() -> list:
    try:
        data = json.loads(MANIFEST_PATH.read_text())
        return data if isinstance(data, list) else []
    except FileNotFoundError:
        return []
    except Exception:
        logger.warning("Could not read the document manifest", exc_info=True)
        return []


def _save_documents(documents: list) -> None:
    try:
        MANIFEST_PATH.write_text(json.dumps(documents, indent=2))
    except Exception:
        logger.warning("Could not write the document manifest", exc_info=True)


def _record_processed_document(file_path: str, result: dict) -> None:
    document_id = result.get("document_id")
    try:
        size = os.path.getsize(file_path)
    except OSError:
        size = 0
    record = {
        "document_id": document_id,
        "filename": os.path.basename(file_path),
        "size": size,
        "chunks_count": result.get("num_chunks", 0),
        "processed_at": datetime.now(timezone.utc).isoformat(),
    }
    filename = record["filename"]
    documents = [
        d for d in _load_documents()
        if d.get("document_id") != document_id and d.get("filename") != filename
    ]
    documents.append(record)
    _save_documents(documents)

@router.post("/upload")
async def upload_document(request: Request, file: UploadFile = File(...)):
    """
    Upload a document (PDF, DOCX, TXT) for processing.
    """
    # Generate correlation ID for this upload operation
    correlation_id = f"upload_{uuid.uuid4().hex[:8]}"

    logger.info(
        f"Document upload request received",
        extra={
            'correlation_id': correlation_id,
            'extra_fields': {
                'component': 'documents_api',
                'event': 'upload_start',
                'filename': file.filename,
                'content_type': file.content_type,
                'client_host': request.client.host if request.client else None
            }
        }
    )

    # Validate file type
    allowed_extensions = {".pdf", ".docx", ".txt"}
    file_extension = Path(file.filename).suffix.lower()

    if file_extension not in allowed_extensions:
        logger.warning(
            f"Invalid file type uploaded: {file_extension}",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'documents_api',
                    'event': 'upload_rejected',
                    'reason': 'invalid_file_type',
                    'filename': file.filename,
                    'file_extension': file_extension,
                    'allowed_extensions': list(allowed_extensions)
                }
            }
        )
        raise HTTPException(
            status_code=400,
            detail=f"File type {file_extension} not allowed. Allowed types: {allowed_extensions}"
        )

    # Save the file
    file_path = UPLOAD_DIR / file.filename
    try:
        save_start = time.time()
        with open(file_path, "wb") as buffer:
            shutil.copyfileobj(file.file, buffer)
        save_time = time.time() - save_start

        file_size = file_path.stat().st_size
        logger.info(
            f"File '{file.filename}' uploaded successfully",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'documents_api',
                    'event': 'upload_success',
                    'filename': file.filename,
                    'file_path': str(file_path),
                    'size_bytes': file_size,
                    'size_mb': round(file_size / (1024 * 1024), 2),
                    'save_time_ms': round(save_time * 1000, 2)
                }
            }
        )
    except Exception as e:
        logger.error(
            f"Could not save file: {str(e)}",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'documents_api',
                    'event': 'upload_failed',
                    'error': str(e),
                    'error_type': type(e).__name__,
                    'filename': file.filename
                }
            },
            exc_info=True
        )
        raise HTTPException(status_code=500, detail=f"Could not save file: {str(e)}")
    finally:
        file.file.close()

    return JSONResponse(
        status_code=200,
        content={
            "message": f"File '{file.filename}' uploaded successfully",
            "filename": file.filename,
            "file_path": str(file_path),
            "size": file_path.stat().st_size
        }
    )

def process_document_background(file_path: str, task_id: str, document_id: Optional[str] = None):
    """
    Background task to process a document and update task progress.
    """
    correlation_id = f"task_{task_id}"
    start_time = time.time()

    logger.info(
        f"Background document processing started",
        extra={
            'correlation_id': correlation_id,
            'extra_fields': {
                'component': 'documents_api',
                'event': 'background_processing_start',
                'task_id': task_id,
                'file_path': file_path,
                'document_id': document_id
            }
        }
    )

    try:
        # Update task status to processing
        task_manager.update_task(task_id, status="processing", stage="Starting processing", progress=0, message="Initializing...")

        # Define progress callback to update task
        def progress_callback(stage: str, progress: int, message: str):
            task_manager.update_task(task_id, stage=stage, progress=progress, message=message)
            logger.debug(
                f"Task progress updated",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'documents_api',
                        'event': 'task_progress_update',
                        'task_id': task_id,
                        'stage': stage,
                        'progress': progress,
                        'message': message
                    }
                }
            )

        # Process the document with progress reporting
        process_start = time.time()
        result = rag_service.process_document(file_path, document_id, progress_callback)
        process_time = time.time() - process_start

        if result["success"]:
            task_manager.update_task(
                task_id,
                status="completed",
                stage="Complete",
                progress=100,
                message=result["message"],
                result=result
            )
            _record_processed_document(file_path, result)
            logger.info(
                f"Document processing completed successfully",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'documents_api',
                        'event': 'background_processing_success',
                        'task_id': task_id,
                        'processing_time_ms': round(process_time * 1000, 2),
                        'document_id': result.get('document_id'),
                        'text_length': result.get('text_length'),
                        'num_chunks': result.get('num_chunks')
                    }
                }
            )
        else:
            task_manager.update_task(
                task_id,
                status="error",
                stage="Error",
                progress=0,
                message=result["error"],
                error=result["error"]
            )
            logger.error(
                f"Document processing failed",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'documents_api',
                        'event': 'background_processing_failed',
                        'task_id': task_id,
                        'processing_time_ms': round(process_time * 1000, 2),
                        'error': result.get('error')
                    }
                }
            )
    except Exception as e:
        total_time = time.time() - start_time
        task_manager.update_task(
            task_id,
            status="error",
            stage="Error",
            progress=0,
            message=f"Unexpected error: {str(e)}",
            error=str(e)
        )
        logger.error(
            f"Unexpected error in background document processing: {str(e)}",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'documents_api',
                    'event': 'background_processing_exception',
                    'task_id': task_id,
                    'error': str(e),
                    'error_type': type(e).__name__,
                    'total_time_ms': round(total_time * 1000, 2)
                }
            },
            exc_info=True
        )
    finally:
        # Clean up the uploaded file
        cleanup_start = time.time()
        if os.path.exists(file_path):
            try:
                os.remove(file_path)
                cleanup_time = time.time() - cleanup_start
                logger.debug(
                    f"Cleaned up uploaded file",
                    extra={
                        'correlation_id': correlation_id,
                        'extra_fields': {
                            'component': 'documents_api',
                            'event': 'file_cleanup',
                            'file_path': file_path,
                            'cleanup_time_ms': round(cleanup_time * 1000, 2)
                        }
                    }
                )
            except Exception as e:
                logger.warning(
                    f"Failed to clean up uploaded file: {str(e)}",
                    extra={
                        'correlation_id': correlation_id,
                        'extra_fields': {
                            'component': 'documents_api',
                            'event': 'file_cleanup_failed',
                            'file_path': file_path,
                            'error': str(e),
                            'error_type': type(e).__name__
                        }
                    }
                )

@router.post("/process")
async def process_document(request: Request, file: UploadFile = File(...), document_id: Optional[str] = Form(None), background_tasks: BackgroundTasks = None):
    """
    Upload and process a document through the complete RAG pipeline.
    Returns a task ID for tracking progress.
    """
    # Generate correlation ID for this operation
    correlation_id = f"process_{uuid.uuid4().hex[:8]}"

    logger.info(
        f"Document processing request received",
        extra={
            'correlation_id': correlation_id,
            'extra_fields': {
                'component': 'documents_api',
                'event': 'process_request_start',
                'filename': file.filename,
                'content_type': file.content_type,
                'document_id': document_id,
                'client_host': request.client.host if request.client else None
            }
        }
    )

    # Validate file type
    allowed_extensions = {".pdf", ".docx", ".txt"}
    file_extension = Path(file.filename).suffix.lower()

    if file_extension not in allowed_extensions:
        logger.warning(
            f"Invalid file type for processing: {file_extension}",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'documents_api',
                    'event': 'process_request_rejected',
                    'reason': 'invalid_file_type',
                    'filename': file.filename,
                    'file_extension': file_extension,
                    'allowed_extensions': list(allowed_extensions)
                }
            }
        )
        raise HTTPException(
            status_code=400,
            detail=f"File type {file_extension} not allowed. Allowed types: {allowed_extensions}"
        )

    # Save the file temporarily
    file_path = UPLOAD_DIR / file.filename
    try:
        save_start = time.time()
        with open(file_path, "wb") as buffer:
            shutil.copyfileobj(file.file, buffer)
        save_time = time.time() - save_start

        logger.debug(
            f"File saved temporarily for processing",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'documents_api',
                    'event': 'file_saved_for_processing',
                    'filename': file.filename,
                    'file_path': str(file_path),
                    'save_time_ms': round(save_time * 1000, 2)
                }
            }
        )
    except Exception as e:
        logger.error(
            f"Could not save file for processing: {str(e)}",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'documents_api',
                    'event': 'process_request_save_failed',
                    'error': str(e),
                    'error_type': type(e).__name__,
                    'filename': file.filename
                }
            },
            exc_info=True
        )
        raise HTTPException(status_code=500, detail=f"Could not save file: {str(e)}")
    finally:
        file.file.close()

    # Create a task for tracking progress
    task_id = task_manager.create_task()
    logger.info(
        f"Created tracking task for document processing",
        extra={
            'correlation_id': correlation_id,
            'extra_fields': {
                'component': 'documents_api',
                'event': 'task_created',
                'task_id': task_id,
                'correlation_id': correlation_id
            }
        }
    )

    # Add the background task
    background_tasks.add_task(process_document_background, str(file_path), task_id, document_id)

    logger.info(
        f"Document processing started in background",
        extra={
            'correlation_id': correlation_id,
            'extra_fields': {
                'component': 'documents_api',
                'event': 'process_request_completed',
                'task_id': task_id,
                'filename': file.filename
            }
        }
    )

    return JSONResponse(
        status_code=200,
        content={
            "task_id": task_id,
            "message": "Document processing started",
            "filename": file.filename
        }
    )


@router.get("/progress/{task_id}")
async def get_processing_progress(task_id: str):
    """
    Get the current progress of a document processing task.
    """
    task = task_manager.get_task(task_id)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")

    task_dict = asdict(task)
    # Convert datetime objects to ISO format strings for JSON serialization
    if task_dict['created_at']:
        task_dict['created_at'] = task_dict['created_at'].isoformat()
    if task_dict['updated_at']:
        task_dict['updated_at'] = task_dict['updated_at'].isoformat()

    return JSONResponse(
        status_code=200,
        content=task_dict
    )

@router.get("/search")
async def search_documents(request: Request, q: str, n_results: int = 5):
    """
    Search for relevant document chunks based on a query.
    """
    # Generate correlation ID for this search operation
    correlation_id = f"search_{uuid.uuid4().hex[:8]}"

    logger.info(
        f"Document search request received",
        extra={
            'correlation_id': correlation_id,
            'extra_fields': {
                'component': 'documents_api',
                'event': 'search_start',
                'query': q,
                'query_length': len(q),
                'n_results': n_results,
                'client_host': request.client.host if request.client else None
            }
        }
    )

    if not q or not q.strip():
        logger.warning(
            f"Empty search query provided",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'documents_api',
                    'event': 'search_rejected',
                    'reason': 'empty_query'
                }
            }
        )
        raise HTTPException(
            status_code=400,
            detail="Search query cannot be empty"
        )

    # Process the search query
    search_start = time.time()
    result = rag_service.search_documents(q.strip(), n_results)
    search_time = time.time() - search_start

    if not result["success"]:
        logger.error(
            f"Document search failed: {result.get('error')}",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'documents_api',
                    'event': 'search_failed',
                    'query': q,
                    'error': result.get('error'),
                    'search_time_ms': round(search_time * 1000, 2)
                }
            }
        )
        raise HTTPException(status_code=500, detail=result["error"])

    # Log successful search
    logger.info(
        f"Document search completed successfully",
        extra={
            'correlation_id': correlation_id,
            'extra_fields': {
                'component': 'documents_api',
                'event': 'search_success',
                'query': q,
                'results_returned': len(result.get('results', [])),
                'search_time_ms': round(search_time * 1000, 2),
                'has_results': len(result.get('results', [])) > 0
            }
        }
    )

    return JSONResponse(
        status_code=200,
        content=result
    )

@router.get("/")
async def list_documents():
    """
    List indexed documents plus any uploaded file that is not indexed yet.
    """
    documents = _load_documents()
    known_names = {d.get("filename") for d in documents}
    for file_path in UPLOAD_DIR.iterdir():
        if not file_path.is_file():
            continue
        if file_path.name == MANIFEST_PATH.name or file_path.name in known_names:
            continue
        documents.append({
            "document_id": None,
            "filename": file_path.name,
            "file_path": str(file_path),
            "size": file_path.stat().st_size,
            "chunks_count": 0,
        })
    return {"documents": documents}

@router.get("/stats")
async def get_collection_stats(request: Request):
    """
    Get statistics about the document collection.
    """
    # Generate correlation ID for this stats operation
    correlation_id = f"stats_{uuid.uuid4().hex[:8]}"

    logger.debug(
        f"Collection stats request received",
        extra={
            'correlation_id': correlation_id,
            'extra_fields': {
                'component': 'documents_api',
                'event': 'stats_request_start',
                'client_host': request.client.host if request.client else None
            }
        }
    )

    result = rag_service.get_collection_stats()
    if not result["success"]:
        logger.error(
            f"Failed to get collection stats: {result.get('error')}",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'documents_api',
                    'event': 'stats_failed',
                    'error': result.get('error')
                }
            }
        )
        raise HTTPException(status_code=500, detail=result["error"])

    logger.debug(
        f"Collection stats retrieved successfully",
        extra={
            'correlation_id': correlation_id,
            'extra_fields': {
                'component': 'documents_api',
                'event': 'stats_success',
                'collection_name': result.get('collection_name', 'unknown'),
                'total_chunks': result.get('total_chunks', 0)
            }
        }
    )

    return JSONResponse(status_code=200, content=result)