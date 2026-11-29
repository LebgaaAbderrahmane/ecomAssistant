import ast
from pathlib import Path

import pytest

TURN = Path(__file__).resolve().parents[2] / "turn"

# core is pure: no LLM, no DB, no gRPC, and nothing from the other parts.
FORBIDDEN = {
    "core": ("turn.ai", "turn.infra", "turn.run", "pydantic_ai", "grpc", "grpc_gen", "psycopg", "tools"),
    "ai": ("turn.infra", "turn.run"),
    "infra": ("turn.ai", "turn.run"),
}


def _imports(path: Path) -> set[str]:
    names = set()
    for node in ast.walk(ast.parse(path.read_text())):
        if isinstance(node, ast.Import):
            names.update(a.name for a in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module:
            names.add(node.module)
    return names


@pytest.mark.parametrize("part", sorted(FORBIDDEN))
def test_part_imports_only_what_it_may(part):
    files = sorted((TURN / part).rglob("*.py"))
    assert files
    bad = {
        f"{f.relative_to(TURN)}: {name}"
        for f in files
        for name in _imports(f)
        if any(name == ban or name.startswith(ban + ".") for ban in FORBIDDEN[part])
    }
    assert bad == set()
