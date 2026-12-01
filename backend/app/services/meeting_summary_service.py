import logging
import json
import time
from typing import Dict, Any, List, Optional
import re

logger = logging.getLogger(__name__)

# Maximum transcript length (in characters) for single-pass LLM summarization.
# Above this, we use chunked summarization to avoid timeouts.
MAX_TRANSCRIPT_LENGTH = 8000
# Target chunk size for splitting large transcripts (in characters).
TARGET_CHUNK_SIZE = 3000


class MeetingSummaryService:
    def _extract_json_object(self, text: str) -> Optional[dict]:
        """
        Attempt to extract a JSON object from text.
        Returns the parsed dict if successful, else None.
        """
        if not text:
            return None
        # First, try to parse the entire string as JSON
        try:
            data = json.loads(text)
            if isinstance(data, dict):
                return data
        except json.JSONDecodeError:
            pass

        # Find all potential JSON objects by matching braces
        start_positions = [i for i, ch in enumerate(text) if ch == '{']
        for start in start_positions:
            brace_count = 0
            for i in range(start, len(text)):
                ch = text[i]
                if ch == '{':
                    brace_count += 1
                elif ch == '}':
                    brace_count -= 1
                    if brace_count == 0:
                        candidate = text[start:i+1]
                        try:
                            data = json.loads(candidate)
                            if isinstance(data, dict):
                                return data
                        except json.JSONDecodeError:
                            # Not valid JSON, continue searching
                            pass
                        break
        return None

    def _extract_summary_from_markers(self, text: str) -> Dict[str, Any]:
        """
        Extract summary, discussion points, and action items from text using markers.
        Fallback when JSON parsing fails.

        Args:
            text: The LLM response text

        Returns:
            Dictionary with keys: summary (str), discussion_points (list of str), action_items (list of str)
        """
        # Initialize default values
        summary = ""
        discussion_points = []
        action_items = []

        # Try to extract SUMMARY section
        if "SUMMARY:" in text:
            try:
                # Get text after SUMMARY:
                after_summary = text.split("SUMMARY:", 1)[1]
                # Check if DISCUSSION POINTS: comes after SUMMARY:
                if "DISCUSSION POINTS:" in after_summary:
                    summary_part, after_discussion = after_summary.split("DISCUSSION POINTS:", 1)
                    summary = summary_part.strip()
                    # Now process the rest for DISCUSSION POINTS and ACTION ITEMS
                    if "ACTION ITEMS:" in after_discussion:
                        discussion_part, action_part = after_discussion.split("ACTION ITEMS:", 1)
                        # Extract discussion points
                        for line in discussion_part.strip().split('\n'):
                            line = line.strip()
                            if line.startswith('-'):
                                discussion_points.append(line[1:].strip())
                        # Extract action items
                        for line in action_part.strip().split('\n'):
                            line = line.strip()
                            if line.startswith('-'):
                                action_items.append(line[1:].strip())
                    else:
                        # No ACTION ITEMS section, rest is discussion points
                        discussion_part = after_discussion.strip()
                        for line in discussion_part.split('\n'):
                            line = line.strip()
                            if line.startswith('-'):
                                discussion_points.append(line[1:].strip())
                else:
                    # No DISCUSSION POINTS: after SUMMARY:, check for ACTION ITEMS:
                    if "ACTION ITEMS:" in after_summary:
                        summary_part, action_part = after_summary.split("ACTION ITEMS:", 1)
                        summary = summary_part.strip()
                        # Extract action items
                        for line in action_part.strip().split('\n'):
                            line = line.strip()
                            if line.startswith('-'):
                                action_items.append(line[1:].strip())
                    else:
                        # Neither DISCUSSION POINTS nor ACTION ITEMS after SUMMARY
                        summary = after_summary.strip()
            except Exception as e:
                logger.error(f"Error parsing marker-based format: {e}")
                # fallback to empty
                discussion_points = []
                action_items = []
        else:
            # No SUMMARY marker, check if we have DISCUSSION POINTS or ACTION ITEMS
            if "DISCUSSION POINTS:" in text:
                # Text starts with DISCUSSION POINTS
                after_discussion = text.split("DISCUSSION POINTS:", 1)[1]
                if "ACTION ITEMS:" in after_discussion:
                    discussion_part, action_part = after_discussion.split("ACTION ITEMS:", 1)
                    # Extract discussion points
                    for line in discussion_part.strip().split('\n'):
                        line = line.strip()
                        if line.startswith('-'):
                            discussion_points.append(line[1:].strip())
                    # Extract action items
                    for line in action_part.strip().split('\n'):
                        line = line.strip()
                        if line.startswith('-'):
                            action_items.append(line[1:].strip())
                else:
                    # Only DISCUSSION POINTS
                    discussion_part = after_discussion.strip()
                    for line in discussion_part.strip().split('\n'):
                        line = line.strip()
                        if line.startswith('-'):
                            discussion_points.append(line[1:].strip())
            elif "ACTION ITEMS:" in text:
                # Text starts with ACTION ITEMS
                action_part = text.split("ACTION ITEMS:", 1)[1]
                for line in action_part.strip().split('\n'):
                    line = line.strip()
                    if line.startswith('-'):
                        action_items.append(line[1:].strip())
            else:
                # No recognizable markers, treat whole text as summary
                summary = text.strip()

        # Ensure each item is string and remove empty items
        discussion_points = [str(p).strip() for p in discussion_points if p is not None and str(p).strip()]
        action_items = [str(a).strip() for a in action_items if a is not None and str(a).strip()]

        return {
            "summary": summary,
            "discussion_points": discussion_points,
            "action_items": action_items
        }

    def _is_reasoning_text(self, text: str) -> bool:
        """
        Check if the text looks like reasoning/thinking process instead of meeting content.
        Returns True if it appears to be reasoning text.
        """
        if not text or not isinstance(text, str):
            return False
        # Common phrases that indicate thinking process
        reasoning_indicators = [
            "here's a thinking process",
            "analyze the request",
            "let me parse carefully",
            "let me think",
            "step by step",
            "first,",
            "second,",
            "third,",
            "finally,",
            "now, i need to",
            "i need to",
            "let me",
            "i will",
            "i will now",
            "so,",
            "to summarize",
            "in summary",
            "breaking it down",
            "breaking down",
        ]
        text_lower = text.lower()
        for indicator in reasoning_indicators:
            if indicator in text_lower:
                return True
        # Also check if the text contains markdown-like bullet points that are part of thinking
        # But we'll keep it simple for now.
        return False

    def _split_transcript_into_chunks(self, text: str, target_length: int) -> List[str]:
        """
        Split transcript into chunks of approximately target_length characters,
        trying to break at natural boundaries (paragraphs, then sentences).
        Returns a list of chunks.
        """
        if len(text) <= target_length:
            return [text]

        # First, try to split by double newline (paragraphs)
        paragraphs = text.split('\n\n')
        chunks = []
        current_chunk = ""

        for para in paragraphs:
            # Determine what separator to add
            separator = '\n\n' if current_chunk else ''
            # If adding this paragraph would exceed target and we already have content,
            # finalize current chunk and start a new one.
            if len(current_chunk) + len(separator) + len(para) > target_length and current_chunk:
                chunks.append(current_chunk)
                current_chunk = para
            else:
                current_chunk += separator + para

        if current_chunk:
            chunks.append(current_chunk)

        # Now, check if any chunk is still too long; if so, split by sentences
        final_chunks = []
        for chunk in chunks:
            if len(chunk) <= target_length:
                final_chunks.append(chunk)
            else:
                # Split by sentences (naive: split by '. ', '? ', '! ')
                # We'll keep the delimiter with the sentence.
                sentence_endings = re.compile(r'(?<=[.!?])\s+')
                sentences = sentence_endings.split(chunk)
                current_sentence_chunk = ""
                for sent in sentences:
                    separator = ' ' if current_sentence_chunk else ''
                    if len(current_sentence_chunk) + len(separator) + len(sent) > target_length and current_sentence_chunk:
                        final_chunks.append(current_sentence_chunk.strip())
                        current_sentence_chunk = sent
                    else:
                        current_sentence_chunk += separator + sent
                if current_sentence_chunk:
                    final_chunks.append(current_sentence_chunk.strip())

        # Remove any empty chunks
        final_chunks = [c for c in final_chunks if c]
        return final_chunks

    def _summarize_chunk(self, chunk_text: str) -> Dict[str, Any]:
        """
        Summarize a single chunk of transcript using the LLM.
        Returns a dict with keys: summary, discussion_points, action_items.
        """
        from .llm_gateway import llm_gateway

        correlation_id = None
        try:
            # Generate correlation ID for this operation
            correlation_id = f"chunk_{hash(chunk_text) & 0xffffffff:x}"

            logger.debug(
                f"Summarizing chunk",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'meeting_summary_service',
                        'event': 'summarize_chunk_start',
                        'chunk_length': len(chunk_text)
                    }
                }
            )

            system_prompt = "You are a helpful assistant that only outputs valid JSON and does not include any additional text, explanation, or thinking process."
            prompt = f"""Summarize the following meeting transcript chunk and extract any discussion points and action items.

Required format:
{{
  "summary": "brief summary of this chunk",
  "discussion_points": ["point 1", "point 2"],
  "action_items": ["action 1", "action 2"]
}}

Use only information from the chunk. Do not invent anything.

Transcript chunk:
{chunk_text}

"""
            logger.debug(
                f"Calling LLM for chunk summarization",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'meeting_summary_service',
                        'event': 'summarize_chunk_llm_call_start',
                        'chunk_length': len(chunk_text),
                        'max_tokens': 800,
                        'temperature': 0.0
                    }
                }
            )

            start_time = time.time()
            result = llm_gateway.generate_completion(
                prompt=prompt,
                max_tokens=800,
                temperature=0.0,
                system_prompt=system_prompt
            )
            llm_time = time.time() - start_time

            if not result["success"]:
                logger.error(
                    f"LLM failed to summarize chunk: {result.get('error')}",
                    extra={
                        'correlation_id': correlation_id,
                        'extra_fields': {
                            'component': 'meeting_summary_service',
                            'event': 'summarize_chunk_llm_call_failed',
                            'error': result.get('error'),
                            'llm_time_ms': round(llm_time * 1000, 2)
                        }
                    }
                )
                return {
                    "summary": "",
                    "discussion_points": [],
                    "action_items": [],
                    "error": result.get("error")
                }

            text = result["text"].strip()
            logger.debug(f"LLM raw response: {text[:200]}")

            # Log LLM usage
            usage = result.get("usage", {})
            logger.debug(
                f"LLM usage: {usage}",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'meeting_summary_service',
                        'event': 'summarize_chunk_llm_usage',
                        'prompt_tokens': usage.get('prompt_tokens', 0),
                        'completion_tokens': usage.get('completion_tokens', 0),
                        'total_tokens': usage.get('total_tokens', 0)
                    }
                }
            )

            # Try to extract JSON object from the text
            data = self._extract_json_object(text)
            if data is not None:
                # Ensure expected fields exist and are of correct type
                summary = str(data.get("summary", "")) if data.get("summary") is not None else ""
                discussion_points = data.get("discussion_points", [])
                action_items = data.get("action_items", [])
                if not isinstance(discussion_points, list):
                    discussion_points = []
                if not isinstance(action_items, list):
                    action_items = []
                # Ensure each item is string
                discussion_points = [str(p) for p in discussion_points if p is not None]
                action_items = [str(a) for a in action_items if a is not None]
                logger.debug(f"Parsed summary: {summary[:100]}")
                logger.debug(f"Discussion points count: {len(discussion_points)}")
                logger.debug(f"Action items count: {len(action_items)}")

                logger.debug(
                    f"Chunk summarization successful",
                    extra={
                        'correlation_id': correlation_id,
                        'extra_fields': {
                            'component': 'meeting_summary_service',
                            'event': 'summarize_chunk_success',
                            'llm_time_ms': round(llm_time * 1000, 2),
                            'summary_length': len(summary),
                            'discussion_points_count': len(discussion_points),
                            'action_items_count': len(action_items)
                        }
                    }
                )
                return {
                    "summary": summary,
                    "discussion_points": discussion_points,
                    "action_items": action_items
                }
            else:
                logger.warning(
                    f"LLM chunk response not valid JSON: {text[:200]}",
                    extra={
                        'correlation_id': correlation_id,
                        'extra_fields': {
                            'component': 'meeting_summary_service',
                            'event': 'summarize_chunk_json_parse_failed',
                            'llm_response_preview': text[:200]
                        }
                    }
                )
                # Fallback: try to extract using markers if JSON fails
                marker_result = self._extract_summary_from_markers(text)
                # Validate the marker result as well
                if self._is_reasoning_text(marker_result["summary"]):
                    logger.warning(
                        f"LLM chunk response contains reasoning text",
                        extra={
                            'correlation_id': correlation_id,
                            'extra_fields': {
                                'component': 'meeting_summary_service',
                                'event': 'summarize_chunk_marker_reasoning_detected',
                                'reason': 'reasoning_text_in_marker_result'
                            }
                        }
                    )
                    return {
                        "summary": "",
                        "discussion_points": [],
                        "action_items": [],
                        "error": "LLM returned reasoning text"
                    }
                return marker_result
        except Exception as e:
            logger.error(
                f"Unexpected error summarizing chunk: {e}",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'meeting_summary_service',
                        'event': 'summarize_chunk_exception',
                        'error': str(e),
                        'error_type': type(e).__name__
                    }
                },
                exc_info=True
            )
            return {
                "summary": "",
                "discussion_points": [],
                "action_items": [],
                "error": str(e)
            }

    def generate_meeting_summary(self, transcript_text: str) -> Dict[str, Any]:
        """
        Generate a structured summary from meeting transcript text.
        For long transcripts, uses chunked summarization to avoid timeouts.

        Args:
            transcript_text: The full transcript text.

        Returns:
            Dictionary with keys: summary (str), discussion_points (list of str), action_items (list of str)
        """
        correlation_id = None
        try:
            # Generate correlation ID for this summary operation
            correlation_id = f"summary_{hash(transcript_text) & 0xffffffff:x}"

            if not transcript_text or not transcript_text.strip():
                logger.warning(
                    "Empty or whitespace-only transcript provided for summarization",
                    extra={
                        'correlation_id': correlation_id,
                        'extra_fields': {
                            'component': 'meeting_summary_service',
                            'event': 'generate_summary_skipped',
                            'reason': 'empty_transcript'
                        }
                    }
                )
                return {
                    "summary": "",
                    "discussion_points": [],
                    "action_items": []
                }

            transcript_len = len(transcript_text)
            logger.info(
                f"Generating meeting summary for transcript of length {transcript_len} characters",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'meeting_summary_service',
                        'event': 'generate_summary_start',
                        'transcript_length': transcript_len,
                        'max_transcript_length': MAX_TRANSCRIPT_LENGTH,
                        'target_chunk_size': TARGET_CHUNK_SIZE
                    }
                }
            )

            # If transcript is small enough, use single-pass summarization (existing behavior)
            if transcript_len <= MAX_TRANSCRIPT_LENGTH:
                logger.info(
                    "Using single-pass summarization",
                    extra={
                        'correlation_id': correlation_id,
                        'extra_fields': {
                            'component': 'meeting_summary_service',
                            'event': 'summarization_mode_selected',
                            'mode': 'single_pass',
                            'reason': 'transcript_within_limit'
                        }
                    }
                )
                start_time = time.time()
                result = self._generate_single_pass_summary(transcript_text)
                process_time = time.time() - start_time

                # Add processing time to result for logging
                if isinstance(result, dict):
                    result['_processing_time_ms'] = round(process_time * 1000, 2)

                logger.info(
                    f"Single-pass summarization completed",
                    extra={
                        'correlation_id': correlation_id,
                        'extra_fields': {
                            'component': 'meeting_summary_service',
                            'event': 'generate_summary_complete',
                            'mode': 'single_pass',
                            'processing_time_ms': round(process_time * 1000, 2),
                            'has_error': 'error' in result if isinstance(result, dict) else False,
                            'summary_length': len(result.get('summary', '')) if isinstance(result, dict) else 0,
                            'discussion_points_count': len(result.get('discussion_points', [])) if isinstance(result, dict) else 0,
                            'action_items_count': len(result.get('action_items', [])) if isinstance(result, dict) else 0
                        }
                    }
                )
                return result
            else:
                logger.info(
                    f"Transcript exceeds {MAX_TRANSCRIPT_LENGTH} characters, using chunked summarization",
                    extra={
                        'correlation_id': correlation_id,
                        'extra_fields': {
                            'component': 'meeting_summary_service',
                            'event': 'summarization_mode_selected',
                            'mode': 'chunked',
                            'reason': 'transcript_exceeds_limit',
                            'transcript_length': transcript_len,
                            'max_transcript_length': MAX_TRANSCRIPT_LENGTH
                        }
                    }
                )
                start_time = time.time()
                result = self._generate_chunked_summary(transcript_text)
                process_time = time.time() - start_time

                # Add processing time to result for logging
                if isinstance(result, dict):
                    result['_processing_time_ms'] = round(process_time * 1000, 2)

                logger.info(
                    f"Chunked summarization completed",
                    extra={
                        'correlation_id': correlation_id,
                        'extra_fields': {
                            'component': 'meeting_summary_service',
                            'event': 'generate_summary_complete',
                            'mode': 'chunked',
                            'processing_time_ms': round(process_time * 1000, 2),
                            'has_error': 'error' in result if isinstance(result, dict) else False,
                            'summary_length': len(result.get('summary', '')) if isinstance(result, dict) else 0,
                            'discussion_points_count': len(result.get('discussion_points', [])) if isinstance(result, dict) else 0,
                            'action_items_count': len(result.get('action_items', [])) if isinstance(result, dict) else 0
                        }
                    }
                )
                return result

        except Exception as e:
            logger.error(
                f"Unexpected error generating meeting summary: {e}",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'meeting_summary_service',
                        'event': 'generate_summary_failed',
                        'error': str(e),
                        'error_type': type(e).__name__,
                        'transcript_length': len(transcript_text) if 'transcript_text' in locals() else 0
                    }
                },
                exc_info=True
            )
            return {
                "summary": "",
                "discussion_points": [],
                "action_items": [],
                "error": f"Unexpected error generating meeting summary: {str(e)}"
            }

    def _generate_single_pass_summary(self, transcript_text: str) -> Dict[str, Any]:
        """
        Original single-pass summarization logic (kept for backward compatibility).
        """
        from .llm_gateway import llm_gateway

        correlation_id = None
        try:
            # Generate correlation ID for this operation
            correlation_id = f"single_pass_{hash(transcript_text) & 0xffffffff:x}"

            system_prompt = "You are a helpful assistant that only outputs valid JSON and does not include any additional text, explanation, or thinking process."
            prompt = f"""Read the meeting transcript and return ONLY valid JSON. Do not show reasoning or thinking. Do not explain anything.

Required format:
{{
  "summary": "2-3 sentence meeting summary",
  "discussion_points": ["point 1", "point 2"],
  "action_items": ["action 1", "action 2"]
}}

Use only information from the transcript. Do not invent anything.

Transcript:
{transcript_text}

"""
            logger.debug(
                f"Calling LLM for single-pass summarization",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'meeting_summary_service',
                        'event': 'single_pass_llm_call_start',
                        'transcript_length': len(transcript_text),
                        'max_tokens': 1500,
                        'temperature': 0.0
                    }
                }
            )

            start_time = time.time()
            result = llm_gateway.generate_completion(
                prompt=prompt,
                max_tokens=1500,
                temperature=0.0,
                system_prompt=system_prompt
            )
            llm_time = time.time() - start_time

            if not result["success"]:
                logger.error(
                    f"LLM failed to generate summary: {result.get('error')}",
                    extra={
                        'correlation_id': correlation_id,
                        'extra_fields': {
                            'component': 'meeting_summary_service',
                            'event': 'single_pass_llm_call_failed',
                            'error': result.get('error'),
                            'llm_time_ms': round(llm_time * 1000, 2)
                        }
                    }
                )
                return {
                    "summary": "",
                    "discussion_points": [],
                    "action_items": [],
                    "error": result.get("error")
                }

            text = result["text"].strip()
            logger.debug(f"LLM raw response: {text[:500]}")

            # Log LLM usage
            usage = result.get("usage", {})
            logger.debug(
                f"LLM usage: {usage}",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'meeting_summary_service',
                        'event': 'single_pass_llm_usage',
                        'prompt_tokens': usage.get('prompt_tokens', 0),
                        'completion_tokens': usage.get('completion_tokens', 0),
                        'total_tokens': usage.get('total_tokens', 0)
                    }
                }
            )

            # Try to extract JSON object from the text
            data = self._extract_json_object(text)
            if data is not None:
                # Ensure expected fields exist and are of correct type
                summary = str(data.get("summary", "")) if data.get("summary") is not None else ""
                discussion_points = data.get("discussion_points", [])
                action_items = data.get("action_items", [])
                if not isinstance(discussion_points, list):
                    discussion_points = []
                if not isinstance(action_items, list):
                    action_items = []
                # Ensure each item is string
                discussion_points = [str(p) for p in discussion_points if p is not None]
                action_items = [str(a) for a in action_items if a is not None]
                logger.debug(f"Parsed summary: {summary[:100]}")
                logger.debug(f"Discussion points count: {len(discussion_points)}")
                logger.debug(f"Action items count: {len(action_items)}")

                # Validate that the summary is not reasoning and that we have discussion points and action items
                if self._is_reasoning_text(summary) or not discussion_points or not action_items:
                    logger.warning(
                        f"LLM returned invalid meeting summary: reasoning text or missing fields",
                        extra={
                            'correlation_id': correlation_id,
                            'extra_fields': {
                                'component': 'meeting_summary_service',
                                'event': 'single_pass_validation_failed',
                                'reason': 'reasoning_text_or_missing_fields',
                                'is_reasoning_text': self._is_reasoning_text(summary),
                                'has_discussion_points': bool(discussion_points),
                                'has_action_items': bool(action_items)
                            }
                        }
                    )
                    return {
                        "error": "LLM returned invalid meeting summary: reasoning text or missing fields"
                    }

                logger.info(
                    f"Single-pass summarization successful",
                    extra={
                        'correlation_id': correlation_id,
                        'extra_fields': {
                            'component': 'meeting_summary_service',
                            'event': 'single_pass_summary_success',
                            'llm_time_ms': round(llm_time * 1000, 2),
                            'summary_length': len(summary),
                            'discussion_points_count': len(discussion_points),
                            'action_items_count': len(action_items)
                        }
                    }
                )
                return {
                    "summary": summary,
                    "discussion_points": discussion_points,
                    "action_items": action_items
                }
            else:
                logger.warning(
                    f"LLM response did not contain a valid JSON object: {text[:200]}",
                    extra={
                        'correlation_id': correlation_id,
                        'extra_fields': {
                            'component': 'meeting_summary_service',
                            'event': 'single_pass_json_parse_failed',
                            'llm_response_preview': text[:200]
                        }
                    }
                )
                # Fallback: try to extract using markers if JSON fails
                marker_result = self._extract_summary_from_markers(text)
                # Validate the marker result as well
                if self._is_reasoning_text(marker_result["summary"]) or not marker_result["discussion_points"] or not marker_result["action_items"]:
                    logger.warning(
                        f"LLM returned invalid meeting summary via marker fallback: reasoning text or missing fields",
                        extra={
                            'correlation_id': correlation_id,
                            'extra_fields': {
                                'component': 'meeting_summary_service',
                                'event': 'single_pass_marker_validation_failed',
                                'reason': 'reasoning_text_or_missing_fields',
                                'is_reasoning_text': self._is_reasoning_text(marker_result["summary"]),
                                'has_discussion_points': bool(marker_result["discussion_points"]),
                                'has_action_items': bool(marker_result["action_items"])
                            }
                        }
                    )
                    return {
                        "error": "LLM returned invalid meeting summary: reasoning text or missing fields"
                    }

                logger.info(
                    f"Single-pass summarization successful via marker fallback",
                    extra={
                        'correlation_id': correlation_id,
                        'extra_fields': {
                            'component': 'meeting_summary_service',
                            'event': 'single_pass_marker_success',
                            'llm_time_ms': round(llm_time * 1000, 2),
                            'summary_length': len(marker_result["summary"]),
                            'discussion_points_count': len(marker_result["discussion_points"]),
                            'action_items_count': len(marker_result["action_items"])
                        }
                    }
                )
                return marker_result
        except Exception as e:
            logger.error(
                f"Unexpected error generating summary: {e}",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'meeting_summary_service',
                        'event': 'single_pass_exception',
                        'error': str(e),
                        'error_type': type(e).__name__
                    }
                },
                exc_info=True
            )
            return {
                "summary": "",
                "discussion_points": [],
                "action_items": [],
                "error": str(e)
            }

    def _generate_chunked_summary(self, transcript_text: str) -> Dict[str, Any]:
        """
        Generate meeting summary by splitting transcript into chunks,
        summarizing each chunk, then synthesizing a final summary.
        """
        from .llm_gateway import llm_gateway

        correlation_id = None
        try:
            # Generate correlation ID for this operation
            correlation_id = f"chunked_{hash(transcript_text) & 0xffffffff:x}"

            logger.info(
                f"Starting chunked summarization process",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'meeting_summary_service',
                        'event': 'chunked_summarization_start',
                        'transcript_length': len(transcript_text),
                        'target_chunk_size': TARGET_CHUNK_SIZE
                    }
                }
            )

            # Split transcript into chunks
            split_start = time.time()
            chunks = self._split_transcript_into_chunks(transcript_text, TARGET_CHUNK_SIZE)
            split_time = time.time() - split_start

            logger.info(
                f"Split transcript into {len(chunks)} chunks",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'meeting_summary_service',
                        'event': 'transcript_split_complete',
                        'chunk_count': len(chunks),
                        'split_time_ms': round(split_time * 1000, 2),
                        'average_chunk_size': round(sum(len(c) for c in chunks) / len(chunks), 2) if chunks else 0,
                        'min_chunk_size': min(len(c) for c in chunks) if chunks else 0,
                        'max_chunk_size': max(len(c) for c in chunks) if chunks else 0
                    }
                }
            )

            # Summarize each chunk
            chunk_summaries = []
            discussion_points_all = []
            action_items_all = []
            failed_chunks = 0
            chunk_processing_start = time.time()

            for i, chunk in enumerate(chunks):
                chunk_start = time.time()
                logger.info(
                    f"Processing chunk {i+1}/{len(chunks)} (length: {len(chunk)} chars)",
                    extra={
                        'correlation_id': correlation_id,
                        'extra_fields': {
                            'component': 'meeting_summary_service',
                            'event': 'chunk_processing_start',
                            'chunk_index': i,
                            'chunk_length': len(chunk)
                        }
                    }
                )
                chunk_result = self._summarize_chunk(chunk)
                chunk_time = time.time() - chunk_start

                if "error" in chunk_result and not chunk_result["summary"] and not chunk_result["discussion_points"] and not chunk_result["action_items"]:
                    logger.error(
                        f"Chunk {i+1} failed to summarize: {chunk_result.get('error')}",
                        extra={
                            'correlation_id': correlation_id,
                            'extra_fields': {
                                'component': 'meeting_summary_service',
                                'event': 'chunk_processing_failed',
                                'chunk_index': i,
                                'chunk_length': len(chunk),
                                'processing_time_ms': round(chunk_time * 1000, 2),
                                'error': chunk_result.get('error')
                            }
                        }
                    )
                    failed_chunks += 1
                    # Still add empty results to maintain order? We'll skip adding anything for failed chunks.
                    continue
                chunk_summaries.append(chunk_result.get("summary", ""))
                discussion_points_all.extend(chunk_result.get("discussion_points", []))
                action_items_all.extend(chunk_result.get("action_items", []))

                logger.info(
                    f"Chunk {i+1} processed successfully",
                    extra={
                        'correlation_id': correlation_id,
                        'extra_fields': {
                            'component': 'meeting_summary_service',
                            'event': 'chunk_processing_success',
                            'chunk_index': i,
                            'chunk_length': len(chunk),
                            'processing_time_ms': round(chunk_time * 1000, 2),
                            'summary_length': len(chunk_result.get("summary", "")),
                            'discussion_points_count': len(chunk_result.get("discussion_points", [])),
                            'action_items_count': len(chunk_result.get("action_items", []))
                        }
                    }
                )

            chunk_processing_time = time.time() - chunk_processing_start

            if failed_chunks == len(chunks):
                logger.error(
                    "All chunks failed to summarize",
                    extra={
                        'correlation_id': correlation_id,
                        'extra_fields': {
                            'component': 'meeting_summary_service',
                            'event': 'chunked_summarization_all_chunks_failed',
                            'total_chunks': len(chunks),
                            'failed_chunks': failed_chunks,
                            'chunk_processing_time_ms': round(chunk_processing_time * 1000, 2)
                        }
                    }
                )
                return {
                    "summary": "",
                    "discussion_points": [],
                    "action_items": [],
                    "error": "All chunks failed to summarize"
                }

            logger.info(
                f"Successfully summarized {len(chunks) - failed_chunks}/{len(chunks)} chunks",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'meeting_summary_service',
                        'event': 'chunked_summarization_chunk_processing_complete',
                        'total_chunks': len(chunks),
                        'successful_chunks': len(chunks) - failed_chunks,
                        'failed_chunks': failed_chunks,
                        'chunk_processing_time_ms': round(chunk_processing_time * 1000, 2)
                    }
                }
            )

            # Combine chunk summaries
            combine_start = time.time()
            combined_summary = "\n\n".join([s for s in chunk_summaries if s])
            # Deduplicate discussion points and action items (preserve order)
            seen_dp = set()
            unique_dp = []
            for dp in discussion_points_all:
                if dp not in seen_dp:
                    seen_dp.add(dp)
                    unique_dp.append(dp)
            seen_ai = set()
            unique_ai = []
            for ai in action_items_all:
                if ai not in seen_ai:
                    seen_ai.add(ai)
                    unique_ai.append(ai)
            combine_time = time.time() - combine_start

            logger.debug(
                f"Combined results: {len(unique_dp)} unique discussion points, {len(unique_ai)} unique action items",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'meeting_summary_service',
                        'event': 'results_combined',
                        'combined_summary_length': len(combined_summary),
                        'unique_discussion_points': len(unique_dp),
                        'unique_action_items': len(unique_ai),
                        'combine_time_ms': round(combine_time * 1000, 2)
                    }
                }
            )

            # If we have only one chunk, we can return the combined result directly
            if len(chunks) == 1 and failed_chunks == 0:
                logger.info(
                    "Single chunk processed, returning chunk result",
                    extra={
                        'correlation_id': correlation_id,
                        'extra_fields': {
                            'component': 'meeting_summary_service',
                            'event': 'single_chunk_shortcut',
                            'reason': 'only_one_chunk_no_failures'
                        }
                    }
                )
                return {
                    "summary": combined_summary,
                    "discussion_points": unique_dp,
                    "action_items": unique_ai
                }

            # Otherwise, we need to synthesize a final summary from the chunk-level results
            logger.info(
                "Synthesizing final summary from chunk-level results",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'meeting_summary_service',
                        'event': 'final_synthesis_start',
                        'chunk_count': len(chunks),
                        'successful_chunks': len(chunks) - failed_chunks
                    }
                }
            )

            # Prepare input for final synthesis: we have combined summary, discussion points, action items
            # We'll ask the LLM to produce a concise summary, deduplicated points, etc.
            system_prompt = "You are a helpful assistant that only outputs valid JSON and does not include any additional text, explanation, or thinking process."
            prompt = f"""You are given multiple summaries, discussion points, and action items from different chunks of a meeting transcript.
Please produce a single coherent summary, merge discussion points and action items (removing duplicates), and output in the required JSON format.

Required format:
{{
  "summary": "2-3 sentence meeting summary",
  "discussion_points": ["point 1", "point 2"],
  "action_items": ["action 1", "action 2"]
}}

Use only information provided. Do not invent anything.

Chunk-level summaries:
{combined_summary}

Chunk-level discussion points:
{chr(10).join(['- ' + dp for dp in unique_dp]) if unique_dp else "None"}

Chunk-level action items:
{chr(10).join(['- ' + ai for ai in unique_ai]) if unique_ai else "None"}

"""
            logger.debug(
                f"Calling LLM for final synthesis",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'meeting_summary_service',
                        'event': 'final_synthesis_llm_call_start',
                        'combined_summary_length': len(combined_summary),
                        'discussion_points_count': len(unique_dp),
                        'action_items_count': len(unique_ai)
                    }
                }
            )

            synthesis_start = time.time()
            result = llm_gateway.generate_completion(
                prompt=prompt,
                max_tokens=1500,
                temperature=0.0,
                system_prompt=system_prompt
            )
            synthesis_time = time.time() - synthesis_start

            if not result["success"]:
                logger.error(
                    f"LLM failed to generate final synthesis: {result.get('error')}",
                    extra={
                        'correlation_id': correlation_id,
                        'extra_fields': {
                            'component': 'meeting_summary_service',
                            'event': 'final_synthesis_llm_call_failed',
                            'error': result.get('error'),
                            'llm_time_ms': round(synthesis_time * 1000, 2)
                        }
                    }
                )
                # Fallback: return the combined chunk-level results (they are already in correct format)
                logger.warning(
                    "Falling back to combined chunk-level results",
                    extra={
                        'correlation_id': correlation_id,
                        'extra_fields': {
                            'component': 'meeting_summary_service',
                            'event': 'final_synthesis_fallback_used',
                            'reason': 'llm_call_failed'
                        }
                    }
                )
                return {
                    "summary": combined_summary,
                    "discussion_points": unique_dp,
                    "action_items": unique_ai
                }

            text = result["text"].strip()
            logger.debug(f"LLM raw synthesis response: {text[:500]}")

            # Log LLM usage for synthesis
            usage = result.get("usage", {})
            logger.debug(
                f"LLM synthesis usage: {usage}",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'meeting_summary_service',
                        'event': 'final_synthesis_llm_usage',
                        'prompt_tokens': usage.get('prompt_tokens', 0),
                        'completion_tokens': usage.get('completion_tokens', 0),
                        'total_tokens': usage.get('total_tokens', 0)
                    }
                }
            )

            # Try to extract JSON object from the text
            data = self._extract_json_object(text)
            if data is not None:
                # Ensure expected fields exist and are of correct type
                summary = str(data.get("summary", "")) if data.get("summary") is not None else ""
                discussion_points = data.get("discussion_points", [])
                action_items = data.get("action_items", [])
                if not isinstance(discussion_points, list):
                    discussion_points = []
                if not isinstance(action_items, list):
                    action_items = []
                # Ensure each item is string
                discussion_points = [str(p) for p in discussion_points if p is not None]
                action_items = [str(a) for a in action_items if a is not None]
                logger.debug(f"Final parsed summary: {summary[:100]}")
                logger.debug(f"Final discussion points count: {len(discussion_points)}")
                logger.debug(f"Final action items count: {len(action_items)}")
                # Validate that the summary is not reasoning and that we have discussion points and action items
                if self._is_reasoning_text(summary) or not discussion_points or not action_items:
                    logger.warning(
                        f"LLM returned invalid meeting summary via synthesis: reasoning text or missing fields",
                        extra={
                            'correlation_id': correlation_id,
                            'extra_fields': {
                                'component': 'meeting_summary_service',
                                'event': 'final_synthesis_validation_failed',
                                'reason': 'reasoning_text_or_missing_fields',
                                'is_reasoning_text': self._is_reasoning_text(summary),
                                'has_discussion_points': bool(discussion_points),
                                'has_action_items': bool(action_items)
                            }
                        }
                    )
                    # Fallback to combined chunk-level results
                    return {
                        "summary": combined_summary,
                        "discussion_points": unique_dp,
                        "action_items": unique_ai
                    }

                total_time = time.time() - (split_start if 'split_start' in locals() else time.time())
                logger.info(
                    f"Chunked summarization successful",
                    extra={
                        'correlation_id': correlation_id,
                        'extra_fields': {
                            'component': 'meeting_summary_service',
                            'event': 'chunked_summarization_success',
                            'total_time_ms': round(total_time * 1000, 2),
                            'split_time_ms': round(split_time * 1000, 2) if 'split_time' in locals() else 0,
                            'chunk_processing_time_ms': round(chunk_processing_time * 1000, 2) if 'chunk_processing_time' in locals() else 0,
                            'combine_time_ms': round(combine_time * 1000, 2) if 'combine_time' in locals() else 0,
                            'synthesis_time_ms': round(synthesis_time * 1000, 2),
                            'llm_time_ms': round(synthesis_time * 1000, 2),
                            'summary_length': len(summary),
                            'discussion_points_count': len(discussion_points),
                            'action_items_count': len(action_items)
                        }
                    }
                )
                return {
                    "summary": summary,
                    "discussion_points": discussion_points,
                    "action_items": action_items
                }
            else:
                logger.warning(
                    f"LLM synthesis response did not contain a valid JSON object: {text[:200]}",
                    extra={
                        'correlation_id': correlation_id,
                        'extra_fields': {
                            'component': 'meeting_summary_service',
                            'event': 'final_synthesis_json_parse_failed',
                            'llm_response_preview': text[:200]
                        }
                    }
                )
                # Fallback: try to extract using markers if JSON fails
                marker_result = self._extract_summary_from_markers(text)
                # Validate the marker result as well
                if self._is_reasoning_text(marker_result["summary"]) or not marker_result["discussion_points"] or not marker_result["action_items"]:
                    logger.warning(
                        f"LLM returned invalid meeting summary via marker fallback: reasoning text or missing fields",
                        extra={
                            'correlation_id': correlation_id,
                            'extra_fields': {
                                'component': 'meeting_summary_service',
                                'event': 'final_synthesis_marker_validation_failed',
                                'reason': 'reasoning_text_or_missing_fields',
                                'is_reasoning_text': self._is_reasoning_text(marker_result["summary"]),
                                'has_discussion_points': bool(marker_result["discussion_points"]),
                                'has_action_items': bool(marker_result["action_items"])
                            }
                        }
                    )
                    # Fallback to combined chunk-level results
                    return {
                        "summary": combined_summary,
                        "discussion_points": unique_dp,
                        "action_items": unique_ai
                    }

                total_time = time.time() - (split_start if 'split_start' in locals() else time.time())
                logger.info(
                    f"Chunked summarization successful via marker fallback",
                    extra={
                        'correlation_id': correlation_id,
                        'extra_fields': {
                            'component': 'meeting_summary_service',
                            'event': 'chunked_summarization_marker_success',
                            'total_time_ms': round(total_time * 1000, 2),
                            'split_time_ms': round(split_time * 1000, 2) if 'split_time' in locals() else 0,
                            'chunk_processing_time_ms': round(chunk_processing_time * 1000, 2) if 'chunk_processing_time' in locals() else 0,
                            'combine_time_ms': round(combine_time * 1000, 2) if 'combine_time' in locals() else 0,
                            'synthesis_time_ms': round(synthesis_time * 1000, 2),
                            'llm_time_ms': round(synthesis_time * 1000, 2),
                            'summary_length': len(marker_result["summary"]),
                            'discussion_points_count': len(marker_result["discussion_points"]),
                            'action_items_count': len(marker_result["action_items"])
                        }
                    }
                )
                return marker_result
        except Exception as e:
            total_time = time.time() - (split_start if 'split_start' in locals() else time.time())
            logger.error(
                f"Unexpected error generating final synthesis: {e}",
                extra={
                    'correlation_id': correlation_id,
                    'extra_fields': {
                        'component': 'meeting_summary_service',
                        'event': 'chunked_summarization_exception',
                        'error': str(e),
                        'error_type': type(e).__name__,
                        'total_time_ms': round(total_time * 1000, 2) if 'total_time' in locals() else 0
                    }
                },
                exc_info=True
            )
            # Fallback to combined chunk-level results
            return {
                "summary": combined_summary,
                "discussion_points": unique_dp,
                "action_items": unique_ai
            }

# Create a singleton instance for use throughout the application
meeting_summary_service = MeetingSummaryService()