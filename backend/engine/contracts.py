import json
from functools import lru_cache
from pathlib import Path

CONTRACTS = Path(__file__).resolve().parent.parent / "contracts"


@lru_cache(maxsize=None)
def load_schema(name: str) -> dict:
    return json.loads((CONTRACTS / name).read_text(encoding="utf-8"))
