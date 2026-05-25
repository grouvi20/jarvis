"""
OpenAI-compatible LLM client for JARVIS.

Primary backend is the user's OmniRoute gateway. The class intentionally exposes
an Anthropic-like `messages.create(...)` surface because the original project was
written around that shape; this keeps the rest of JARVIS small and stable.
"""

from __future__ import annotations

import json
import os
from dataclasses import dataclass
from typing import Any, Iterable, Optional

import httpx

OMNIROUTE_BASE_URL = os.getenv("OMNIROUTE_BASE_URL", "https://freelance-gid.online/v1").rstrip("/")
OMNIROUTE_API_KEY = os.getenv("OMNIROUTE_API_KEY", "") or os.getenv("ANTHROPIC_API_KEY", "")
OMNIROUTE_MODEL = os.getenv("OMNIROUTE_MODEL", "zo/zo:anthropic/claude-opus-4-7")
OMNIROUTE_FAST_MODEL = os.getenv("OMNIROUTE_FAST_MODEL", OMNIROUTE_MODEL)
OMNIROUTE_VISION_MODEL = os.getenv("OMNIROUTE_VISION_MODEL", OMNIROUTE_MODEL)


@dataclass
class Usage:
    input_tokens: int = 0
    output_tokens: int = 0


@dataclass
class TextBlock:
    text: str
    type: str = "text"


@dataclass
class OmniRouteResponse:
    content: list[TextBlock]
    usage: Usage
    raw: dict[str, Any]


def _message_content_to_openai(content: Any) -> Any:
    if isinstance(content, str):
        return content
    if not isinstance(content, list):
        return str(content)

    converted: list[dict[str, Any]] = []
    for part in content:
        if not isinstance(part, dict):
            converted.append({"type": "text", "text": str(part)})
            continue
        ptype = part.get("type")
        if ptype == "text":
            converted.append({"type": "text", "text": part.get("text", "")})
        elif ptype == "image":
            source = part.get("source", {}) or {}
            media_type = source.get("media_type", "image/png")
            data = source.get("data", "")
            converted.append({
                "type": "image_url",
                "image_url": {"url": f"data:{media_type};base64,{data}"},
            })
        elif ptype == "image_url":
            converted.append(part)
        else:
            converted.append({"type": "text", "text": json.dumps(part)})
    return converted


def _messages_to_openai(messages: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    return [
        {"role": m.get("role", "user"), "content": _message_content_to_openai(m.get("content", ""))}
        for m in messages
    ]


def _extract_text(data: dict[str, Any]) -> str:
    choices = data.get("choices") or []
    if not choices:
        return ""
    message = choices[0].get("message") or {}
    content = message.get("content")
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "".join(p.get("text", "") for p in content if isinstance(p, dict))
    return ""


class _Messages:
    def __init__(self, owner: "AsyncOmniRoute"):
        self._owner = owner

    async def create(
        self,
        *,
        model: Optional[str] = None,
        max_tokens: int = 512,
        system: Optional[str] = None,
        messages: list[dict[str, Any]],
        temperature: float = 0.7,
        **kwargs: Any,
    ) -> OmniRouteResponse:
        openai_messages: list[dict[str, Any]] = []
        if system:
            openai_messages.append({"role": "system", "content": system})
        openai_messages.extend(_messages_to_openai(messages))

        payload: dict[str, Any] = {
            "model": model or self._owner.default_model,
            "messages": openai_messages,
            "max_tokens": max_tokens,
            "temperature": temperature,
            "stream": True,
        }
        if "response_format" in kwargs:
            payload["response_format"] = kwargs["response_format"]

        text = ""
        final_usage = Usage()
        async with httpx.AsyncClient(timeout=self._owner.timeout) as client:
            async with client.stream(
                "POST",
                f"{self._owner.base_url}/chat/completions",
                headers={
                    "Authorization": f"Bearer {self._owner.api_key}",
                    "Content-Type": "application/json",
                    "Accept": "text/event-stream",
                },
                json=payload,
            ) as response:
                response.raise_for_status()
                async for line in response.aiter_lines():
                    line = line.strip()
                    if not line or not line.startswith("data:"):
                        continue
                    raw = line[5:].strip()
                    if raw == "[DONE]":
                        break
                    try:
                        event = json.loads(raw)
                    except json.JSONDecodeError:
                        continue
                    choices = event.get("choices") or []
                    if choices:
                        delta = choices[0].get("delta") or {}
                        chunk = delta.get("content")
                        if isinstance(chunk, str):
                            text += chunk
                    usage = event.get("usage") or {}
                    if usage:
                        final_usage = Usage(
                            input_tokens=int(usage.get("prompt_tokens", 0) or 0),
                            output_tokens=int(usage.get("completion_tokens", 0) or 0),
                        )

        return OmniRouteResponse(content=[TextBlock(text=text)], usage=final_usage, raw={})


class AsyncOmniRoute:
    def __init__(self, api_key: Optional[str] = None, base_url: Optional[str] = None, default_model: Optional[str] = None, timeout: float = 120.0):
        self.api_key = api_key or OMNIROUTE_API_KEY
        self.base_url = (base_url or OMNIROUTE_BASE_URL).rstrip("/")
        self.default_model = default_model or OMNIROUTE_MODEL
        self.timeout = timeout
        self.messages = _Messages(self)


async def test_omniroute(api_key: Optional[str] = None) -> bool:
    client = AsyncOmniRoute(api_key=api_key)
    if not client.api_key:
        return False
    response = await client.messages.create(
        model=OMNIROUTE_FAST_MODEL,
        max_tokens=16,
        messages=[{"role": "user", "content": "Reply with OK."}],
    )
    return bool(response.content and response.content[0].text.strip())
