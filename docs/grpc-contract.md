# gRPC Contract

Service-to-service boundary between the backend (`back`) and the Python agent
(`ecom_agent`). Both sides read the same `.proto` files from
`contracts/proto/` (see [docs/grpc-ts-loading.md](grpc-ts-loading.md)).

| Service | Package | Served by | Reached as | Host port |
| --- | --- | --- | --- | --- |
| `AgentService` | `ecomassistant.agent.v1` | ecom_agent | `agent:50052` | none (internal only) |
| `ToolService` | `ecomassistant.tools.v1` | back | `back:50051` | none (internal only) |

Both ports are container-internal. They are never published to the host
(docker-compose exposes only HTTP/API ports).

## Authentication

Every RPC except `AgentService.Health` requires the internal shared secret:

    authorization: Bearer <INTERNAL_API_KEY>

The same `INTERNAL_API_KEY` is used on both services (set once in `.env`).
`AgentService.Health` is intentionally unauthenticated so orchestration tooling
(the ecom_agent container healthcheck) can probe liveness without the key.
`ToolService.Health` *does* require auth — the container healthcheck for back
uses the HTTP `/health` endpoint instead.

## Health semantics

Health is a single unary RPC on both services:

    rpc Health(HealthRequest) returns (HealthResponse);
    message HealthResponse { Status status = 1; }  // STATUS_SERVING = 1

### AgentService.Health

- **No auth required.**
- Returns `STATUS_SERVING` when the agent's Postgres answers, else `STATUS_NOT_SERVING`. It checks no LLM and not `back`.
- Probed by `ecom_agent/healthcheck.py` (docker healthcheck) every 30s.

### ToolService.Health

- **Auth required** (`authorization: Bearer INTERNAL_API_KEY`).
- Returns `STATUS_SERVING` unconditionally once bound; `PERMISSION_DENIED` if
  the auth header is missing/invalid.

`STATUS_NOT_SERVING` is defined in the proto for future use; neither service
currently emits it (liveness, not readiness).

## ToolService.ExecuteTool

    rpc ExecuteTool(ExecuteToolRequest) returns (ExecuteToolResponse);

### Request

| Field | Type | Notes |
| --- | --- | --- |
| `tool_name` | string | One of the 12 contract tools (below). |
| `entities_json` | string | JSON object of agent-supplied arguments. |
| `identity` | Identity | `conversation_id` (required), `merchant_id`, `customer_id`. |
| `idempotency_key` | string | Same value on every try of the same order. The agent sends the Draft id with `createOrder` only, because a Draft spans many messages (ADR 0007). Empty means the caller has none. Only `createOrder` reads it: it makes one order per key and returns the first order on a repeat. |

`identity` selects the conversation row, which is the **authoritative scope**:
merchant/customer are materialized from the row, and a mismatched
`merchant_id`/`customer_id` is rejected (cross-tenant guard).

### Deadline

Every `ExecuteTool` call has a deadline. The agent sets 15 s
(`TOOL_TIMEOUT_SECONDS` in `ecom_agent/tools/grpc.py`), because the product
search calls an LLM inside `back`. The new agent (`turn/`) passes the time left
in its 8 s Turn instead, never more than 15 s. A call that passes it fails with
`DEADLINE_EXCEEDED`. `back` does not stop a tool that is already running, so a
write may still happen. `createOrder` is safe to repeat with the same
`idempotency_key`.

### Response

Successful gRPC status (0/OK) does **not** mean the tool business step
succeeded. The business outcome is carried in the body:

| Field | Type | Meaning |
| --- | --- | --- |
| `success` | bool | True = tool completed; false = recoverable failure. |
| `outcome` | enum | `OUTCOME_SUCCESS` / `OUTCOME_NOT_FOUND` / `OUTCOME_AMBIGUOUS` / `OUTCOME_UNSPECIFIED`. |
| `data_json` | string | JSON result payload (shapes below). |
| `error` | string | Human/machine-readable failure detail (when `success=false`). |
| `error_code` | enum | Why the tool failed. `ERROR_CODE_UNSPECIFIED` on success. |

`outcome` mapping from the tool layer:

| Backend outcome | Wire `outcome` | When |
| --- | --- | --- |
| `SUCCESS` | `OUTCOME_SUCCESS` | Tool ran and produced data. |
| `NOT_FOUND` | `OUTCOME_NOT_FOUND` | Item definitively absent (empty catalog, no order, unknown wilaya). |
| `AMBIGUOUS` | `OUTCOME_AMBIGUOUS` | Request too vague (reserved; no tool currently emits it). |
| *(absent)* | `OUTCOME_UNSPECIFIED` | Operational failure — bad args, missing context, human take-over gate. |

### `error_code`

Every `success=false` response has one, so an agent can act on the code instead
of the `error` text. The agent (`turn/infra/back.py`) maps it to typed results. `back` keeps the list in `modules/ai/tools/errorCodes.ts`.

| Wire `error_code` | When |
| --- | --- |
| `ERROR_CODE_INVALID_ARGUMENT` | A tool argument is missing or wrong (including a missing, unknown or foreign `variantId` on `createOrder` and `modifyOrder`). |
| `ERROR_CODE_NOT_FOUND` | No such product, order, conversation or delivery cost. |
| `ERROR_CODE_UNKNOWN_COMMUNE` | `createOrder` / `modifyOrder`: the commune is not known, or not in that wilaya. |
| `ERROR_CODE_OUT_OF_STOCK` | `createOrder` / `modifyOrder`: the product or chosen option is out of stock (error names the product and option). The `turn/` agent also treats `ERROR_CODE_NOT_FOUND` from `createOrder` (the product is gone) the same way: it tells the customer the product (and option) is no longer available. |
| `ERROR_CODE_ORDER_ALREADY_CANCELLED` | `cancelOrder`, `confirmOrder`: the order is already cancelled. The `turn/` agent treats it as "the order is cancelled" for both: it tells the customer the order is cancelled. Also answered when a parallel call cancelled the order between the read and the write. |
| `ERROR_CODE_NO_PENDING_ORDER` | `confirmOrder`, `cancelOrder`, `modifyOrder`: the order can no longer change. `modifyOrder` and `cancelOrder` accept only `PENDING` and `CONFIRMED` orders with no `trackingNumber` (a chat order is `CONFIRMED` right after the yes); `confirmOrder` accepts only `PENDING` (a `CONFIRMED` order is a success). Anything from `SHIPPED` on, or a parcel (`trackingNumber`), is refused. `modifyOrder` also answers it for a `CANCELLED` or missing order. |
| `ERROR_CODE_HUMAN_TAKEOVER` | A read tool was refused (see below). |
| `ERROR_CODE_INTERNAL` | The tool crashed. |
| `ERROR_CODE_ORDER_CHANGED` | `modifyOrder`: the order in `back` is not the `expected` one and does not already match the requested state. The agent reads the order again. |

### gRPC status codes (hard errors)

Hard errors short-circuit the body with a non-OK status. These are contractually
stable:

| Code | Name | Meaning |
| --- | --- | --- |
| 3 | `INVALID_ARGUMENT` | Unknown tool name; tool not part of the agent contract; `identity.conversation_id` missing; `entities_json` is not a JSON object; merchant/customer id does not match the conversation. |
| 5 | `NOT_FOUND` | Conversation row or customer row not found. |
| 7 | `PERMISSION_DENIED` | Missing/invalid `INTERNAL_API_KEY` on the call. |
| 13 | `INTERNAL` | Unexpected execution failure (exception inside the handler). |

The recoverable-vs-hard split is deliberate: **business** failures (`NOT_FOUND`,
missing order, out of stock) come back as OK + `outcome`; **transport** failures
(bad identity, unknown tool, auth) come back as gRPC status codes.

### Recoverable failure payloads

On `success=false` with a gRPC OK status, `data_json` may still carry useful
context:

- `searchProducts` NOT_FOUND → `{"query": "...", "similar": [Product]}` alongside the `error`. `similar` has at most 3 close products in stock; it is empty when nothing is close, and absent when the shop has no products.
- `createOrder` / `modifyOrder` option refusal (`INVALID_ARGUMENT` or `OUT_OF_STOCK`) → `{"productId": "...", "variantId": "...", "optionError": "missing_option" | "unknown_option" | "out_of_stock"}` alongside the `error`, so the agent knows which line it is and can ask again instead of failing the Turn. `variantId` is absent when the line sent none.
- `createOrder` / `modifyOrder` `NOT_FOUND` → `{"productId": "..."}`, the line whose product is gone.
- `createOrder` / `modifyOrder` changed price (`INVALID_ARGUMENT`): a line's `unitPrice` differs from today's → `{"optionError": "price_changed", "productId", "variantId", "unitPrice", "priceChanges": [{"productId", "variantId", "unitPrice"}]}`. `priceChanges` lists every such line; `variantId` is null for a product with no options.
- All other failures → `"{}"` with the explanation in `error`.

### data_json shapes per tool

| Tool | `success=true` `data_json` shape |
| --- | --- |
| `searchProducts` | `{"products": [Product], "more"}` — `Product = {id, name, price, currency, stockStatus, description, imageUrl, options, optionNames}`, where each option is `{variantId, values, label, price, inStock}` (empty for "Default Title"). `more` is true when the list is cut: at 20 products for an empty query, at 5 matches for a search |
| `selectProduct` | `{"productId", "productName", "price", "currency", "stockStatus", "description"}` |
| `getProductDetails` | `{"productId", "productName", "description", "price", "currency", "stockStatus", "category"}` |
| `suggestProducts` | `{"products": [Product], "recommended": true, "basedOn": "preferences" \| "popular"}` |
| `calculateShipping` | `{"wilaya", "cost"}` |
| `checkCommune` | `{"wilaya", "commune"}`, the official names. `UNKNOWN_COMMUNE` when no commune is sure |
| `getOrderStatus` | `{"orderId", "status", "trackingNumber"}` |
| `createOrder` | `{"orderId", "items", "productName", "quantity", "totalAmount", "deliveryCost", "wilaya", "commune", "address", "currency"}` — input takes `items: [{productId, variantId?, quantity, unitPrice?}]`, `wilaya`, `commune`, optional `address`, optional `customerName` (saved as the name of the customer) |
| `confirmOrder` | `{"orderId", "productName", "status"}` |
| `modifyOrder` | `{"orderId", "items", "productName", "quantity", "wilaya", "commune", "address", "deliveryCost", "totalAmount", "currency"}` — input takes optional `items: [{productId, variantId?, quantity, unitPrice?}]` (full list), `wilaya`, `commune`, `address`, `expected: {items, wilaya, commune, address, deliveryCost}` |
| `cancelOrder` | `{"orderId", "productName", "status"}` |
| `escalateConversation` | `{"escalated": true, "reason"}` or `{"escalated": false}` (already taken over) |

### Human take-over gate

When the conversation `takenOverByHuman` is true, **read tools** are suppressed
and return an OK response with `success=false`,
`outcome=OUTCOME_UNSPECIFIED`, `error_code=ERROR_CODE_HUMAN_TAKEOVER`, `data_json="{}"`, and
`error="Conversation is under human takeover; read tools are suppressed"`.
**Write tools** still execute.

## ToolService.GetConversationContext

    rpc GetConversationContext(GetConversationContextRequest) returns (GetConversationContextResponse);

What `back` knows about a conversation. The agent is meant to call it at the
start of each customer message, so it sees data it did not create itself (a
Shopify order, the confirmation template, merchant messages).

### Request

| Field | Type | Notes |
| --- | --- | --- |
| `identity` | `Identity` | `conversation_id` is required. `merchant_id` / `customer_id` are checked against the conversation if set. |
| `message_limit` | `int32` | Recent messages to return. `0` means 20. Capped at 50. |

### Response

| Field | Type | Notes |
| --- | --- | --- |
| `customer` | `CustomerContext` | `name`, `language`, `wilaya`, `commune`. Empty string when unknown. |
| `current_order` | `OrderContext` | From `Conversation.currentOrderId`. Unset when there is none. Carries `items` (`repeated OrderLine`: `product_id`, `product_name`, `variant_id`, `option_label`, `quantity`, `unit_price`), totals, delivery cost, address, status, tracking number, and currency. |
| `current_product` | `ProductContext` | From `Conversation.currentProductId`. Unset when there is none. |
| `messages` | `repeated ContextMessage` | The last `message_limit` messages, oldest first, with `sender` (`SENDER_CUSTOMER`, `SENDER_AI`, `SENDER_MERCHANT`), `text` and `created_at` (ISO 8601, UTC). It includes the message being processed. |

`SENDER_AI` covers both the agent's replies and back's own templates (the order
confirmation). Merchant messages sent from the phone are not saved yet, so they
are missing.

### gRPC status codes

| Code | When |
| --- | --- |
| `PERMISSION_DENIED` | Missing or wrong `INTERNAL_API_KEY`. |
| `INVALID_ARGUMENT` | Empty `conversation_id`, or `merchant_id` / `customer_id` does not match the conversation. |
| `NOT_FOUND` | The conversation does not exist. |
| `INTERNAL` | Unexpected error while reading. |

## AgentService.ProcessMessage

    rpc ProcessMessage(ProcessMessageRequest) returns (ProcessMessageResponse);

| Field | Type | Notes |
| --- | --- | --- |
| `message_id` | string | Inbound WhatsApp message row id. Required for a customer message (empty → `NOT_FOUND`). Empty for the other triggers. |
| `conversation_id` | string | Conversation scope; the key of the agent's Session. |
| `merchant_id` / `customer_id` | string | Scoped identity for tool calls. |
| `trigger` | enum | Why `back` calls (below). |
| `settings` | `AgentSettings` | The merchant's settings that the agent reads. |

`AgentSettings`:

| Field | Type | Notes |
| --- | --- | --- |
| `failed_turn_limit` | optional int32 | Failed Turns in a row before the agent escalates. From `AgentConfig.escalationThreshold`. Unset when the merchant has no settings or the value is below 1; the agent then uses 3. |
| `shop_name` | string | `Merchant.shopName`. |
| `tone` | string | `friendly` or `formal`. The agent reads any other value as `friendly`. |
| `default_language` | string | `auto`, `derdja`, `french` or `arabic`. The agent reads any other value as `auto`. |

### Triggers

| `trigger` | `back` sends it when | What `back` does with the answer |
| --- | --- | --- |
| `TRIGGER_UNSPECIFIED` | Never. Callers from before the field. The agent reads it as a customer message. | As below. |
| `TRIGGER_CUSTOMER_MESSAGE` | A customer message arrives. | Uses `decision` (next table). |
| `TRIGGER_FOLLOW_UP` | Never yet (no follow-ups). | Not defined yet. |
| `TRIGGER_ORDER_CREATED` | A website order (Shopify webhook or `simulate-order`) is `PENDING`, so it needs COD confirmation. For a `CONFIRMED` one `back` sends `TRIGGER_ORDER_CONFIRMED` instead. Not sent while WhatsApp is not connected. Chat orders do not send it. | Ignores it. `back` sends the confirmation message itself. |
| `TRIGGER_ORDER_CONFIRMED` | A website order came in already `CONFIRMED` (paid). | Ignores it. The agent reads the current order, like a handback, but keeps its unread messages. |
| `TRIGGER_HANDBACK` | The merchant gives a held Conversation back to the agent: resolves its escalation (`POST /escalations/:id/resolve` or `resolve-all`), or resumes it (`PATCH /orders/bulk-hold` with `hold: false`). | Ignores it. The customer gets no message. The agent reads the current order and sets its Session from it. |

The two event triggers (`ORDER_CREATED`, `HANDBACK`):

- Go through the `message` queue, so a failed call is retried (5 tries).
- Are skipped while a human owns the Conversation.
- Carry no order id. The agent reads the current order with `GetConversationContext`.
- Have a 10 s deadline. A customer message call has 20 s: 10 s for the turn lock, 8 s for the Turn and a margin (`back/src/grpc/agentDeadline.ts`). On a deadline the job fails and is retried.
- Keep their place between the customer messages of the Conversation ([architecture.md](architecture.md) section 4.6.1).

The agent runs a Turn for `TRIGGER_ORDER_CREATED` and for `TRIGGER_HANDBACK` and answers an empty response for both. For a handback the Turn reads the current order with `GetConversationContext` (the conversation identity, a deadline of the time left in the Turn) and sets its Session from it. If that read fails or the Turn has no time left, nothing is saved or counted and the agent answers the gRPC status `UNAVAILABLE`. `back` rejects the call (`agent.client.ts`), the job fails and the `message` queue sends it again: `MESSAGE_JOB_ATTEMPTS` = 5 with an exponential backoff of 20 s (`back/src/queues/messageQueueOptions.ts`). After the 5th failure the job is dropped, so the Session stays as it was until the customer's next message. It still ignores `TRIGGER_FOLLOW_UP`.

### Decisions

`decision` controls what the backend does with the reply:

| Decision | Meaning |
| --- | --- |
| `DECISION_REPLY` | Agent produced `text`; backend sends it to the customer and persists it. With `image_url`, the text is the caption of this photo. An empty `text` means a later message already got the answer: backend sends nothing. |
| `DECISION_ESCALATE` | Agent wants a human (or `run_turn()` crashed); backend sets `takenOverByHuman`. The agent also sets `escalate_reason` (`refund`, `angry`, `asked_human`, `stuck`, `not_understood`) and a short `text` for the customer; `back` sends the text, then hands the chat over and saves the reason for the merchant. With no text or no reason (a crash), `back` uses its own text and `agent_error`. |

Auth failure → `UNAUTHENTICATED` (code 16); a customer message with an empty `message_id` → `NOT_FOUND` (5).

Busy conversation → gRPC status `UNAVAILABLE` (14): another Turn of the same conversation did not finish within `TURN_LOCK_TIMEOUT_SECONDS`. `back` should retry. This is a status code, not the decision `DECISION_UNAVAILABLE` (which `back` treats as an escalation). Do not mix them: a busy conversation must not go to a human.

The agent also answers `UNAVAILABLE` for a customer message it could not answer (a model or a tool failed). It keeps the message, and `back` must send it again. After the last try `back` hands the chat to a human.

The same `message_id` twice gives the same decision and text. The agent saves the result of the first Turn and returns it on a repeat, without running the graph again. See [architecture.md](architecture.md) section 6.2.1.

## Observability

Structured logs (pino, JSON) are emitted for every RPC with the following
fields:

| Field | ToolService.ExecuteTool | AgentService.ProcessMessage |
| --- | --- | --- |
| `area` | `grpc` | `grpc` |
| `rpc` | `ToolService.ExecuteTool` | `AgentService.ProcessMessage` |
| `tool` | tool name | — |
| `conversationId` | conversation id | conversation id |
| `outcome` | `OUTCOME_*` or `OK` on status OK | `decision` |
| `messageId` | — | message id |
| `trigger` | — | trigger |
| `errorCode` | `ERROR_CODE_*` | — |
| `ms` | handler elapsed ms | call elapsed ms |
| `code` | gRPC status code (errors only) | gRPC status code (errors only) |

Sensitive ids in `logger`/`grpcLogger` bindings are redacted (authorization
headers, keys); message *text* is never logged on the wire.