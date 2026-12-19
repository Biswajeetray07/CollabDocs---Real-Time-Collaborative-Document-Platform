"""Sends one sample request to the running service and prints the streamed events.

Usage (from ai-service/, with the service running):  python -m scripts.try_chat [card]
"""

import sys

import httpx

from app.config import get_settings

SAMPLE_TEXT = """Q3 launch plan

We will launch the mobile app on 14 May. Priya owns the store listing and Tom owns the
release notes. The team decided to drop the tablet layout from this release. We still need
to agree on the pricing for the business plan and whether to run a beta first."""

card = sys.argv[1] if len(sys.argv) > 1 else "summarise"
body = {
    "workspaceId": "local-test",
    "card": card,
    "tone": "formal" if card == "change_tone" else None,
    "messages": [{"role": "user", "content": f"Run the {card} card"}],
    "document": {
        "id": "local-doc",
        "title": "Q3 launch plan",
        "text": SAMPLE_TEXT,
        "selection": "The team decided to drop the tablet layout from this release.",
        "canEdit": True,
    },
}
headers = {"X-Internal-Token": get_settings().ai_service_token.get_secret_value()}

with httpx.stream("POST", "http://127.0.0.1:8000/chat", json=body, headers=headers, timeout=180) as response:
    print("HTTP", response.status_code)
    for line in response.iter_lines():
        if line:
            print(line)
