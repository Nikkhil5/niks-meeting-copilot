import json
import os
import time
from typing import AsyncIterator, Dict, Any, Optional
from dotenv import load_dotenv, find_dotenv
import logging

logger = logging.getLogger(__name__)

class LLMDGatewayError(Exception):
    """Custom exception for LLM gateway errors."""

class LLMGateway:
    """Communicates with OpenAI-compatible LLM providers (Gemini, OpenRouter, Groq)."""

    _PROVIDER_DEFAULTS = {
        "gemini": (
            "https://generativelanguage.googleapis.com/v1beta/openai",
            ("GOOGLE_API_KEY", "GEMINI_API_KEY"),
            ("GEMINI_MODEL",),
            "gemini-2.5-flash",
        ),
        "openrouter": (
            "https://openrouter.ai/api/v1",
            ("OPENROUTER_API_KEY", "open_router_key"),
            ("OPENROUTER_MODEL",),
            "google/gemini-2.5-flash-lite",
        ),
        "groq": (
            "https://api.groq.com/openai/v1",
            ("GROQ_API_KEY", "LLM_API_KEY"),
            ("GROQ_MODEL",),
            "openai/gpt-oss-20b",
        ),
    }

    @classmethod
    def _resolve_provider(cls) -> str:
        explicit = os.getenv("LLM_PROVIDER", "").strip().lower()
        if explicit in cls._PROVIDER_DEFAULTS:
            return explicit
        if os.getenv("GOOGLE_API_KEY") or os.getenv("GEMINI_API_KEY"):
            return "gemini"
        if os.getenv("OPENROUTER_API_KEY") or os.getenv("open_router_key"):
            return "openrouter"
        return "groq"

    @staticmethod
    def _first_env(keys: tuple[str, ...]) -> Optional[str]:
        for key in keys:
            val = os.getenv(key)
            if val:
                return val
        return None

    def __init__(self, base_url: Optional[str] = None, api_key: Optional[str] = None, model: Optional[str] = None):
        """
        Initialize the LLM gateway client.

        Supports Gemini, OpenRouter, and Groq via OpenAI-compatible endpoints,
        selected by LLM_PROVIDER (or auto-detected from environment keys).
        """
        load_dotenv(find_dotenv())

        self.provider = self._resolve_provider()
        default_url, key_vars, model_vars, default_model = self._PROVIDER_DEFAULTS[self.provider]

        env_base_url = os.getenv("LLM_BASE_URL") or (os.getenv("GROQ_BASE_URL") if self.provider == "groq" else None)
        self.base_url = (base_url or env_base_url or default_url).rstrip('/')
        self.api_key = api_key or self._first_env(key_vars)
        self.model = model or self._first_env(model_vars) or default_model

        # Set up HTTP client with increased timeout for longer transcript summarization
        import httpx
        self.client = httpx.Client(
            base_url=self.base_url,
            timeout=httpx.Timeout(300.0, connect=10.0),  # increased read timeout to 300 seconds (5 minutes)
        )

        # Test connection on initialization
        self._test_connection()

    def _test_connection(self):
        """Test connection to the LLM gateway."""
        try:
            # For Groq/OpenAI-compatible, test HTTP connection
            start_time = time.time()
            response = self.client.get("/")
            response_time = time.time() - start_time

            logger.info(
                f"LLM gateway (Groq) connection test: {response.status_code}",
                extra={
                    'extra_fields': {
                        'component': 'llm_gateway',
                        'event': 'connection_test',
                        'status_code': response.status_code,
                        'response_time_ms': round(response_time * 1000, 2),
                        'base_url': self.base_url
                    }
                }
            )
        except Exception as e:
            logger.warning(
                f"Could not connect to LLM gateway during initialization: {e}",
                extra={
                    'extra_fields': {
                        'component': 'llm_gateway',
                        'event': 'connection_test_failed',
                        'error': str(e),
                        'error_type': type(e).__name__,
                        'base_url': self.base_url
                    }
                }
            )
            # Don't raise here - allow lazy connection so service can be instantiated
            # even if gateway is temporarily unavailable

    def _prepare_headers(self) -> Dict[str, str]:
        """Prepare headers for LLM gateway requests."""
        headers = {
            "Content-Type": "application/json",
        }
        if self.api_key:
            # Use Bearer token as typical for OpenAI-compatible APIs
            headers["Authorization"] = f"Bearer {self.api_key}"
        return headers

    def generate_completion(
        self,
        prompt: str,
        max_tokens: int = 500,
        temperature: float = 0.7,
        system_prompt: Optional[str] = None
    ) -> Dict[str, Any]:
        """
        Generate a completion from the LLM gateway.

        Args:
            prompt: The user prompt
            max_tokens: Maximum tokens to generate
            temperature: Sampling temperature (0.0 to 1.0)
            system_prompt: Optional system prompt to set behavior

        Returns:
            Dictionary containing the LLM response
        """
        correlation_id = None
        try:
            # Prepare messages
            messages = []
            if system_prompt:
                messages.append({"role": "system", "content": system_prompt})
            messages.append({"role": "user", "content": prompt})

            # Prepare request payload
            # For reasoning models like openai/gpt-oss-20b, we need to ensure
            # we have enough tokens for both reasoning and actual content
            payload = {
                "model": self.model,
                "messages": messages,
                "max_tokens": max_tokens,
                "temperature": temperature,
                "stream": False
            }

            # Prepare headers
            headers = self._prepare_headers()

            # Log request details (without sensitive data)
            logger.info(
                f"Making LLM gateway request to {self.base_url}/chat/completions",
                extra={
                    'extra_fields': {
                        'component': 'llm_gateway',
                        'event': 'request_start',
                        'model': self.model,
                        'max_tokens': max_tokens,
                        'temperature': temperature,
                        'has_system_prompt': bool(system_prompt),
                        'prompt_length': len(prompt),
                        'messages_count': len(messages)
                    }
                }
            )

            # Make the request
            start_time = time.time()
            response = self.client.post(
                "/chat/completions",
                json=payload,
                headers=headers
            )
            request_time = time.time() - start_time

            # Handle response
            if response.status_code != 200:
                logger.error(
                    f"LLM gateway error: {response.status_code} - {response.text}",
                    extra={
                        'extra_fields': {
                            'component': 'llm_gateway',
                            'event': 'request_failed',
                            'status_code': response.status_code,
                            'response_time_ms': round(request_time * 1000, 2),
                            'error_response': response.text[:500]  # Truncate for safety
                        }
                    }
                )
                raise LLMDGatewayError(
                    f"LLM gateway returned status {response.status_code}: {response.text}"
                )

            result = response.json()

            # Extract the generated text
            # For reasoning models, content is in message.content, not message.reasoning
            generated_text = ""
            if "choices" in result and len(result["choices"]) > 0:
                message = result["choices"][0].get("message", {})
                generated_text = message.get("content", "")

            # Extract usage metadata
            usage = result.get("usage", {})

            # Log successful response
            logger.info(
                f"LLM gateway request completed successfully",
                extra={
                    'extra_fields': {
                        'component': 'llm_gateway',
                        'event': 'request_success',
                        'model': self.model,
                        'response_time_ms': round(request_time * 1000, 2),
                        'prompt_tokens': usage.get('prompt_tokens', 0),
                        'completion_tokens': usage.get('completion_tokens', 0),
                        'total_tokens': usage.get('total_tokens', 0),
                        'response_length': len(generated_text),
                        'finish_reason': result.get('choices', [{}])[0].get('finish_reason', 'unknown') if result.get('choices') else 'unknown'
                    }
                }
            )

            return {
                "success": True,
                "text": generated_text.strip(),
                "usage": usage,
                "model": self.model,
                "raw_response": result
            }

        except Exception as e:
            logger.error(
                f"Error in LLM gateway completion: {e}",
                extra={
                    'extra_fields': {
                        'component': 'llm_gateway',
                        'event': 'request_exception',
                        'error': str(e),
                        'error_type': type(e).__name__,
                        'model': self.model
                    }
                },
                exc_info=True
            )
            raise LLMDGatewayError(f"LLM gateway error: {str(e)}")

    def generate_structured_response(
        self,
        prompt: str,
        context: str,
        max_tokens: int = 800,
        temperature: float = 0.3
    ) -> Dict[str, Any]:
        """
        Generate a structured response for Q&A with instructions to cite sources.

        Args:
            prompt: The question to answer
            context: The retrieved context from personal documents
            max_tokens: Maximum tokens to generate
            temperature: Sampling temperature

        Returns:
            Dictionary containing the structured LLM response
        """
        correlation_id = None
        try:
            system_prompt = """You are a helpful assistant that provides concise, accurate answers based only on the provided context. Do not include any additional text, explanation, or thinking process. If you cannot answer based on the context, say so."""

            prompt_text = f"""Based on the following context, please provide a clear and direct answer to the question.

Context:
{context}

Question:
{prompt}

Please provide:
1. A professional answer suitable for a workplace setting
2. A simple explanation that's easy to understand

If the context doesn't contain enough information to answer the question, state that clearly in both responses."""

            # For structured responses, we need more tokens to ensure complete JSON generation
            # especially with reasoning models that consume tokens for reasoning
            effective_max_tokens = max(max_tokens, 1000)  # Ensure at least 1000 tokens for JSON

            # Log request details
            logger.info(
                f"Generating structured LLM response",
                extra={
                    'extra_fields': {
                        'component': 'llm_gateway',
                        'event': 'structured_request_start',
                        'model': self.model,
                        'max_tokens': max_tokens,
                        'effective_max_tokens': effective_max_tokens,
                        'temperature': temperature,
                        'prompt_length': len(prompt),
                        'context_length': len(context),
                        'has_system_prompt': bool(system_prompt)
                    }
                }
            )

            result = self.generate_completion(
                prompt=prompt_text,
                max_tokens=effective_max_tokens,
                temperature=temperature,
                system_prompt=system_prompt
            )

            if not result["success"]:
                logger.error(
                    f"LLM failed to generate structured response: {result.get('error')}",
                    extra={
                        'extra_fields': {
                            'component': 'llm_gateway',
                            'event': 'structured_request_failed',
                            'error': result.get('error'),
                            'model': self.model
                        }
                    }
                )
                return {
                    "success": False,
                    "professional_answer": "",
                    "simple_explanation": "",
                    "usage": {},
                    "model": self.model,
                    "raw_response": None,
                    "error": result.get("error")
                }

            text = result["text"].strip()

            # Try to extract structured response from the text
            # Look for professional answer and simple explanation
            professional_answer = ""
            simple_explanation = ""

            # Try to find marked sections
            if "PROFESSIONAL ANSWER:" in text and "SIMPLE EXPLANATION:" in text:
                try:
                    parts = text.split("PROFESSIONAL ANSWER:", 1)
                    if len(parts) == 2:
                        after_professional = parts[1]
                        if "SIMPLE EXPLANATION:" in after_professional:
                            prof_part, simple_part = after_professional.split("SIMPLE EXPLANATION:", 1)
                            professional_answer = prof_part.strip()
                            simple_explanation = simple_part.strip()
                        else:
                            # No simple explanation marker, treat rest as professional answer
                            professional_answer = after_professional.strip()
                except Exception as e:
                    logger.warning(
                        f"Error parsing marked format: {e}",
                        extra={
                            'extra_fields': {
                                'component': 'llm_gateway',
                                'event': 'structured_response_parse_warning',
                                'error': str(e)
                            }
                        }
                    )
                    # Fallback to treating whole text as professional answer
                    professional_answer = text
            elif "PROFESSIONAL ANSWER:" in text:
                try:
                    professional_answer = text.split("PROFESSIONAL ANSWER:", 1)[1].strip()
                except Exception:
                    professional_answer = text
            elif "SIMPLE EXPLANATION:" in text:
                try:
                    simple_explanation = text.split("SIMPLE EXPLANATION:", 1)[1].strip()
                except Exception:
                    simple_explanation = text
                # If we only have simple explanation, use it for both
                if not professional_answer:
                    professional_answer = simple_explanation
            else:
                # No markers found, treat whole text as professional answer
                professional_answer = text
                # Generate a simple explanation by making it more concise
                if len(professional_answer) > 100:
                    simple_explanation = professional_answer[:100] + "..."
                else:
                    simple_explanation = professional_answer

            # Log successful structured response
            logger.info(
                f"Structured LLM response generated successfully",
                extra={
                    'extra_fields': {
                        'component': 'llm_gateway',
                        'event': 'structured_request_success',
                        'model': self.model,
                        'professional_answer_length': len(professional_answer),
                        'simple_explanation_length': len(simple_explanation),
                        'usage': result.get("usage", {}),
                        'has_professional_answer': bool(professional_answer.strip()),
                        'has_simple_explanation': bool(simple_explanation.strip())
                    }
                }
            )

            return {
                "success": True,
                "professional_answer": professional_answer,
                "simple_explanation": simple_explanation,
                "usage": result.get("usage", {}),
                "model": self.model,
                "raw_response": result.get("raw_response")
            }

        except Exception as e:
            logger.error(
                f"Unexpected error in structured response: {e}",
                extra={
                    'extra_fields': {
                        'component': 'llm_gateway',
                        'event': 'structured_request_exception',
                        'error': str(e),
                        'error_type': type(e).__name__,
                        'model': self.model
                    }
                },
                exc_info=True
            )
            raise LLMDGatewayError(f"LLM gateway error: {str(e)}")

    async def generate_completion_stream(
        self,
        prompt: str,
        max_tokens: int = 500,
        temperature: float = 0.3,
        system_prompt: Optional[str] = None,
        timeout_seconds: float = 45.0,
    ) -> AsyncIterator[str]:
        """Stream answer tokens incrementally from the locked Gemini 3.5 Flash Lite model."""
        import httpx

        messages = []
        if system_prompt:
            messages.append({"role": "system", "content": system_prompt})
        messages.append({"role": "user", "content": prompt})

        payload = {
            "model": self.model,
            "messages": messages,
            "max_tokens": max_tokens,
            "temperature": temperature,
            "stream": True,
        }
        headers = self._prepare_headers()

        async with httpx.AsyncClient(
            base_url=self.base_url,
            timeout=httpx.Timeout(timeout_seconds, connect=10.0),
        ) as client:
            async with client.stream("POST", "/chat/completions", json=payload, headers=headers) as response:
                if response.status_code != 200:
                    body = await response.aread()
                    raise LLMDGatewayError(
                        f"LLM streaming failed ({response.status_code}): {body.decode('utf-8', errors='replace')}"
                    )

                async for line in response.aiter_lines():
                    if not line or not line.startswith("data:"):
                        continue
                    data_str = line[5:].strip()
                    if data_str == "[DONE]":
                        break
                    try:
                        chunk = json.loads(data_str)
                    except json.JSONDecodeError:
                        continue
                    choices = chunk.get("choices") or []
                    if not choices:
                        continue
                    delta = choices[0].get("delta") or {}
                    token = delta.get("content")
                    if token:
                        yield token


# Create a singleton instance for use throughout the application
llm_gateway = LLMGateway()