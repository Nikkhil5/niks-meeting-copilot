import time
import logging
from sentence_transformers import SentenceTransformer
from typing import List, Union

logger = logging.getLogger(__name__)

class EmbeddingService:
    def __init__(self, model_name: str = "paraphrase-MiniLM-L3-v2"):
        """
        Initialize the embedding service with a sentence transformer model.

        Args:
            model_name: Name of the sentence transformer model to use
                       Default is "paraphrase-MiniLM-L3-v2" which is faster and still effective for general purpose
        """
        self.model_name = model_name
        self.model = None
        self._load_model()

    def _load_model(self):
        """Load the sentence transformer model."""
        try:
            load_start = time.time()
            logger.info(
                f"Loading embedding model '{self.model_name}'",
                extra={'extra_fields': {
                    'component': 'embedding_service', 'event': 'model_load_start',
                    'model_name': self.model_name
                }}
            )
            self.model = SentenceTransformer(self.model_name)
            load_time = time.time() - load_start
            logger.info(
                f"[PERF] Embedding model loaded: {load_time:.2f}s",
                extra={'extra_fields': {
                    'component': 'embedding_service', 'event': 'model_load_complete',
                    'model_name': self.model_name,
                    'load_time_ms': round(load_time * 1000, 2)
                }}
            )
        except Exception as e:
            logger.error(
                f"Error loading sentence transformer model '{self.model_name}': {str(e)}",
                extra={'extra_fields': {
                    'component': 'embedding_service', 'event': 'model_load_error',
                    'model_name': self.model_name, 'error': str(e)
                }},
                exc_info=True
            )
            raise Exception(f"Error loading sentence transformer model '{self.model_name}': {str(e)}")

    def generate_embeddings(self, texts: Union[str, List[str]]) -> List[List[float]]:
        """
        Generate embeddings for the given text(s).

        Args:
            texts: A single string or list of strings to embed

        Returns:
            List of embeddings (each embedding is a list of floats)
        """
        if self.model is None:
            self._load_model()

        # Handle single string input
        if isinstance(texts, str):
            texts = [texts]

        # Generate embeddings
        embed_start = time.time()
        embeddings = self.model.encode(texts)
        embed_time = time.time() - embed_start
        logger.info(
            f"[PERF] Generated {len(texts)} embedding(s): {embed_time:.2f}s",
            extra={'extra_fields': {
                'component': 'embedding_service', 'event': 'embeddings_generated',
                'model_name': self.model_name,
                'input_count': len(texts),
                'embed_time_ms': round(embed_time * 1000, 2)
            }}
        )

        # Convert numpy arrays to lists for JSON serialization
        return embeddings.tolist()

    def generate_embedding(self, text: str) -> List[float]:
        """
        Generate embedding for a single text string.

        Args:
            text: String to embed

        Returns:
            Embedding as a list of floats
        """
        embeddings = self.generate_embeddings([text])
        return embeddings[0]

# Create a singleton instance for use throughout the application
embedding_service = EmbeddingService()
