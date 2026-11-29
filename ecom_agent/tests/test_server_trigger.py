"""The log of a trigger the old graph ignores."""
import logging

import pytest

import server
from grpc_gen.agent.v1 import agent_pb2
from test_server_retry import FakeContext


@pytest.mark.parametrize(
    ("trigger", "name"),
    [
        (agent_pb2.ProcessMessageRequest.TRIGGER_ORDER_CREATED, "TRIGGER_ORDER_CREATED"),
        # A newer back may send a trigger these stubs do not know.
        (99, "99"),
    ],
)
def test_an_ignored_trigger_is_logged_by_name(caplog, trigger, name):
    service = server.AgentService(app=None, guard=None)
    request = agent_pb2.ProcessMessageRequest(conversation_id="c1", trigger=trigger)

    with caplog.at_level(logging.INFO, logger="ecom_agent.server"):
        response = service.ProcessMessage(request, FakeContext())

    assert response == agent_pb2.ProcessMessageResponse()
    assert f"trigger {name} ignored for conversation=c1" in caplog.text
