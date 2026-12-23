from app.streaming import ThinkFilter


def run(chunks: list[str]) -> str:
    think = ThinkFilter()
    return "".join(think.feed(chunk) for chunk in chunks) + think.flush()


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


def test_the_mark_for_document_text_is_removed():
    assert run(["<think>hm</think><for_", "document>\nWe launch", " in May.</for_document>"]) == (
        "We launch in May."
    )
