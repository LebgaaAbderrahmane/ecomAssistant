import logging
import os
from pathlib import Path

from dotenv import load_dotenv

_PROJECT_ROOT = Path(__file__).resolve().parent
load_dotenv(_PROJECT_ROOT / ".env")

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

# Shared with back. Both sides refuse to start without it.
INTERNAL_API_KEY = os.environ.get("INTERNAL_API_KEY", "")
# A longer message is cut here: it only costs tokens and time.
MAX_MESSAGE_CHARS = 4000


def check_internal_key() -> None:
    if INTERNAL_API_KEY in ("", "dev-internal-key"):
        raise RuntimeError("INTERNAL_API_KEY is missing or public: set the same private value for back and the agent")
