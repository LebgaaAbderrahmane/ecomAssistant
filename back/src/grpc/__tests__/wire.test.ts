// What really crosses the boundary: proto-loader drops a field or enum name it does not know.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { loadSync } from '@grpc/proto-loader';
import { join } from 'node:path';
import { loaderOptions, PROTO_ROOT } from '../proto';
import { toToolResponse } from '../toolResponse';
import { TOOL_ERROR_CODES } from '../../modules/ai/tools/errorCodes';

const definition = loadSync(
  [join(PROTO_ROOT, 'agent/v1/agent.proto'), join(PROTO_ROOT, 'tools/v1/tool.proto')],
  loaderOptions,
) as Record<string, any>;

const processMessage = definition['ecomassistant.agent.v1.AgentService'].ProcessMessage;
const executeTool = definition['ecomassistant.tools.v1.ToolService'].ExecuteTool;

const sendRequest = (value: object) =>
  processMessage.requestDeserialize(processMessage.requestSerialize(value));
const sendResponse = (value: object) =>
  executeTool.responseDeserialize(executeTool.responseSerialize(value));

describe('ProcessMessage request on the wire', () => {
  it('carries the trigger and the merchant settings', () => {
    const received = sendRequest({
      conversationId: 'conv-1',
      trigger: 'TRIGGER_HANDBACK',
      settings: { failedTurnLimit: 4, shopName: 'Dar Sneakers', tone: 'formal', defaultLanguage: 'derdja' },
    });

    assert.equal(received.trigger, 'TRIGGER_HANDBACK');
    assert.equal(received.settings.failedTurnLimit, 4);
    assert.equal(received.settings.shopName, 'Dar Sneakers');
    assert.equal(received.settings.tone, 'formal');
    assert.equal(received.settings.defaultLanguage, 'derdja');
  });

  it('keeps an unset failed turn limit unset', () => {
    const received = sendRequest({ trigger: 'TRIGGER_ORDER_CREATED', settings: {} });

    assert.equal(received.trigger, 'TRIGGER_ORDER_CREATED');
    assert.equal(received.settings.failedTurnLimit, undefined);
  });
});

describe('ExecuteTool response on the wire', () => {
  it('a failed tool carries its error code', () => {
    const received = sendResponse(
      toToolResponse({ success: false, error: 'Product "X" is out of stock', errorCode: 'OUT_OF_STOCK' }),
    );

    assert.equal(received.success, false);
    assert.equal(received.outcome, 'OUTCOME_UNSPECIFIED');
    assert.equal(received.errorCode, 'ERROR_CODE_OUT_OF_STOCK');
    assert.equal(received.error, 'Product "X" is out of stock');
    assert.equal(received.dataJson, '{}');
  });

  it('a missing item keeps its outcome next to the code', () => {
    const received = sendResponse(
      toToolResponse({
        success: false,
        outcome: 'NOT_FOUND',
        errorCode: 'NOT_FOUND',
        error: 'No such product',
        data: { query: 'nike' },
      }),
    );

    assert.equal(received.outcome, 'OUTCOME_NOT_FOUND');
    assert.equal(received.errorCode, 'ERROR_CODE_NOT_FOUND');
    assert.equal(received.dataJson, '{"query":"nike"}');
  });

  it('a successful tool has no error code', () => {
    const received = sendResponse(toToolResponse({ success: true, data: { orderId: 'o1' } }));

    assert.equal(received.outcome, 'OUTCOME_SUCCESS');
    assert.equal(received.errorCode, 'ERROR_CODE_UNSPECIFIED');
    assert.equal(received.error, '');
  });

  it('every error code of back exists in the proto', () => {
    for (const errorCode of TOOL_ERROR_CODES) {
      const received = sendResponse(toToolResponse({ success: false, error: 'x', errorCode }));

      assert.equal(received.errorCode, `ERROR_CODE_${errorCode}`);
    }
  });
});
