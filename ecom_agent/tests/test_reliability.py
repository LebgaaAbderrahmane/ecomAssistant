"""Shutdown, the reused Postgres connection and Health (#79)."""
import os
import signal
import subprocess
import sys
import threading
import time
from pathlib import Path

import grpc
import psycopg
import pytest

import db
import server
from grpc_gen.agent.v1 import agent_pb2, agent_pb2_grpc

SERVING = agent_pb2.HealthResponse.STATUS_SERVING
NOT_SERVING = agent_pb2.HealthResponse.STATUS_NOT_SERVING
# Nothing listens on port 1.
DOWN_URL = "postgresql://agent@127.0.0.1:1/ecom"


@pytest.fixture(autouse=True)
def no_cached_connection():
    db.close()
    yield
    db.close()


class FakeConnection:
    def __init__(self) -> None:
        self.closed = False
        self.dead = False

    def execute(self, sql, params=None):
        if self.dead:
            self.closed = True
            raise psycopg.OperationalError("server closed the connection unexpectedly")
        return self

    def fetchone(self):
        return {"id": "m1"}

    def close(self) -> None:
        self.closed = True


@pytest.fixture
def connections(monkeypatch) -> list[FakeConnection]:
    opened: list[FakeConnection] = []

    def connect(*args, **kwargs):
        opened.append(FakeConnection())
        return opened[-1]

    monkeypatch.setattr(psycopg, "connect", connect)
    monkeypatch.setenv("DATABASE_URL", "postgresql://agent@db/ecom")
    return opened


def test_two_messages_are_read_on_one_connection(connections):
    assert db.get_message("m1") == {"id": "m1"}
    assert db.get_message("m2") == {"id": "m1"}

    assert len(connections) == 1


def test_a_broken_connection_is_replaced_in_the_same_read(connections):
    db.get_message("m1")
    connections[0].dead = True

    assert db.get_message("m2") == {"id": "m1"}
    assert len(connections) == 2


def test_a_message_read_from_a_down_database_fails_the_call_so_back_retries(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", DOWN_URL)
    monkeypatch.setattr(server, "_authorized", lambda metadata: True)
    context = type("Context", (), {"invocation_metadata": lambda self: []})()

    with pytest.raises(psycopg.OperationalError):
        server.AgentService(None).ProcessMessage(agent_pb2.ProcessMessageRequest(message_id="m1"), context)


@pytest.mark.skipif(not os.environ.get("TEST_DATABASE_URL"), reason="TEST_DATABASE_URL is not set")
def test_postgres_ending_the_connection_heals_by_itself(monkeypatch):
    url = os.environ["TEST_DATABASE_URL"]
    monkeypatch.setenv("DATABASE_URL", url)
    assert db.ping()
    with psycopg.connect(url, autocommit=True) as admin:
        ended = admin.execute(
            "SELECT pg_terminate_backend(pid, 5000) FROM pg_stat_activity WHERE application_name = %s",
            (db.APPLICATION_NAME,),
        ).fetchall()
    assert ended == [(True,)]

    assert db.ping()


@pytest.mark.parametrize(("database_up", "status"), [(True, SERVING), (False, NOT_SERVING)])
def test_health_follows_the_database(monkeypatch, database_up, status):
    monkeypatch.setattr(db, "ping", lambda: database_up)

    assert server.AgentService(None).Health(agent_pb2.HealthRequest(), None).status == status


@pytest.mark.parametrize("url", ["", DOWN_URL])
def test_ping_is_false_without_a_reachable_database(monkeypatch, url):
    monkeypatch.setenv("DATABASE_URL", url)

    assert db.ping() is False


def test_the_kept_connection_has_a_time_limit_and_no_prepared_query(monkeypatch):
    asked = {}

    def connect(url, **kwargs):
        asked.update(kwargs)
        return FakeConnection()

    monkeypatch.setattr(psycopg, "connect", connect)
    monkeypatch.setenv("DATABASE_URL", "postgresql://agent@db/ecom")
    db.ping()

    assert "statement_timeout" in asked["options"]
    # A prepared query fails for good after a column type changes.
    assert asked["prepare_threshold"] is None


def test_a_hung_health_check_does_not_take_a_second_thread(monkeypatch):
    entered, release = threading.Event(), threading.Event()

    def hang(*args):
        entered.set()
        release.wait(5)

    monkeypatch.setattr(db, "_fetch_one", hang)
    monkeypatch.setenv("DATABASE_URL", "postgresql://agent@db/ecom")
    first = threading.Thread(target=db.ping)
    first.start()
    try:
        assert entered.wait(5)
        assert db.ping() is False
    finally:
        release.set()
        first.join()


# A real process: a signal handler only works in the main thread.
_SLOW_AGENT = """
import sys, time
import server
from grpc_gen.agent.v1 import agent_pb2

class Slow(server.AgentService):
    def ProcessMessage(self, request, context):
        print("started", flush=True)
        time.sleep(2)
        return agent_pb2.ProcessMessageResponse(text="done")

server._build_agent_service = lambda: Slow(None)
server.serve(sys.argv[1])
"""


def test_sigterm_lets_the_running_turn_end_and_takes_no_new_call(tmp_path):
    address = f"unix:{tmp_path}/agent.sock"
    agent = subprocess.Popen(
        [sys.executable, "-c", _SLOW_AGENT, address],
        cwd=Path(__file__).resolve().parents[1], stdout=subprocess.PIPE, text=True,
    )
    try:
        with grpc.insecure_channel(address) as channel:
            grpc.channel_ready_future(channel).result(timeout=10)
            stub = agent_pb2_grpc.AgentServiceStub(channel)
            running = stub.ProcessMessage.future(agent_pb2.ProcessMessageRequest(), timeout=10)
            assert agent.stdout.readline() == "started\n"
            agent.send_signal(signal.SIGTERM)

            with pytest.raises(grpc.RpcError) as refused:
                # The signal takes a moment to arrive.
                for _ in range(50):
                    stub.Health(agent_pb2.HealthRequest(), timeout=1)
                    time.sleep(0.02)

            # CANCELLED: the call landed while the server was closing. back retries both.
            assert refused.value.code() in (grpc.StatusCode.UNAVAILABLE, grpc.StatusCode.CANCELLED)
            assert running.result().text == "done"
        assert agent.wait(timeout=10) == 0
    finally:
        agent.kill()
