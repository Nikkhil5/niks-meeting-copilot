import logging
import sys
import uuid
from datetime import datetime
import json


class CorrelationIdFilter(logging.Filter):
    """Filter to add correlation ID to log records."""

    def filter(self, record):
        if not hasattr(record, 'correlation_id'):
            record.correlation_id = getattr(record, 'correlation_id', 'NO_ID')
        return True


class StructuredFormatter(logging.Formatter):
    """Custom formatter for structured logging."""

    def format(self, record):
        # Get basic log record attributes
        log_entry = {
            'timestamp': datetime.utcnow().isoformat() + 'Z',
            'level': record.levelname,
            'logger': record.name,
            'message': record.getMessage(),
            'correlation_id': getattr(record, 'correlation_id', 'NO_ID'),
            'module': record.module,
            'function': record.funcName,
            'line': record.lineno
        }

        # Add any extra attributes from the record
        if hasattr(record, 'extra_fields'):
            log_entry.update(record.extra_fields)

        # Add exception info if present
        if record.exc_info:
            log_entry['exception'] = self.formatException(record.exc_info)

        return json.dumps(log_entry, ensure_ascii=False)


def setup_logging(log_level: str = "INFO") -> None:
    """Setup application-wide logging configuration."""

    # Remove any existing handlers
    root_logger = logging.getLogger()
    for handler in root_logger.handlers[:]:
        root_logger.removeHandler(handler)

    # Create console handler with structured formatting
    console_handler = logging.StreamHandler(sys.stdout)
    console_handler.setFormatter(StructuredFormatter())

    # Add correlation ID filter
    correlation_filter = CorrelationIdFilter()
    console_handler.addFilter(correlation_filter)

    # Configure root logger
    root_logger.setLevel(getattr(logging, log_level.upper()))
    root_logger.addHandler(console_handler)
    root_logger.propagate = False

    # Configure specific loggers to reduce noise
    logging.getLogger("uvicorn").setLevel(logging.WARNING)
    logging.getLogger("uvicorn.access").setLevel(logging.WARNING)
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("httpcore").setLevel(logging.WARNING)

    # Log startup banner
    logger = logging.getLogger("app.startup")
    logger.info(
        "Meeting Copilot Backend Starting",
        extra={
            'extra_fields': {
                'component': 'startup',
                'version': '0.1.0',
                'environment': 'development'
            }
        }
    )


def get_logger(name: str) -> logging.Logger:
    """Get a logger with the specified name."""
    return logging.getLogger(name)


def generate_correlation_id() -> str:
    """Generate a unique correlation ID for request tracing."""
    return str(uuid.uuid4())


def log_with_correlation(logger: logging.Logger, level: str, message: str, correlation_id: str = None, **kwargs):
    """Log a message with correlation ID and optional extra fields."""
    if correlation_id is None:
        correlation_id = generate_correlation_id()

    extra = {
        'correlation_id': correlation_id,
        'extra_fields': kwargs
    }

    log_func = getattr(logger, level.lower())
    log_func(message, extra=extra)

    return correlation_id