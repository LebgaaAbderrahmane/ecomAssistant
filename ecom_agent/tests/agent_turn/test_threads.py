"""The gRPC server runs Turns on several threads at once, all with the default model."""
import json
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest
from pydantic_ai import models

from turn.run import run_turn

from .helpers import NOT_SAID, customer_says

THREADS = 10
TURNS = 60


class FakeGroq(BaseHTTPRequestHandler):
    """Answers every chat request with the same text. It is a valid Understood, so both LLM calls accept it."""

    protocol_version = "HTTP/1.1"  # keeps the connection open, like the real API

    def do_POST(self) -> None:
        self.rfile.read(int(self.headers["Content-Length"]))
        time.sleep(0.02)  # long enough for the Turns to overlap
        message = {"role": "assistant", "content": json.dumps(NOT_SAID)}
        body = json.dumps({
            "id": "1", "object": "chat.completion", "created": 1, "model": "fake",
            "choices": [{"index": 0, "finish_reason": "stop", "message": message}],
        }).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args) -> None:
        pass


@pytest.fixture
def groq_on_localhost(monkeypatch):
    server = ThreadingHTTPServer(("127.0.0.1", 0), FakeGroq)
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, daemon=True).start()
    for name in ("GOOGLE_API_KEY", "GEMINI_API_KEY"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("GROQ_API_KEY", "fake")
    monkeypatch.setenv("GROQ_BASE_URL", f"http://127.0.0.1:{server.server_port}")
    # The only requests go to the server above.
    monkeypatch.setattr(models, "ALLOW_MODEL_REQUESTS", True)
    yield
    server.shutdown()
    server.server_close()


def test_turns_on_many_threads_can_all_use_the_default_model(groq_on_localhost, make_deps):
    deps = make_deps(None, None)

    def turn(number: int) -> str:
        return run_turn(customer_says("salam", conversation_id=f"c{number}"), deps).reply

    with ThreadPoolExecutor(max_workers=THREADS) as pool:
        replies = list(pool.map(turn, range(TURNS)))

    assert replies == [json.dumps(NOT_SAID)] * TURNS
