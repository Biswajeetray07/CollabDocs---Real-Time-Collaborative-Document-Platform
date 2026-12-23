"""
Email addresses, phone numbers and links in stored resumes, which are never sent to a model. In the
open resume the frontend has hidden them already, as "[email 1]" (features/resume/private-details.ts,
with the same patterns). Those numbers are its own, so here every detail is just "[email]".
"""

import re

_EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)*", re.ASCII)
_LINK = re.compile(
    r"(?:[Hh]ttps?://|[Ww]ww\.|(?:[A-Za-z\d-]+\.)+"
    r"(?:com|org|net|io|dev|me|in|co|ai|app|edu|info|xyz|tech|page|site|uk|us|de|ca|au)/)"
    r"[^\s<>()\[\]\"'|]*[^\s<>()\[\]\"'|.,;:!?]"
)
_NUMBER = re.compile(r"(?<![\w.])\+?\(?\d[\d \t().-]{7,}\d(?!\w)", re.ASCII)
_TWO_YEARS = re.compile(r"\b(19|20)\d{2}\b.*\b(19|20)\d{2}\b")
_MARK = re.compile(r"\[(email|phone|link) \d+\]")


def has_hidden_details(text: str) -> bool:
    return _MARK.search(text) is not None


def _phone(match: re.Match) -> str:
    digits = sum(character.isdigit() for character in match[0])
    return "[phone]" if 9 <= digits <= 15 and not _TWO_YEARS.search(match[0]) else match[0]


def hide_details(text: str) -> str:
    text = _MARK.sub(r"[\1]", text)
    text = _EMAIL.sub("[email]", text)
    text = _LINK.sub("[link]", text)
    return _NUMBER.sub(_phone, text)
