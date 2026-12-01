import logging
from typing import List

logger = logging.getLogger(__name__)

def chunk_text(text: str, chunk_size: int = 500, overlap: int = 50) -> List[str]:
    """
    Split text into chunks with specified size and overlap.

    Args:
        text: The text to chunk
        chunk_size: Maximum size of each chunk in characters (default: 500)
        overlap: Number of characters to overlap between chunks (default: 50)

    Returns:
        List of text chunks
    """
    if not text or not text.strip():
        return []

    # Clean the text - remove extra whitespace
    text = " ".join(text.split())

    if len(text) <= chunk_size:
        return [text]

    chunks = []
    start = 0

    while start < len(text):
        # Calculate end position
        end = start + chunk_size

        # If we're at the end of the text, just take what's left
        if end >= len(text):
            chunks.append(text[start:])
            break

        # Otherwise, take the chunk
        chunk = text[start:end]
        chunks.append(chunk)

        # Move start position for next chunk (accounting for overlap)
        start = end - overlap

        # Ensure we don't get stuck in an infinite loop
        if start >= len(text) - overlap:
            break

    return chunks

def chunk_document_text(text: str) -> List[str]:
    """
    Chunk document text using the default parameters from the README:
    Chunk Size: ~500 characters
    Overlap:    ~50 characters
    """
    chunks = chunk_text(text, chunk_size=500, overlap=50)
    logger.info(
        "Document chunked",
        extra={'extra_fields': {
            'component': 'chunker', 'event': 'chunk_document',
            'input_chars': len(text) if text else 0,
            'chunk_count': len(chunks),
            'chunk_size': 500, 'overlap': 50
        }}
    )
    return chunks
