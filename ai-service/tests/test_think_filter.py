import asyncio

from app.streaming import PING, AnswerSplitter, ThinkFilter, with_pings


def split(chunks: list[str], is_draft: bool | None = None) -> tuple[str, str]:
    """What is said in the chat, and the text for the document."""
    think, splitter = ThinkFilter(), AnswerSplitter(is_draft)
    parts = [part for chunk in chunks for part in splitter.feed(think.feed(chunk))]
    parts += splitter.feed(think.flush(), last=True)
    said, draft = ("".join(text for kind, text in parts if kind is wanted) for wanted in (False, True))
    return said, draft


def run(chunks: list[str]) -> str:
    said, draft = split(chunks)
    assert draft == ""
    return said


def test_text_without_reasoning_passes_through():
    assert run(["Hello ", "world"]) == "Hello world"


def test_reasoning_block_is_removed():
    assert run(["<think>plan the answer</think>\n\nThe answer."]) == "The answer."


def test_tags_split_across_chunks_are_removed():
    assert run(["<thi", "nk>secret</th", "ink>Vis", "ible"]) == "Visible"


def test_unclosed_reasoning_is_dropped():
    assert run(["Start. <think>never closed"]) == "Start. "


def test_text_that_only_looks_like_a_tag_is_kept():
    assert run(["a <thin", "g> b"]) == "a <thing> b"
    assert run(["a <for", " b", " <for_doc"]) == "a <for b <for_doc"


def test_text_for_the_document_is_told_apart_even_when_marks_are_split():
    chunks = ["<think>hm</think>An intro:\n<for_", "document>\nWe launch", " in May.</for_doc", "ument>\nShorter?"]
    assert split(chunks) == ("An intro:\n\n\nShorter?", "We launch in May.")
    # A model that forgets the closing mark.
    assert split(["<for_document>We launch", " in May."]) == ("", "We launch in May.")


def test_an_answer_that_is_all_one_kind_only_loses_its_marks():
    chunks = ["<for_document>\nOne", " two</for_document>"]
    assert split(chunks, is_draft=True) == ("", "One two")
    assert split(chunks, is_draft=False) == ("One two", "")


def test_long_silences_are_filled_with_pings():
    async def slow():
        yield "a"
        await asyncio.sleep(0.2)
        yield "b"

    async def read() -> list[str]:
        return [event async for event in with_pings(slow(), seconds=0.02)]

    events = asyncio.run(read())
    assert PING in events
    assert [event for event in events if event != PING] == ["a", "b"]


def test_stopping_the_answer_stops_the_model():
    stopped = []

    async def endless():
        try:
            yield "a"
            await asyncio.sleep(60)
        finally:
            stopped.append(True)

    async def read_one() -> None:
        events = with_pings(endless())
        assert await anext(events) == "a"
        await events.aclose()
        await asyncio.sleep(0)

    asyncio.run(read_one())
    assert stopped == [True]
