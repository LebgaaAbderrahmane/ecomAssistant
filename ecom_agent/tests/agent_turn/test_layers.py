import ast
from pathlib import Path

import pytest

TURN = Path(__file__).resolve().parents[2] / "turn"

# core is pure: it may import only these. A new import there must be added here on purpose.
CORE_ALLOWED = ("pydantic", "typing", "enum", "dataclasses", "datetime", "decimal", "re", "unicodedata", "turn.core")

FORBIDDEN = {
    "ai": ("turn.infra", "turn.run"),
    "infra": ("turn.ai", "turn.run"),
}


def _imports(path: Path) -> set[str]:
    names = set()
    for node in ast.walk(ast.parse(path.read_text())):
        if isinstance(node, ast.Import):
            names.update(a.name for a in node.names)
        elif isinstance(node, ast.ImportFrom):
            names.add(node.module if node.level == 0 else f"<relative import> {node.module or ''}")
    return names


def _under(name: str, packages: tuple[str, ...]) -> bool:
    return any(name == p or name.startswith(p + ".") for p in packages)


def _imports_in(part: str) -> set[tuple[str, str]]:
    files = sorted((TURN / part).rglob("*.py"))
    assert files
    return {(str(f.relative_to(TURN)), name) for f in files for name in _imports(f)}


def test_core_imports_only_the_allowed_modules():
    bad = {(f, name) for f, name in _imports_in("core") if not _under(name, CORE_ALLOWED)}
    assert bad == set()


@pytest.mark.parametrize("part", sorted(FORBIDDEN))
def test_part_does_not_import_the_forbidden_parts(part):
    bad = {(f, name) for f, name in _imports_in(part) if _under(name, FORBIDDEN[part])}
    assert bad == set()
