"""Checks ai-service/.env without printing any secret, and asks each Groq model one tiny question.

Usage (from ai-service/):  python -m scripts.check_env
"""

import sys

import httpx
from pydantic import ValidationError

from app.config import Settings
from app.models import GROQ_MODELS, GroqModel

PLACEHOLDERS = {"", "<your_api_key>", "your_api_key", "changeme"}
GROQ_URL = "https://api.groq.com/openai/v1/chat/completions"


def check_groq(key: str, model: GroqModel) -> str | None:
    """Prints whether the model answers, with this account's limits. Returns the problem, if any."""
    body = {
        "model": model.name,
        "messages": [{"role": "user", "content": "Say OK."}],
        "max_tokens": 100,
        **model.options,
    }
    try:
        reply = httpx.post(GROQ_URL, json=body, headers={"Authorization": f"Bearer {key}"}, timeout=30)
    except httpx.HTTPError as error:
        return f"{model.name}: Groq could not be reached ({type(error).__name__})"
    if reply.status_code != 200:
        reasons = {401: "the key is not accepted", 404: "no such model", 429: "its limit is reached"}
        return f"{model.name}: HTTP {reply.status_code}, {reasons.get(reply.status_code, 'refused')}"
    limits = {
        name: reply.headers.get(f"x-ratelimit-{name}", "?")
        for name in ("remaining-requests", "limit-requests", "limit-tokens")
    }
    print(
        f"  {model.label}: works. Requests left today: {limits['remaining-requests']} of "
        f"{limits['limit-requests']}; tokens a minute: {limits['limit-tokens']}"
    )
    return None


try:
    settings = Settings()
except ValidationError as error:
    print("Problems in .env:")
    for issue in error.errors(include_input=False):
        field = ".".join(str(part) for part in issue["loc"]).upper()
        print(f"  {field}: {issue['msg']}")
    sys.exit(1)

key = settings.nvidia_api_key.get_secret_value().strip().strip("'\"")
key_ok = key.lower() not in PLACEHOLDERS and len(key) >= 20
problems = []
if not key_ok:
    problems.append("NVIDIA_API_KEY looks empty or like a placeholder")
if settings.ai_fallback_model == settings.ai_model:
    problems.append("AI_FALLBACK_MODEL is the same as AI_MODEL")

print(f"NVIDIA_API_KEY:     {'set' if key_ok else 'NOT OK'}")
print("AI_SERVICE_TOKEN:   set (32+ characters)")
print(f"AI_MODEL:           {settings.ai_model}")
print(f"AI_FALLBACK_MODEL:  {settings.ai_fallback_model or '(none)'}")
print(f"NVIDIA_BASE_URL:    {settings.nvidia_base_url or '(default NVIDIA endpoint)'}")
print(f"Output tokens: {settings.ai_max_output_tokens}, document chars: {settings.max_document_chars}")

if settings.groq_api_key is None:
    print("GROQ_API_KEY:       (none: everything is answered by NVIDIA)")
else:
    print("GROQ_API_KEY:       set")
    groq_key = settings.groq_api_key.get_secret_value()
    checks = [check_groq(groq_key, model) for model in GROQ_MODELS.values()]
    problems += [problem for problem in checks if problem]

for problem in problems:
    print(f"Problem: {problem}")
sys.exit(1 if problems else 0)
