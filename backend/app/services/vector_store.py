import chromadb
from app.services.embedding_service import embedding_service
from typing import List, Dict, Any, Optional
import uuid
import time
import logging
from pathlib import Path

logger = logging.getLogger(__name__)


class _FastEmbedChromaFunction:
    """ChromaDB-compatible callable backed by lightweight ONNX FastEmbed."""

    def __call__(self, input: List[str]) -> List[List[float]]:
        return embedding_service.generate_embeddings(input)


class VectorStore:
    def __init__(self, persist_directory: str = "./chroma_db"):
        """
        Initialize the ChromaDB vector store.

        Args:
            persist_directory: Directory to persist the ChromaDB database
        """
        self.persist_directory = persist_directory
        # Ensure the directory exists
        Path(self.persist_directory).mkdir(parents=True, exist_ok=True)

        # Initialize ChromaDB persistent client
        self.client = chromadb.PersistentClient(path=self.persist_directory)

        # Use lightweight ONNX FastEmbed model (384-dim) for embeddings
        self.embedding_function = _FastEmbedChromaFunction()

        # Get or create the collection for document chunks
        self.collection_name = "meeting_copilot_documents"
        try:
            self.collection = self.client.get_collection(name=self.collection_name)
            logger.info(
                f"Connected to existing ChromaDB collection: {self.collection_name}",
                extra={
                    'extra_fields': {
                        'component': 'vector_store',
                        'event': 'collection_connected',
                        'collection_name': self.collection_name,
                        'persist_directory': self.persist_directory
                    }
                }
            )
        except:
            self.collection = self.client.create_collection(
                name=self.collection_name,
                embedding_function=self.embedding_function
            )
            logger.info(
                f"Created new ChromaDB collection: {self.collection_name}",
                extra={
                    'extra_fields': {
                        'component': 'vector_store',
                        'event': 'collection_created',
                        'collection_name': self.collection_name,
                        'persist_directory': self.persist_directory,
                        'embedding_model': 'paraphrase-MiniLM-L3-v2'
                    }
                }
            )

    def add_document_chunks(self, chunks: List[str], metadata: Dict[str, Any] = None, embeddings: Optional[List[List[float]]] = None) -> List[str]:
        """
        Add document chunks to the vector store with their embeddings.

        Args:
            chunks: List of text chunks to store
            metadata: Optional metadata to associate with each chunk
            embeddings: Optional precomputed embeddings for the chunks. If provided, these will be used instead of generating embeddings.

        Returns:
            List of IDs for the stored chunks
        """
        if not chunks:
            logger.debug(
                "No chunks provided to add to vector store",
                extra={
                    'extra_fields': {
                        'component': 'vector_store',
                        'event': 'add_chunks_skipped',
                        'reason': 'no_chunks_provided'
                    }
                }
            )
            return []

        start_time = time.time()
        logger.info(
            f"Adding {len(chunks)} chunks to vector store",
            extra={
                'extra_fields': {
                    'component': 'vector_store',
                    'event': 'add_chunks_start',
                    'chunk_count': len(chunks),
                    'metadata_keys': list(metadata.keys()) if metadata else [],
                    'has_precomputed_embeddings': embeddings is not None
                }
            }
        )

        # Generate IDs for the chunks
        chunk_ids = [str(uuid.uuid4()) for _ in chunks]

        # Prepare metadata for each chunk
        if metadata is None:
            metadata = {}

        # Create metadata list for each chunk
        metadatas = []
        total_chunk_chars = 0
        for i, chunk in enumerate(chunks):
            chunk_metadata = metadata.copy()
            chunk_metadata["chunk_index"] = i
            chunk_size = len(chunk)
            chunk_metadata["chunk_size"] = chunk_size
            metadatas.append(chunk_metadata)
            total_chunk_chars += chunk_size

        # If embeddings are not provided, generate them using the embedding function
        if embeddings is None:
            logger.debug(
                "Generating embeddings for chunks",
                extra={
                    'extra_fields': {
                        'component': 'vector_store',
                        'event': 'embedding_generation_start',
                        'chunk_count': len(chunks),
                        'embedding_model': 'paraphrase-MiniLM-L3-v2'
                    }
                }
            )
            embed_start = time.time()
            embeddings = self.embedding_function(chunks)
            embed_time = time.time() - embed_start
            logger.info(
                f"[PERF] Embedding generation: {embed_time:.3f}s",
                extra={
                    'extra_fields': {
                        'component': 'vector_store',
                        'event': 'embedding_generation_complete',
                        'embedding_time_ms': round(embed_time * 1000, 2),
                        'embedding_dimensions': len(embeddings[0]) if embeddings else 0,
                        'chunk_count': len(chunks)
                    }
                }
            )

        # Add to ChromaDB collection
        try:
            db_start = time.time()
            self.collection.add(
                documents=chunks,
                embeddings=embeddings,
                metadatas=metadatas,
                ids=chunk_ids
            )
            db_time = time.time() - db_start

            total_time = time.time() - start_time
            logger.info(
                f"Successfully added {len(chunks)} chunks to vector store",
                extra={
                    'extra_fields': {
                        'component': 'vector_store',
                        'event': 'add_chunks_success',
                        'chunk_count': len(chunks),
                        'total_chunk_characters': total_chunk_chars,
                        'average_chunk_size': round(total_chunk_chars / len(chunks), 2) if chunks else 0,
                        'database_time_ms': round(db_time * 1000, 2),
                        'total_time_ms': round(total_time * 1000, 2),
                        'embedding_time_ms': round(embed_time * 1000, 2) if 'embed_time' in locals() else 0
                    }
                }
            )
        except Exception as e:
            total_time = time.time() - start_time
            logger.error(
                f"Failed to add chunks to vector store: {str(e)}",
                extra={
                    'extra_fields': {
                        'component': 'vector_store',
                        'event': 'add_chunks_failed',
                        'error': str(e),
                        'error_type': type(e).__name__,
                        'chunk_count': len(chunks),
                        'total_time_ms': round(total_time * 1000, 2)
                    }
                },
                exc_info=True
            )
            raise

        return chunk_ids

    def search_similar_chunks(self, query_text: str, n_results: int = 5) -> Dict[str, Any]:
        """
        Search for chunks similar to the query text.

        Args:
            query_text: The text to search for
            n_results: Number of results to return (default: 5)

        Returns:
            Dictionary containing the search results
        """
        if not query_text or not query_text.strip():
            logger.debug(
                "Empty query provided for vector search",
                extra={
                    'extra_fields': {
                        'component': 'vector_store',
                        'event': 'search_skipped',
                        'reason': 'empty_query'
                    }
                }
            )
            # Return empty results in the expected format
            return {
                'documents': [[]],
                'metadatas': [[]],
                'distances': [[]]
            }

        start_time = time.time()
        logger.info(
            f"Searching vector store for similar chunks",
            extra={
                'extra_fields': {
                    'component': 'vector_store',
                    'event': 'search_start',
                    'query_length': len(query_text),
                    'n_results': n_results,
                    'query_preview': query_text[:100] + "..." if len(query_text) > 100 else query_text
                }
            }
        )

        try:
            # Generate query embedding for logging purposes
            embed_start = time.time()
            query_embedding = self.embedding_function([query_text])[0]
            embed_time = time.time() - embed_start

            # Perform the search
            db_start = time.time()
            results = self.collection.query(
                query_embeddings=[query_embedding],
                n_results=n_results
            )
            db_time = time.time() - db_start

            total_time = time.time() - start_time

            # Log search results
            result_count = len(results['documents'][0]) if results['documents'] and results['documents'][0] else 0
            logger.info(
                f"Vector search completed: {result_count} results found",
                extra={
                    'extra_fields': {
                        'component': 'vector_store',
                        'event': 'search_success',
                        'query_length': len(query_text),
                        'n_results': n_results,
                        'results_returned': result_count,
                        'query_embedding_dimensions': len(query_embedding),
                        'embedding_time_ms': round(embed_time * 1000, 2),
                        'database_time_ms': round(db_time * 1000, 2),
                        'total_time_ms': round(total_time * 1000, 2)
                    }
                }
            )

            # Log details about the results (without sensitive data)
            if results['documents'] and results['documents'][0]:
                for i, (doc, metadata, distance) in enumerate(zip(
                    results['documents'][0][:3],  # Only log first 3 results to avoid too much noise
                    results['metadatas'][0][:3] if results['metadatas'] and results['metadatas'][0] else [],
                    results['distances'][0][:3] if results['distances'] and results['distances'][0] else []
                )):
                    logger.debug(
                        f"Search result {i+1}: similarity={1-distance:.3f}, chunk_size={len(doc) if doc else 0}",
                        extra={
                            'extra_fields': {
                                'component': 'vector_store',
                                'event': 'search_result_detail',
                                'result_rank': i+1,
                                'similarity_score': round(1 - distance, 3),
                                'distance': round(distance, 3),
                                'chunk_size': len(doc) if doc else 0,
                                'document_id': metadata.get('document_id', 'unknown') if metadata else 'unknown',
                                'chunk_index': metadata.get('chunk_index', -1) if metadata else -1
                            }
                        }
                    )

            return results

        except Exception as e:
            total_time = time.time() - start_time
            logger.error(
                f"Vector search failed: {str(e)}",
                extra={
                    'extra_fields': {
                        'component': 'vector_store',
                        'event': 'search_failed',
                        'error': str(e),
                        'error_type': type(e).__name__,
                        'query_length': len(query_text),
                        'n_results': n_results,
                        'total_time_ms': round(total_time * 1000, 2)
                    }
                },
                exc_info=True
            )
            # Return empty results in the expected format
            return {
                'documents': [[]],
                'metadatas': [[]],
                'distances': [[]]
            }

    def delete_document_chunks(self, document_id: Optional[str] = None, file_name: Optional[str] = None) -> bool:
        """Remove stored chunks for a document so a re-upload replaces old content."""
        if not document_id and not file_name:
            return False
        try:
            if document_id:
                self.collection.delete(where={"document_id": document_id})
            elif file_name:
                self.collection.delete(where={"file_name": file_name})
            return True
        except Exception as e:
            logger.warning(
                f"Could not delete chunks for document: {str(e)}",
                extra={
                    'extra_fields': {
                        'component': 'vector_store',
                        'event': 'delete_chunks_failed',
                        'document_id': document_id,
                        'file_name': file_name,
                        'error': str(e)
                    }
                }
            )
            return False

    def get_collection_stats(self) -> Dict[str, Any]:
        """
        Get statistics about the collection.

        Returns:
            Dictionary with collection statistics
        """
        try:
            start_time = time.time()
            count = self.collection.count()
            query_time = time.time() - start_time

            logger.debug(
                f"Retrieved collection stats: {count} chunks",
                extra={
                    'extra_fields': {
                        'component': 'vector_store',
                        'event': 'collection_stats_retrieved',
                        'collection_name': self.collection_name,
                        'total_chunks': count,
                        'persist_directory': self.persist_directory,
                        'query_time_ms': round(query_time * 1000, 2)
                    }
                }
            )

            return {
                "collection_name": self.collection_name,
                "total_chunks": count,
                "persist_directory": self.persist_directory
            }
        except Exception as e:
            logger.error(
                f"Failed to get collection stats: {str(e)}",
                extra={
                    'extra_fields': {
                        'component': 'vector_store',
                        'event': 'collection_stats_failed',
                        'error': str(e),
                        'error_type': type(e).__name__,
                        'collection_name': self.collection_name,
                        'persist_directory': self.persist_directory
                    }
                },
                exc_info=True
            )
            # Return default stats on error
            return {
                "collection_name": self.collection_name,
                "total_chunks": 0,
                "persist_directory": self.persist_directory
            }

    def delete_collection(self):
        """Delete the entire collection."""
        try:
            start_time = time.time()
            logger.info(
                f"Deleting ChromaDB collection: {self.collection_name}",
                extra={
                    'component': 'vector_store',
                    'event': 'collection_delete_start',
                    'collection_name': self.collection_name,
                    'persist_directory': self.persist_directory
                }
            )

            self.client.delete_collection(name=self.collection_name)

            # Recreate the collection with the same embedding function
            self.collection = self.client.create_collection(
                name=self.collection_name,
                embedding_function=self.embedding_function
            )

            delete_time = time.time() - start_time
            logger.info(
                f"Successfully deleted and recreated collection: {self.collection_name}",
                extra={
                    'extra_fields': {
                        'component': 'vector_store',
                        'event': 'collection_delete_success',
                        'collection_name': self.collection_name,
                        'persist_directory': self.persist_directory,
                        'delete_time_ms': round(delete_time * 1000, 2),
                        'embedding_model': 'paraphrase-MiniLM-L3-v2'
                    }
                }
            )
        except Exception as e:
            logger.error(
                f"Failed to delete collection: {str(e)}",
                extra={
                    'extra_fields': {
                        'component': 'vector_store',
                        'event': 'collection_delete_failed',
                        'error': str(e),
                        'error_type': type(e).__name__,
                        'collection_name': self.collection_name,
                        'persist_directory': self.persist_directory
                    }
                },
                exc_info=True
            )
            raise

# Create a singleton instance for use throughout the application
from app.core.config import get_settings

vector_store = VectorStore(get_settings().CHROMA_PERSIST_DIRECTORY)