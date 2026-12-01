import logging
import time
from typing import Dict, Any, Optional
from .question_extractor import QuestionExtractor
from .rag_service import rag_service
from .llm_gateway import llm_gateway, LLMDGatewayError

logger = logging.getLogger(__name__)

class QAService:
    """Orchestrates the complete Question-Answer pipeline."""

    def __init__(self):
        """Initialize the QA service."""
        self.question_extractor = QuestionExtractor()
        self.rag_service = rag_service
        self.llm_gateway = llm_gateway

    def process_transcript(
        self,
        transcript_data: Dict[str, Any],
        max_questions: Optional[int] = None,
        max_context_chunks: int = 5
    ) -> Dict[str, Any]:
        """
        Process a meeting transcript to generate personalized Q&A.

        Args:
            transcript_data: The transcript data from AssemblyAI service
            max_questions: Maximum number of questions to process (None for all)
            max_context_chunks: Maximum number of context chunks to retrieve per question

        Returns:
            Dictionary containing the Q&A results
        """
        correlation_id = None
        try:
            # Generate correlation ID for this transcript processing operation
            transcript_id = transcript_data.get("transcript_id", "unknown")
            correlation_id = f"qa_transcript_{transcript_id}"

            logger.info(
                "Starting Q&A processing for transcript",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'qa_service',
                        'event': 'process_transcript_start',
                        'transcript_id': transcript_id,
                        'max_questions': max_questions,
                        'max_context_chunks': max_context_chunks
                    }
                }
            )

            # Step 1: Extract questions from transcript
            extract_start = time.time()
            all_questions = self.question_extractor.extract_questions_from_transcript_data(transcript_data)
            extract_time = time.time() - extract_start

            logger.info(
                f"Extracted {len(all_questions)} questions from transcript",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'qa_service',
                        'event': 'questions_extracted',
                        'transcript_id': transcript_id,
                        'total_questions': len(all_questions),
                        'extraction_time_ms': round(extract_time * 1000, 2)
                    }
                }
            )

            if max_questions:
                questions = all_questions[:max_questions]
                logger.info(
                    f"Limiting to {max_questions} questions as requested",
                    extra={
                        'correlation_id': correlation_id,
                        'extra_fields': {
                            'component': 'qa_service',
                            'event': 'questions_limited',
                            'transcript_id': transcript_id,
                            'original_count': len(all_questions),
                            'limited_count': len(questions)
                        }
                    }
                )
            else:
                questions = all_questions

            # Step 2: Process each question
            qa_results = []
            processing_start = time.time()

            for i, question_obj in enumerate(questions):
                question_start = time.time()
                logger.info(
                    f"Processing question {i+1}/{len(questions)}: {question_obj.question[:50]}...",
                    extra={
                        'correlation_id': correlation_id,
                        'extra_fields': {
                            'component': 'qa_service',
                            'event': 'question_processing_start',
                            'transcript_id': transcript_id,
                            'question_index': i,
                            'question_length': len(question_obj.question),
                            'question_confidence': question_obj.confidence
                        }
                    }
                )

                try:
                    # Get relevant context from personal documents
                    context_result = self._get_context_for_question(
                        question_obj.question,
                        max_context_chunks
                    )

                    # Generate answer using LLM gateway
                    answer_result = self._generate_answer(
                        question_obj.question,
                        context_result
                    )

                    # Combine results
                    qa_result = {
                        "question_id": i,
                        "question": question_obj.question,
                        "question_confidence": question_obj.confidence,
                        "context": context_result,
                        "answer": answer_result
                    }

                    qa_results.append(qa_result)

                    question_time = time.time() - question_start
                    logger.info(
                        f"Question {i+1} processed successfully",
                        extra={
                            'correlation_id': correlation_id,
                            'extra_fields': {
                                'component': 'qa_service',
                                'event': 'question_processing_success',
                                'transcript_id': transcript_id,
                                'question_index': i,
                                'processing_time_ms': round(question_time * 1000, 2),
                                'context_success': context_result.get('success', False),
                                'answer_success': answer_result.get('success', False)
                            }
                        }
                    )

                except Exception as e:
                    question_time = time.time() - question_start
                    logger.error(
                        f"Error processing question {i}: {e}",
                        extra={
                            'correlation_id': correlation_id,
                            'extra_fields': {
                                'component': 'qa_service',
                                'event': 'question_processing_failed',
                                'transcript_id': transcript_id,
                                'question_index': i,
                                'processing_time_ms': round(question_time * 1000, 2),
                                'error': str(e),
                                'error_type': type(e).__name__
                            }
                        },
                        exc_info=True
                    )
                    # Still add the question with error info
                    qa_results.append({
                        "question_id": i,
                        "question": question_obj.question,
                        "question_confidence": question_obj.confidence,
                        "error": str(e),
                        "context": {"success": False, "error": str(e)},
                        "answer": {"success": False, "error": str(e)}
                    })

            # Step 3: Compile final result
            processing_time = time.time() - processing_start
            questions_with_answers = len([q for q in qa_results if q.get("answer", {}).get("success", False)])
            questions_with_errors = len([q for q in qa_results if "error" in q])
            context_retrieval_successes = len([q for q in qa_results if q.get("context", {}).get("success", False)])

            result = {
                "success": True,
                "transcript_id": transcript_data.get("transcript_id", "unknown"),
                "total_questions_extracted": len(all_questions),
                "total_questions_processed": len(qa_results),
                "questions_and_answers": qa_results,
                "processing_summary": {
                    "questions_with_answers": questions_with_answers,
                    "questions_with_errors": questions_with_errors,
                    "context_retrieval_successes": context_retrieval_successes
                }
            }

            logger.info(
                f"Q&A processing completed",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'qa_service',
                        'event': 'process_transcript_complete',
                        'transcript_id': transcript_id,
                        'total_time_ms': round(processing_time * 1000, 2),
                        'total_questions_extracted': len(all_questions),
                        'total_questions_processed': len(qa_results),
                        'questions_with_answers': questions_with_answers,
                        'questions_with_errors': questions_with_errors,
                        'context_retrieval_successes': context_retrieval_successes
                    }
                }
            )
            return result

        except Exception as e:
            total_time = time.time() - processing_start if 'processing_start' in locals() else 0
            logger.error(
                f"Error in Q&A processing: {e}",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'qa_service',
                        'event': 'process_transcript_failed',
                        'transcript_id': transcript_data.get("transcript_id", "unknown") if 'transcript_data' in locals() else 'unknown',
                        'error': str(e),
                        'error_type': type(e).__name__,
                        'total_time_ms': round(total_time * 1000, 2) if 'total_time' in locals() else 0
                    }
                },
                exc_info=True
            )
            return {
                "success": False,
                "error": f"Q&A processing failed: {str(e)}",
                "transcript_id": transcript_data.get("transcript_id", "unknown") if 'transcript_data' in locals() else "unknown",
                "questions_and_answers": []
            }

    def _get_context_for_question(
        self,
        question: str,
        max_chunks: int
    ) -> Dict[str, Any]:
        """
        Retrieve relevant context from personal documents for a question.

        Args:
            question: The question to find context for
            max_chunks: Maximum number of chunks to retrieve

        Returns:
            Dictionary containing context information
        """
        correlation_id = None
        try:
            # Generate correlation ID for this context retrieval operation
            correlation_id = f"ctx_{hash(question) & 0xffffffff:x}"

            logger.debug(
                f"Retrieving context for question",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'qa_service',
                        'event': 'context_retrieval_start',
                        'question': question,
                        'question_length': len(question),
                        'max_chunks': max_chunks
                    }
                }
            )

            # Search the RAG system for relevant document chunks
            search_start = time.time()
            search_results = self.rag_service.search_documents(question, n_results=max_chunks)
            search_time = time.time() - search_start

            if not search_results["success"]:
                logger.warning(
                    f"Context retrieval failed: {search_results.get('error', 'Unknown error')}",
                    extra={
                        'correlation_id': correlation_id,
                        'extra_fields': {
                            'component': 'qa_service',
                            'event': 'context_retrieval_failed',
                            'question': question,
                            'error': search_results.get('error', 'Unknown error'),
                            'search_time_ms': round(search_time * 1000, 2)
                        }
                    }
                )
                return {
                    "success": False,
                    "error": search_results.get("error", "Unknown error in context retrieval"),
                    "chunks": [],
                    "context_text": ""
                }

            # Format the context for the LLM
            chunks = search_results["results"]
            context_parts = []
            sources = []

            for i, chunk in enumerate(chunks):
                context_parts.append(f"[Source {i+1}] {chunk['content']}")
                sources.append({
                    "source_id": i + 1,
                    "document_id": chunk["metadata"].get("document_id"),
                    "document_name": chunk["metadata"].get("file_name"),
                    "chunk_index": chunk["metadata"].get("chunk_index"),
                    "similarity_score": chunk["similarity_score"],
                    "text_preview": chunk["content"][:200] + "..." if len(chunk["content"]) > 200 else chunk["content"]
                })

            context_text = "\n\n".join(context_parts)

            logger.debug(
                f"Context retrieval completed successfully",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'qa_service',
                        'event': 'context_retrieval_success',
                        'question': question,
                        'chunks_returned': len(chunks),
                        'context_text_length': len(context_text),
                        'sources_count': len(sources),
                        'search_time_ms': round(search_time * 1000, 2),
                        'top_similarity_score': round(sources[0]['similarity_score'], 3) if sources else 0
                    }
                }
            )

            return {
                "success": True,
                "chunks": chunks,
                "context_text": context_text,
                "sources": sources,
                "total_sources": len(sources)
            }

        except Exception as e:
            logger.error(
                f"Error retrieving context for question: {e}",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'qa_service',
                        'event': 'context_retrieval_exception',
                        'question': question if 'question' in locals() else 'unknown',
                        'error': str(e),
                        'error_type': type(e).__name__,
                        'max_chunks': max_chunks if 'max_chunks' in locals() else 5
                    }
                },
                exc_info=True
            )
            return {
                "success": False,
                "error": f"Context retrieval failed: {str(e)}",
                "chunks": [],
                "context_text": "",
                "sources": []
            }

    def _generate_answer(
        self,
        question: str,
        context_result: Dict[str, Any]
    ) -> Dict[str, Any]:
        """
        Generate an answer using the LLM gateway based on question and context.

        Args:
            question: The question to answer
            context_result: The context retrieval result

        Returns:
            Dictionary containing the answer information
        """
        correlation_id = None
        try:
            # Generate correlation ID for this answer generation operation
            correlation_id = f"ans_{hash(question) & 0xffffffff:x}"

            logger.debug(
                f"Generating answer for question",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'qa_service',
                        'event': 'answer_generation_start',
                        'question': question,
                        'question_length': len(question),
                        'context_success': context_result.get('success', False),
                        'context_length': len(context_result.get('context_text', ''))
                    }
                }
            )

            if not context_result["success"]:
                logger.warning(
                    f"Cannot generate answer due to context error: {context_result.get('error', 'Unknown error')}",
                    extra={
                        'correlation_id': correlation_id,
                        'extra_fields': {
                            'component': 'qa_service',
                            'event': 'answer_generation_skipped',
                            'question': question,
                            'reason': 'context_error',
                            'context_error': context_result.get('error', 'Unknown error')
                        }
                    }
                )
                return {
                    "success": False,
                    "error": f"Cannot generate answer due to context error: {context_result.get('error', 'Unknown error')}",
                    "professional_answer": "",
                    "simple_explanation": "",
                    "usage": {}
                }

            context_text = context_result["context_text"]
            if not context_text.strip():
                logger.warning(
                    f"No context available to generate answer",
                    extra={
                        'correlation_id': correlation_id,
                        'extra_fields': {
                            'component': 'qa_service',
                            'event': 'answer_generation_skipped',
                            'question': question,
                            'reason': 'empty_context'
                        }
                    }
                )
                return {
                    "success": False,
                    "error": "No context available to generate answer",
                    "professional_answer": "",
                    "simple_explanation": "",
                    "usage": {}
                }

            # Generate answer using LLM gateway
            logger.debug(
                f"Calling LLM gateway for answer generation",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'qa_service',
                        'event': 'llm_call_start',
                        'question': question,
                        'context_length': len(context_text)
                    }
                }
            )

            llm_start = time.time()
            llm_result = self.llm_gateway.generate_structured_response(
                prompt=question,
                context=context_text,
                max_tokens=800,
                temperature=0.3
            )
            llm_time = time.time() - llm_start

            if not llm_result["success"]:
                logger.error(
                    f"LLM generation failed: {llm_result.get('error', 'Unknown error')}",
                    extra={
                        'correlation_id': correlation_id,
                        'extra_fields': {
                            'component': 'qa_service',
                            'event': 'llm_call_failed',
                            'question': question,
                            'error': llm_result.get('error', 'Unknown error'),
                            'llm_call_time_ms': round(llm_time * 1000, 2)
                        }
                    }
                )
                return {
                    "success": False,
                    "error": f"LLM generation failed: {llm_result.get('error', 'Unknown error')}",
                    "professional_answer": "",
                    "simple_explanation": "",
                    "usage": llm_result.get("usage", {})
                }

            # Format the final answer with source information
            sources = context_result.get("sources", [])

            logger.info(
                f"Answer generated successfully",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'qa_service',
                        'event': 'answer_generation_success',
                        'question': question,
                        'professional_answer_length': len(llm_result.get("professional_answer", "")),
                        'simple_explanation_length': len(llm_result.get("simple_explanation", "")),
                        'llm_call_time_ms': round(llm_time * 1000, 2),
                        'usage': llm_result.get("usage", {}),
                        'model': llm_result.get("model", ""),
                        'sources_cited': len(sources)
                    }
                }
            )

            return {
                "success": True,
                "professional_answer": llm_result.get("professional_answer", ""),
                "simple_explanation": llm_result.get("simple_explanation", ""),
                "usage": llm_result.get("usage", {}),
                "model": llm_result.get("model", ""),
                "sources_cited": sources,
                "context_used": True
            }

        except LLMDGatewayError as e:
            logger.error(
                f"LLM gateway error: {e}",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'qa_service',
                        'event': 'llm_gateway_error',
                        'question': question if 'question' in locals() else 'unknown',
                        'error': str(e),
                        'error_type': 'LLMDGatewayError'
                    }
                }
            )
            return {
                "success": False,
                "error": f"LLM gateway error: {str(e)}",
                "professional_answer": "",
                "simple_explanation": "",
                "usage": {}
            }
        except Exception as e:
            logger.error(
                f"Error generating answer: {e}",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'qa_service',
                        'event': 'answer_generation_exception',
                        'question': question if 'question' in locals() else 'unknown',
                        'error': str(e),
                        'error_type': type(e).__name__
                    }
                },
                exc_info=True
            )
            return {
                "success": False,
                "error": f"Answer generation failed: {str(e)}",
                "professional_answer": "",
                "simple_explanation": "",
                "usage": {}
            }

    def answer_direct_question(
        self,
        question: str,
        max_context_chunks: int = 5
    ) -> Dict[str, Any]:
        """
        Answer a question directly using personal documents (without transcript processing).

        Args:
            question: The question to answer
            max_context_chunks: Maximum number of context chunks to retrieve

        Returns:
            Dictionary containing the answer
        """
        correlation_id = None
        try:
            # Generate correlation ID for this direct question operation
            correlation_id = f"direct_{hash(question) & 0xffffffff:x}"

            logger.info(
                f"Answering direct question",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'qa_service',
                        'event': 'direct_question_start',
                        'question': question,
                        'question_length': len(question),
                        'max_context_chunks': max_context_chunks
                    }
                }
            )

            start_time = time.time()

            # Get context
            context_start = time.time()
            context_result = self._get_context_for_question(question, max_context_chunks)
            context_time = time.time() - context_start

            logger.debug(
                f"Context retrieval completed for direct question",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'qa_service',
                        'event': 'direct_question_context_complete',
                        'question': question,
                        'context_success': context_result.get('success', False),
                        'context_time_ms': round(context_time * 1000, 2),
                        'sources_count': len(context_result.get('sources', [])) if context_result.get('success') else 0
                    }
                }
            )

            # Generate answer
            answer_start = time.time()
            answer_result = self._generate_answer(question, context_result)
            answer_time = time.time() - answer_start

            logger.debug(
                f"Answer generation completed for direct question",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'qa_service',
                        'event': 'direct_question_answer_complete',
                        'question': question,
                        'answer_success': answer_result.get('success', False),
                        'answer_time_ms': round(answer_time * 1000, 2)
                    }
                }
            )

            total_time = time.time() - start_time
            overall_success = context_result["success"] and answer_result["success"]

            logger.info(
                f"Direct question processing completed",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'qa_service',
                        'event': 'direct_question_complete',
                        'question': question,
                        'overall_success': overall_success,
                        'context_success': context_result.get('success', False),
                        'answer_success': answer_result.get('success', False),
                        'total_time_ms': round(total_time * 1000, 2),
                        'context_time_ms': round(context_time * 1000, 2),
                        'answer_time_ms': round(answer_time * 1000, 2)
                    }
                }
            )

            return {
                "success": overall_success,
                "question": question,
                "context": context_result,
                "answer": answer_result
            }

        except Exception as e:
            total_time = time.time() - start_time if 'start_time' in locals() else 0
            logger.error(
                f"Error answering direct question: {e}",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'qa_service',
                        'event': 'direct_question_failed',
                        'question': question if 'question' in locals() else 'unknown',
                        'error': str(e),
                        'error_type': type(e).__name__,
                        'total_time_ms': round(total_time * 1000, 2) if 'total_time' in locals() else 0
                    }
                },
                exc_info=True
            )
            return {
                "success": False,
                "question": question if 'question' in locals() else "",
                "error": str(e),
                "context": {"success": False, "error": str(e)},
                "answer": {"success": False, "error": str(e)}
            }

# Create a singleton instance for use throughout the application
qa_service = QAService()