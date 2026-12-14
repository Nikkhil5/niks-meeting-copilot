import time
import logging
import os
from typing import List, Union
from fastembed import TextEmbedding

logger = logging.getLogger(__name__)

DEFAULT_FASTEMBED_MODEL = os.getenv(
    "FASTEMBED_MODEL",
    "sentence-transformers/all-MiniLM-L6-v2",
)


class EmbeddingService:
    def __init__(self, model_name: str = DEFAULT_FASTEMBED_MODEL):
        """
        Initialize the embedding service with a lightweight ONNX FastEmbed model (384-dim).
        """
        self.model_name = model_name
        self.model = None
        self._load_model()

    def _load_model(self):
        """Load the ONNX FastEmbed model."""
        try:
            load_start = time.time()
            logger.info(
                f"Loading FastEmbed ONNX model '{self.model_name}'",
                extra={'extra_fields': {
                    'component': 'embedding_service', 'event': 'model_load_start',
                    'model_name': self.model_name
                }}
            )
            self.model = TextEmbedding(model_name=self.model_name)
            load_time = time.time() - load_start
            logger.info(
                f"[PERF] FastEmbed model loaded: {load_time:.2f}s",
                extra={'extra_fields': {
                    'component': 'embedding_service', 'event': 'model_load_complete',
                    'model_name': self.model_name,
                    'load_time_ms': round(load_time * 1000, 2)
                }}
            )
        except Exception as e:
            logger.error(
                f"Error loading FastEmbed model '{self.model_name}': {str(e)}",
                extra={'extra_fields': {
                    'component': 'embedding_service', 'event': 'model_load_error',
                    'model_name': self.model_name, 'error': str(e)
                }},
                exc_info=True
            )
            raise Exception(f"Error loading FastEmbed model '{self.model_name}': {str(e)}")

    def generate_embeddings(self, texts: Union[str, List[str]]) -> List[List[float]]:
        """
        Generate embeddings for the given text(s) using ONNX Runtime.
        """
        if self.model is None:
            self._load_model()

        if isinstance(texts, str):
            texts = [texts]

        embed_start = time.time()
        embeddings = [vec.tolist() for vec in self.model.embed(texts)]
        embed_time = time.time() - embed_start
        logger.info(
            f"[PERF] Generated {len(texts)} FastEmbed embedding(s): {embed_time:.2f}s",
            extra={'extra_fields': {
                'component': 'embedding_service', 'event': 'embeddings_generated',
                'model_name': self.model_name,
                'input_count': len(texts),
                'embed_time_ms': round(embed_time * 1000, 2)
            }}
        )
        return embeddings

    def generate_embedding(self, text: str) -> List[float]:
        """Generate embedding for a single text string."""
        embeddings = self.generate_embeddings([text])
        return embeddings[0]


# Create a singleton instance for use throughout the application
embedding_service = EmbeddingService()
