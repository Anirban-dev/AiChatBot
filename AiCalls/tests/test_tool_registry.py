"""Tool registry: every LLM tool lives under `tools/`, plus schema gating."""

import json

from tools import registry

BASE_TOOLS = {"web_search", "scrape_url", "run_python"}
VECTOR_TOOL = "vector_db_search"


def test_all_llm_tools_are_registered():
    assert set(registry.get_tools("large")) == BASE_TOOLS | {VECTOR_TOOL}


def test_vector_db_is_only_available_for_capable_modes():
    for mode in ("large", "thinking", "critiq"):
        assert registry.is_vector_db_available(mode) is True
        assert VECTOR_TOOL in registry.get_tools(mode)

    assert registry.is_vector_db_available("small") is False
    assert VECTOR_TOOL not in registry.get_tools("small")


def test_vector_db_is_hidden_when_the_chat_has_no_documents():
    tools = registry.get_tools("large", include_vector_db=False)
    schemas = registry.get_schemas("large", include_vector_db=False)

    assert VECTOR_TOOL not in tools
    assert all(
        schema["function"]["name"] != VECTOR_TOOL for schema in schemas
    )


def test_schemas_are_openai_function_definitions():
    schemas = registry.get_schemas("large")

    assert len(schemas) == 4
    for schema in schemas:
        assert schema["type"] == "function"
        assert "name" in schema["function"]
        assert "parameters" in schema["function"]


def test_catalog_matches_runtime_tools_and_schemas():
    catalog = registry.get_tool_catalog()

    assert {tool["name"] for tool in catalog} == set(registry.get_tools("large"))
    for tool in catalog:
        assert tool["source"] == "native"
        assert tool["description"]
        assert tool["parameters"]["type"] == "object"
        assert tool["category"]
        assert tool["modes"] == ["large", "thinking", "critiq"]

    by_name = {tool["name"]: tool for tool in catalog}
    assert by_name[VECTOR_TOOL]["requires_documents"] is True
    assert by_name["run_python"]["requires_documents"] is False


def test_extract_tool_code_only_handles_run_python():
    assert registry.extract_tool_code(
        "run_python", json.dumps({"code": "print(1)"})
    ) == "print(1)"
    assert registry.extract_tool_code("web_search", '{"code": "x"}') is None
    assert registry.extract_tool_code("run_python", "not-json") is None
    assert registry.extract_tool_code("run_python", '{"code": 1}') is None
    assert registry.extract_tool_code("run_python", None) is None


def test_extract_web_search_urls_deduplicates():
    output = "\n".join(
        [
            "URL: https://example.com/a",
            "URL: https://example.com/b",
            "URL: https://example.com/a",
            "not a url",
        ]
    )

    assert registry.extract_web_search_urls(output) == [
        "https://example.com/a",
        "https://example.com/b",
    ]
    assert registry.extract_web_search_urls("") == []
