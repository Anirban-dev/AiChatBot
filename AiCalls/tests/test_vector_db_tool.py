"""The vector-search tool is a thin adapter; formatting stays unit-testable."""

from langchain_core.documents import Document

from tools import vector_db_search as tool_module
from tools.vector_db_search import _format_results


def test_empty_results_message():
    assert _format_results([]) == (
        "No relevant documents found in the uploaded files for this chat."
    )


def test_results_include_source_and_content():
    results = [
        Document(page_content="alpha", metadata={"source": "a.pdf"}),
        Document(page_content="beta", metadata={"source": "b.txt"}),
    ]

    rendered = _format_results(results)

    assert "Found 2 relevant snippet(s):" in rendered
    assert "Source: a.pdf | Content:\nalpha" in rendered
    assert "Source: b.txt | Content:\nbeta" in rendered


def test_missing_source_falls_back_to_unknown():
    rendered = _format_results([Document(page_content="x", metadata={})])
    assert "Source: Unknown" in rendered


def test_long_content_is_truncated_for_the_context_window():
    rendered = _format_results(
        [Document(page_content="x" * 500, metadata={"source": "a.pdf"})]
    )

    assert "x" * tool_module._MAX_SNIPPET_CHARS + "..." in rendered
    assert "x" * (tool_module._MAX_SNIPPET_CHARS + 1) not in rendered
