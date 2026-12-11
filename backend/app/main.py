from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
import time
import logging
import os
from app.api.documents import router as documents_router
from app.api.transcription import router as transcription_router
from app.api.qa import router as qa_router
from app.api.summary import router as summary_router
from app.api.v1.router import v1_router
from app.database.session import init_db
from app.utils.logging import setup_logging, generate_correlation_id

app = FastAPI(
    title="Meeting Copilot API",
    description="Backend for Meeting Copilot - Personalized AI Meeting Assistant",
    version="0.1.0"
)

# Setup logging
setup_logging()
logger = logging.getLogger("app.main")

# Restrict CORS to local React frontend and Chrome Extension origins by default
_cors_origins_env = os.getenv(
    "CORS_ALLOW_ORIGINS",
    "http://localhost:3000,http://127.0.0.1:3000",
).strip()
_cors_origins = ["*"] if _cors_origins_env == "*" else [
    origin.strip() for origin in _cors_origins_env.split(",") if origin.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_origin_regex=r"^chrome-extension://.*$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Request logging middleware
@app.middleware("http")
async def log_requests(request: Request, call_next):
    # Generate correlation ID for this request
    correlation_id = generate_correlation_id()

    # Add correlation ID to request state for use in endpoints
    request.state.correlation_id = correlation_id

    # Log request start
    start_time = time.time()
    logger.info(
        f"Request started: {request.method} {request.url.path}",
        extra={
            'correlation_id': correlation_id,
            'extra_fields': {
                'component': 'request',
                'method': request.method,
                'path': request.url.path,
                'query_params': str(request.query_params),
                'client_host': request.client.host if request.client else None
            }
        }
    )

    # Process request
    try:
        response: Response = await call_next(request)
        process_time = time.time() - start_time

        # Log request completion
        logger.info(
            f"Request completed: {request.method} {request.url.path} - {response.status_code}",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'request',
                    'method': request.method,
                    'path': request.url.path,
                    'status_code': response.status_code,
                    'process_time_ms': round(process_time * 1000, 2)
                }
            }
        )

        # Add correlation ID to response headers for client-side tracking
        response.headers["X-Correlation-ID"] = correlation_id
        return response

    except Exception as e:
        process_time = time.time() - start_time
        logger.error(
            f"Request failed: {request.method} {request.url.path} - {str(e)}",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'request',
                    'method': request.method,
                    'path': request.url.path,
                    'process_time_ms': round(process_time * 1000, 2),
                    'error': str(e),
                    'error_type': type(e).__name__
                }
            },
            exc_info=True
        )
        raise

# Include routers (versioned v1 primary + legacy aliases)
app.include_router(v1_router)
app.include_router(documents_router, prefix="/api/documents", tags=["documents-legacy"], deprecated=True)
app.include_router(transcription_router, prefix="/api/transcription", tags=["transcription"])
app.include_router(qa_router, prefix="/api/qa", tags=["qa"])
app.include_router(summary_router, prefix="/api/summary", tags=["summary"])


@app.on_event("startup")
async def startup_event():
    """Log application startup, validate model IDs, and initialize services."""
    from app.core.config import get_settings
    get_settings().validate_model_ids()
    init_db()
    logger.info(
        "Application startup initiated",
        extra={
            'extra_fields': {
                'component': 'startup',
                'event': 'startup_initiated'
            }
        }
    )

    # Initialize and log status of core services
    try:
        # Import services here to avoid circular imports
        from app.services.llm_gateway import llm_gateway
        from app.services.vector_store import vector_store
        from app.services.rag_service import rag_service
        from app.services.qa_service import qa_service
        from app.services.meeting_summary_service import meeting_summary_service
        from app.services.stt_service import stt_service

        # Log LLM Gateway status
        logger.info(
            "LLM Gateway initialized",
            extra={
                'extra_fields': {
                    'component': 'llm_gateway',
                    'model': llm_gateway.model,
                    'base_url': llm_gateway.base_url,
                    'status': 'initialized'
                }
            }
        )

        # Log Vector Store status
        stats = vector_store.get_collection_stats()
        logger.info(
            "Vector Store initialized",
            extra={
                'extra_fields': {
                    'component': 'vector_store',
                    'collection_name': stats.get('collection_name', 'unknown'),
                    'document_count': stats.get('document_count', 0),
                    'status': 'initialized'
                }
            }
        )

        # Log RAG Service status
        logger.info(
            "RAG Service initialized",
            extra={
                'extra_fields': {
                    'component': 'rag_service',
                    'status': 'initialized'
                }
            }
        )

        # Log QA Service status
        logger.info(
            "QA Service initialized",
            extra={
                'extra_fields': {
                    'component': 'qa_service',
                    'status': 'initialized'
                }
            }
        )

        # Log Meeting Summary Service status
        logger.info(
            "Meeting Summary Service initialized",
            extra={
                'extra_fields': {
                    'component': 'meeting_summary_service',
                    'status': 'initialized'
                }
            }
        )

        # Log STT Service status
        logger.info(
            "STT Service initialized",
            extra={
                'extra_fields': {
                    'component': 'stt_service',
                    'asr_model': stt_service.asr_model_name,
                    'device': stt_service.device,
                    'status': 'initialized'
                }
            }
        )

        logger.info(
            "All services initialized successfully",
            extra={
                'extra_fields': {
                    'component': 'startup',
                    'event': 'services_initialized',
                    'status': 'success'
                }
            }
        )

    except Exception as e:
        logger.error(
            f"Failed to initialize services: {str(e)}",
            extra={
                'extra_fields': {
                    'component': 'startup',
                    'event': 'services_initialization_failed',
                    'error': str(e),
                    'error_type': type(e).__name__
                }
            },
            exc_info=True
        )
        # Don't raise - allow app to start even if some services fail

    logger.info(
        "Application startup completed",
        extra={
            'extra_fields': {
                'component': 'startup',
                'event': 'startup_completed',
                'status': 'ready'
            }
        }
    )


@app.on_event("shutdown")
async def shutdown_event():
    """Log application shutdown."""
    logger.info(
        "Application shutdown initiated",
        extra={
            'extra_fields': {
                'component': 'shutdown',
                'event': 'shutdown_initiated'
            }
        }
    )

    logger.info(
        "Application shutdown completed",
        extra={
            'extra_fields': {
                'component': 'shutdown',
                'event': 'shutdown_completed'
            }
        }
    )


@app.get("/")
async def root():
    return {"message": "Meeting Copilot API is running"}


@app.get("/health")
async def health_check(request: Request):
    correlation_id = getattr(request.state, 'correlation_id', generate_correlation_id())
    logger.info(
        "Health check requested",
        extra={
            'correlation_id': correlation_id,
            'extra_fields': {
                'component': 'health_check',
                'endpoint': '/health'
            }
        }
    )

    # Check health of core services
    health_status = {
        "status": "healthy",
        "timestamp": time.time(),
        "services": {}
    }

    try:
        from app.core.config import get_settings
        from app.services.llm_gateway import llm_gateway
        from app.services.vector_store import vector_store

        settings = get_settings()

        # Check LLM Gateway (Gemini 3.5 Flash Lite)
        try:
            gemini_status = "ready" if settings.GEMINI_API_KEY else "not_configured"
            health_status["services"]["llm_gateway"] = {
                "status": "healthy" if settings.GEMINI_API_KEY else "not_configured",
                "state": gemini_status,
                "model": llm_gateway.model,
            }
        except Exception as e:
            health_status["services"]["llm_gateway"] = {
                "status": "unhealthy",
                "state": "error",
                "error": str(e),
            }
            health_status["status"] = "degraded"

        # LiveKit & Sarvam configuration state
        lk_ready = bool(settings.LIVEKIT_URL and settings.LIVEKIT_API_KEY and settings.LIVEKIT_API_SECRET)
        health_status["services"]["livekit"] = {
            "state": "configured" if lk_ready else "not_configured",
            "url": settings.LIVEKIT_URL if lk_ready else "",
        }
        health_status["services"]["sarvam"] = {
            "state": "configured" if settings.SARVAM_API_KEY else "not_configured",
            "model": settings.SARVAM_STT_MODEL,
        }

        # Check Vector Store
        try:
            stats = vector_store.get_collection_stats()
            health_status["services"]["vector_store"] = {
                "status": "healthy",
                "document_count": stats.get('document_count', 0),
                "collection_name": stats.get('collection_name', 'unknown')
            }
        except Exception as e:
            health_status["services"]["vector_store"] = {
                "status": "unhealthy",
                "error": str(e)
            }
            health_status["status"] = "degraded"

    except Exception as e:
        logger.error(
            f"Health check failed: {str(e)}",
            extra={
                'correlation_id': correlation_id,
                'extra_fields': {
                    'component': 'health_check',
                    'error': str(e)
                }
            },
            exc_info=True
        )
        health_status["status"] = "unhealthy"
        health_status["error"] = str(e)

    return health_status