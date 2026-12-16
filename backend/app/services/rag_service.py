import time
import logging
from typing import Dict, Any
import os
from .text_extractor import extract_text
from .chunker import chunk_document_text
from .vector_store import vector_store

logger = logging.getLogger(__name__)

class RAGService:
    def __init__(self):
        """Initialize the RAG service."""
        self.vector_store = vector_store

    def process_document(self, file_path: str, document_id: str = None, progress_callback=None) -> Dict[str, Any]:
        """
        Process a document through the complete RAG pipeline:
        1. Extract text from the document
        2. Chunk the text
        3. Store chunks in vector database

        Args:
            file_path: Path to the document file
            document_id: Optional identifier for the document
            progress_callback: Optional function(stage: str, progress: int, message: str) to report progress

        Returns:
            Dictionary with processing results
        """
        correlation_id = None
        try:
            if document_id is None:
                import uuid
                document_id = str(uuid.uuid4())

            # Generate correlation ID for this document processing operation
            correlation_id = f"doc_{document_id}"

            def _progress(stage: str, progress: int, message: str):
                if progress_callback:
                    progress_callback(stage, progress, message)
                # Log progress updates
                logger.info(
                    f"Document processing progress: {message}",
                    extra={
                        'correlation_id': correlation_id,
                        'extra_fields': {
                            'component': 'rag_service',
                            'event': 'progress_update',
                            'document_id': document_id,
                            'stage': stage,
                            'progress_percent': progress,
                            'message': message
                        }
                    }
                )

            overall_start = time.time()
            logger.info(
                f"Starting document processing pipeline",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'rag_service',
                        'event': 'process_start',
                        'document_id': document_id,
                        'file_path': file_path
                    }
                }
            )

            # Step 1: Extract text from document
            _progress("Extracting text", 10, "Starting text extraction...")
            extract_start = time.time()
            text = extract_text(file_path)
            extract_time = time.time() - extract_start
            logger.info(
                f"[PERF] Text extraction: {extract_time:.2f}s",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'rag_service',
                        'event': 'text_extraction_complete',
                        'document_id': document_id,
                        'text_length': len(text),
                        'extract_time_ms': round(extract_time * 1000, 2)
                    }
                }
            )
            _progress("Extracting text", 30, f"Extracted {len(text)} characters")

            if not text or not text.strip():
                logger.warning(
                    f"No text could be extracted from document",
                    extra={
                        'correlation_id': correlation_id,
                        'extra_fields': {
                            'component': 'rag_service',
                            'event': 'text_extraction_failed',
                            'document_id': document_id,
                            'file_path': file_path,
                            'error': 'No text extracted'
                        }
                    }
                )
                return {
                    "success": False,
                    "error": "No text could be extracted from the document",
                    "document_id": document_id
                }

            # Step 2: Chunk the text
            _progress("Chunking text", 40, "Starting chunking...")
            chunk_start = time.time()
            chunks = chunk_document_text(text)
            chunk_time = time.time() - chunk_start
            logger.info(
                f"[PERF] Chunking: {chunk_time:.2f}s",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'rag_service',
                        'event': 'chunking_complete',
                        'document_id': document_id,
                        'num_chunks': len(chunks),
                        'chunk_time_ms': round(chunk_time * 1000, 2),
                        'average_chunk_size': round(sum(len(c) for c in chunks) / len(chunks), 2) if chunks else 0
                    }
                }
            )
            _progress("Chunking text", 60, f"Created {len(chunks)} chunks")

            if not chunks:
                logger.warning(
                    f"No chunks could be created from document",
                    extra={
                        'correlation_id': correlation_id,
                        'extra_fields': {
                            'component': 'rag_service',
                            'event': 'chunking_failed',
                            'document_id': document_id,
                            'error': 'No chunks created'
                        }
                    }
                )
                return {
                    "success": False,
                    "error": "No chunks could be created from the document",
                    "document_id": document_id
                }

            # Step 3: Prepare metadata
            _progress("Preparing metadata", 70, "Preparing metadata...")
            metadata_start = time.time()
            metadata = {
                "document_id": document_id,
                "file_path": file_path,
                "file_name": os.path.basename(file_path),
                "total_chunks": len(chunks),
                "original_text_length": len(text)
            }
            metadata_time = time.time() - metadata_start
            logger.info(
                f"[PERF] Metadata preparation: {metadata_time:.2f}s",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'rag_service',
                        'event': 'metadata_prepared',
                        'document_id': document_id,
                        'metadata_time_ms': round(metadata_time * 1000, 2),
                        'file_name': os.path.basename(file_path),
                        'total_chunks': len(chunks),
                        'original_text_length': len(text)
                    }
                }
            )
            _progress("Preparing metadata", 80, "Metadata prepared")

            # Step 4: Add chunks to vector store. A file with the same name is
            # treated as a new version, so its previous chunks are removed first.
            _progress("Adding chunks to vector store", 85, "Adding chunks to vector store...")
            file_name = os.path.basename(file_path)
            self.vector_store.delete_document_chunks(file_name=file_name)
            vector_start = time.time()
            chunk_ids = self.vector_store.add_document_chunks(chunks, metadata)
            vector_time = time.time() - vector_start
            logger.info(
                f"[PERF] ChromaDB insertion (including embeddings): {vector_time:.2f}s",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'rag_service',
                        'event': 'vector_storage_complete',
                        'document_id': document_id,
                        'vector_time_ms': round(vector_time * 1000, 2),
                        'chunks_stored': len(chunk_ids),
                        'storage_success_rate': len(chunk_ids) / len(chunks) if chunks else 0
                    }
                }
            )
            _progress("Adding chunks to vector store", 100, f"Stored {len(chunk_ids)} chunks")

            total_time = time.time() - overall_start
            logger.info(
                f"[PERF] Total processing time: {total_time:.2f}s",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'rag_service',
                        'event': 'process_complete',
                        'document_id': document_id,
                        'total_time_ms': round(total_time * 1000, 2),
                        'success': True,
                        'chunks_processed': len(chunks),
                        'chunks_stored': len(chunk_ids)
                    }
                }
            )

            return {
                "success": True,
                "document_id": document_id,
                "text_length": len(text),
                "num_chunks": len(chunks),
                "chunk_ids": chunk_ids,
                "message": f"Document processed successfully: {len(chunks)} chunks created and stored"
            }

        except Exception as e:
            total_time = time.time() - overall_start if 'overall_start' in locals() else 0
            logger.error(
                f"Error processing document: {str(e)}",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'rag_service',
                        'event': 'process_failed',
                        'document_id': document_id if 'document_id' in locals() else 'unknown',
                        'error': str(e),
                        'error_type': type(e).__name__,
                        'file_path': file_path,
                        'total_time_ms': round(total_time * 1000, 2) if 'total_time' in locals() else 0
                    }
                },
                exc_info=True
            )
            _progress("Error", 0, f"Error: {str(e)}")
            return {
                "success": False,
                "error": f"Error processing document: {str(e)}",
                "document_id": document_id if 'document_id' in locals() else None
            }

    def search_documents(self, query: str, n_results: int = 5) -> Dict[str, Any]:
        """
        Search for relevant document chunks based on a query.

        Args:
            query: The search query
            n_results: Number of results to return

        Returns:
            Dictionary with search results
        """
        correlation_id = None
        try:
            # Generate correlation ID for this search operation
            correlation_id = f"search_{hash(query) & 0xffffffff:x}"

            logger.info(
                f"Starting document search",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'rag_service',
                        'event': 'search_start',
                        'query': query,
                        'query_length': len(query),
                        'n_results': n_results
                    }
                }
            )

            results = self.vector_store.search_similar_chunks(query, n_results)

            # Format the results for easier consumption
            formatted_results = []
            if results['documents'] and results['documents'][0]:
                for i, (doc, metadata, distance) in enumerate(zip(
                    results['documents'][0],
                    results['metadatas'][0],
                    results['distances'][0]
                )):
                    formatted_results.append({
                        "rank": i + 1,
                        "content": doc,
                        "metadata": metadata,
                        "similarity_score": 1 - distance  # Convert distance to similarity
                    })

            search_time = time.time() - (getattr(self, '_search_start_time', time.time()))

            logger.info(
                f"Document search completed: {len(formatted_results)} results found",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'rag_service',
                        'event': 'search_complete',
                        'query': query,
                        'results_returned': len(formatted_results),
                        'top_similarity_score': round(formatted_results[0]['similarity_score'], 3) if formatted_results else 0,
                        'has_results': len(formatted_results) > 0
                    }
                }
            )

            return {
                "success": True,
                "query": query,
                "results": formatted_results,
                "total_results": len(formatted_results)
            }

        except Exception as e:
            logger.error(
                f"Error searching documents: {str(e)}",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'rag_service',
                        'event': 'search_failed',
                        'query': query if 'query' in locals() else 'unknown',
                        'error': str(e),
                        'error_type': type(e).__name__,
                        'n_results': n_results if 'n_results' in locals() else 5
                    }
                },
                exc_info=True
            )
            return {
                "success": False,
                "error": f"Error searching documents: {str(e)}",
                "query": query if 'query' in locals() else None,
                "results": []
            }

    def get_document_info(self, document_id: str) -> Dict[str, Any]:
        """
        Get information about a specific document.

        Args:
            document_id: The ID of the document

        Returns:
            Dictionary with document information
        """
        try:
            # This would require querying the collection by metadata
            # For simplicity, we'll return basic stats for now
            stats = self.vector_store.get_collection_stats()
            return {
                "success": True,
                "document_id": document_id,
                "collection_stats": stats
            }
        except Exception as e:
            return {
                "success": False,
                "error": f"Error getting document info: {str(e)}",
                "document_id": document_id
            }

    def get_collection_stats(self) -> Dict[str, Any]:
        """
        Get statistics about the entire document collection.

        Returns:
            Dictionary with collection statistics
        """
        correlation_id = None
        try:
            # Generate correlation ID for this stats operation
            correlation_id = "stats"

            logger.debug(
                f"Retrieving collection statistics",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'rag_service',
                        'event': 'collection_stats_start'
                    }
                }
            )

            stats = self.vector_store.get_collection_stats()

            logger.debug(
                f"Collection statistics retrieved",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'rag_service',
                        'event': 'collection_stats_complete',
                        'collection_name': stats.get('collection_name', 'unknown'),
                        'total_chunks': stats.get('total_chunks', 0),
                        'persist_directory': stats.get('persist_directory', 'unknown')
                    }
                }
            )

            return {
                "success": True,
                **stats
            }
        except Exception as e:
            logger.error(
                f"Error getting collection stats: {str(e)}",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'rag_service',
                        'event': 'collection_stats_failed',
                        'error': str(e),
                        'error_type': type(e).__name__
                    }
                },
                exc_info=True
            )
            return {
                "success": False,
                "error": f"Error getting collection stats: {str(e)}"
            }

# Create a singleton instance for use throughout the application
rag_service = RAGService()