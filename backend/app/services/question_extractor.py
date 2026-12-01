import re
import logging
from typing import List, Dict, Any
from dataclasses import dataclass

logger = logging.getLogger(__name__)

@dataclass
class ExtractedQuestion:
    """Represents an extracted question from a transcript."""
    question: str
    context_before: str = ""
    context_after: str = ""
    confidence: float = 1.0

class QuestionExtractor:
    """Extract questions from meeting transcripts."""

    def __init__(self):
        # Simple regex pattern for questions (sentences ending with ?)
        # This captures the question sentence plus some surrounding context
        self.question_pattern = re.compile(
            r'([^.!?]*[.!?])*([^.!?]*\?)',
            re.MULTILINE | re.DOTALL
        )

    def extract_questions(self, transcript_text: str) -> List[ExtractedQuestion]:
        """
        Extract questions from transcript text.

        Args:
            transcript_text: The transcript text to analyze

        Returns:
            List of ExtractedQuestion objects
        """
        if not transcript_text or not transcript_text.strip():
            return []

        questions = []

        # Find all sentences ending with question marks
        # Split by sentence endings and check for ?
        sentences = re.split(r'([.!?]+)', transcript_text)

        i = 0
        while i < len(sentences) - 1:
            sentence = sentences[i]
            delimiter = sentences[i + 1] if i + 1 < len(sentences) else ""

            # Check if this sentence ends with a question mark
            if '?' in delimiter:
                # Reconstruct the full sentence
                full_sentence = sentence + delimiter

                # Get some context (previous and next sentences)
                context_before = ""
                context_after = ""

                if i > 0:
                    context_before = sentences[i-1].strip()
                if i + 2 < len(sentences):
                    context_after = sentences[i+2].strip()

                # Clean up the question
                question_text = full_sentence.strip()
                if question_text:
                    questions.append(ExtractedQuestion(
                        question=question_text,
                        context_before=context_before,
                        context_after=context_after,
                        confidence=0.8  # Simple heuristic confidence
                    ))

            i += 2  # Skip the delimiter

        # Alternative approach: find question marks and expand to sentence boundaries
        used_fallback = False
        if not questions:
            used_fallback = True
            questions = self._extract_questions_by_question_marks(transcript_text)

        logger.info(
            f"Extracted {len(questions)} question(s) from transcript",
            extra={'extra_fields': {
                'component': 'question_extractor', 'event': 'extract_questions',
                'question_count': len(questions),
                'input_chars': len(transcript_text),
                'used_fallback': used_fallback
            }}
        )
        return questions

    def _extract_questions_by_question_marks(self, text: str) -> List[ExtractedQuestion]:
        """Alternative question extraction by finding ? and expanding to sentence boundaries."""
        questions = []

        # Find all question mark positions
        for match in re.finditer(r'\?', text):
            q_pos = match.start()

            # Find sentence start (look backwards for ., !, or start of text)
            start = q_pos
            while start > 0 and text[start-1] not in '.!?':
                start -= 1

            # Find sentence end (look forwards for ., !, or end of text)
            end = q_pos + 1
            while end < len(text) and text[end] not in '.!?':
                end += 1
            # Include the ending punctuation
            if end < len(text):
                end += 1

            sentence = text[start:end].strip()
            if sentence and sentence.endswith('?'):
                # Get context
                context_before = ""
                context_after = ""

                if start > 0:
                    # Find previous sentence boundary
                    prev_start = start
                    while prev_start > 0 and text[prev_start-1] not in '.!?':
                        prev_start -= 1
                    if prev_start > 0:
                        context_before = text[prev_start:start].strip()

                if end < len(text):
                    # Find next sentence boundary
                    next_end = end
                    while next_end < len(text) and text[next_end] not in '.!?':
                        next_end += 1
                    if next_end < len(text):
                        context_after = text[end:next_end].strip()

                questions.append(ExtractedQuestion(
                    question=sentence,
                    context_before=context_before,
                    context_after=context_after,
                    confidence=0.7
                ))

        return questions

    def extract_questions_from_transcript_data(self, transcript_data: Dict[str, Any]) -> List[ExtractedQuestion]:
        """
        Extract questions from AssemblyAI transcript data.

        Args:
            transcript_data: The transcript data from AssemblyAI service

        Returns:
            List of ExtractedQuestion objects
        """
        # Try to get text from utterances first (preserves speaker info)
        if 'utterances' in transcript_data and transcript_data['utterances']:
            # Reconstruct text with speaker labels for better context
            transcript_text = ""
            for utterance in transcript_data['utterances']:
                speaker = utterance.get('speaker', 'Unknown')
                text = utterance.get('text', '')
                transcript_text += f"{speaker}: {text}\n"
        else:
            # Fallback to plain text
            transcript_text = transcript_data.get('text', '')

        return self.extract_questions(transcript_text)