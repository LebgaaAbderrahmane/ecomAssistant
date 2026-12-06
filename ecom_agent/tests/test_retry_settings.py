"""The settings that make a retry safe: the idempotency key and the deadline of a call to back."""
import tools.grpc
from grpc_gen.tools.v1 import tool_pb2


class FakeStub:
    def __init__(self) -> None:
        self.requests: list = []
        self.timeouts: list = []

    def ExecuteTool(self, request, metadata=None, timeout=None):
        self.requests.append(request)
        self.timeouts.append(timeout)
        return tool_pb2.ExecuteToolResponse(success=True, data_json="{}")


def test_call_tool_sends_the_message_id_as_the_idempotency_key(monkeypatch):
    stub = FakeStub()
    monkeypatch.setattr(tools.grpc, "_get_stub", lambda: stub)

    with tools.grpc.tool_identity(conversation_id="c1", merchant_id="mer1", customer_id="cus1", message_id="m42"):
        tools.grpc.call_tool("createOrder", {"quantity": 1})

    assert stub.requests[0].idempotency_key == "m42"
    assert stub.requests[0].identity.conversation_id == "c1"


def test_call_tool_without_a_message_id_sends_an_empty_key(monkeypatch):
    stub = FakeStub()
    monkeypatch.setattr(tools.grpc, "_get_stub", lambda: stub)

    with tools.grpc.tool_identity(conversation_id="c1"):
        tools.grpc.call_tool("searchProducts", {})

    assert stub.requests[0].idempotency_key == ""


def test_call_tool_sets_a_deadline(monkeypatch):
    stub = FakeStub()
    monkeypatch.setattr(tools.grpc, "_get_stub", lambda: stub)

    with tools.grpc.tool_identity(conversation_id="c1"):
        tools.grpc.call_tool("searchProducts", {})

    assert stub.timeouts == [15]
