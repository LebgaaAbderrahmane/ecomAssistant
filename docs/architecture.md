# Architecture

This is the full reference for how EcomAssistant is built today.
It describes the code as it is, including the parts that are weak.
For a short version, read [architecture-essentials.md](architecture-essentials.md).
For what to build next, read [roadmap.md](roadmap.md).
For the list of bugs and risks, read [PROJECT_REPORT.md](PROJECT_REPORT.md).

File paths are relative to the repo root. Facts were checked against the code on branch `dev`.

## Contents

1. [Scope](#1-scope)
2. [System context](#2-system-context)
3. [Services and runtime](#3-services-and-runtime)
4. [Backend (`back/`)](#4-backend-back)
5. [The WhatsApp channel](#5-the-whatsapp-channel)
6. [The agent (`ecom_agent/`)](#6-the-agent-ecom_agent)
7. [The gRPC boundary](#7-the-grpc-boundary)
8. [Main flows](#8-main-flows)
9. [Frontend (`front/`)](#9-frontend-front)
10. [`shared/`, `contracts/`, `landing/`](#10-shared-contracts-landing)
11. [Configuration](#11-configuration)
12. [Cross-cutting concerns](#12-cross-cutting-concerns)
13. [Known gaps](#13-known-gaps)
14. [Glossary](#14-glossary)

---

## 1. Scope

**The product.** A SaaS for Algerian online merchants. Each merchant connects a Shopify store and a WhatsApp number. An AI agent then talks to the merchant's customers.

**The agent does:**
- confirm or cancel cash on delivery (COD) orders,
- answer product questions from the synced catalog,
- give delivery prices by wilaya,
- send hard cases to a human.

**Languages.** Derdja, French and Arabic for customers. The dashboard is in French, English and Arabic.

**Multi-tenant.** One deployment serves many merchants. Every row in the database belongs to a `merchantId`.

**What is built and what is not.** The message loop works end to end. Confirmation messages are sent. Human takeover works as an on/off switch. The Overview uses real summary data (KPIs, charts, needs-attention queue, recent orders). The Inbox covers conversation history, takeover/handback, merchant replies, image sending and editable quick replies; Billing covers trial/subscription state, Chargily checkout, invoices, the agent pause at a plan limit and cancel/reactivate lifecycle. See [section 13](#13-known-gaps).

---

## 2. System context

```mermaid
flowchart LR
    Cust["Customer on WhatsApp"]
    Merch["Merchant in browser"]
    subgraph Platform["EcomAssistant"]
        OW["openwa"]
        BE["back"]
        AG["agent"]
        FE["front"]
        PG[("postgres")]
        RD[("redis")]
    end
    Shop["Shopify"]
    Car["Carriers: Yalidine, Procolis, Noest, Maystro"]
    LLM["Groq and Gemini"]
    Pay["Chargily"]
    Mail["SendGrid"]

    Cust <--> OW
    OW <--> BE
    BE <-->|gRPC| AG
    Merch --> FE --> BE
    BE --> PG
    BE --> RD
    AG --> PG
    AG --> LLM
    BE --> LLM
    Shop <--> BE
    Car <--> BE
    BE --> Pay
    BE --> Mail
```

Notes:
- `back` also calls Gemini. It uses it for voice transcription, image captions, and two catalog tools (`searchProducts`, `suggestProducts`).
- The agent reads Postgres directly, but only one table of `back` (`Message`), with raw SQL (`ecom_agent/db.py`).
- The agent also writes its own rows to Postgres, in a separate schema named `agent`: the Sessions (`agent.sessions`) and one result per message (`agent.turn_results`). Keep them out of `public`: `back` runs `prisma db push` at every start and drops any table in `public` that is not in the Prisma schema (checked). See 6.2.1 and 6.5.
- The agent does not call `openwa`. Only `back` talks to WhatsApp.

---

## 3. Services and runtime

Defined in `docker-compose.yml`.

| Service | Image or build | Host ports | Depends on | Healthcheck |
|---|---|---|---|---|
| `postgres` | `postgres:16.15-alpine` | 5432 | none | `pg_isready` |
| `redis` | `redis:7.4.7-alpine`, append-only file on | 6379 | none | `redis-cli ping` |
| `back` | `back/Dockerfile` (Node 22) | 3000 | postgres, redis (healthy) | none |
| `agent` | `ecom_agent/Dockerfile` (Python 3.12) | none | postgres, redis (healthy), back (started) | gRPC `Health` call every 30 s (database only) |
| `front` | `front/Dockerfile` (Node 22) | 5173 | back | none |
| `openwa` | `OpenWA/Dockerfile` | 2785 | none | HTTP `/api/health/ready` |

Facts to know:
- Host ports are bound to `127.0.0.1`, so other machines cannot reach them. On a server, a reverse proxy with TLS goes in front.
- The gRPC ports 50051 (`back`) and 50052 (`agent`) are not published. Only containers on the Compose network reach them.
- `back` mounts the whole repo as `/app`, `.env` files included. `front` mounts only `front/` and `shared/`, and gets no secrets. Code changes reload without a rebuild.
- `back` runs `prisma db push` at every start, then `tsx watch`. The `front` container runs the Vite dev server. There are no production images yet.
- The `agent` image copies its code in. It has no bind mount, so you rebuild after a change.
- Because 50051 and 50052 are not published, an agent run outside Docker cannot use tools, and `back` cannot reach it. See the local run notes in [architecture-essentials.md](architecture-essentials.md#6-run-it-locally).
- On stop, the agent gets 30 s (`stop_grace_period`): a running Turn ends first (see 6.2).
- Volumes: `postgres_data`, `redis_data`, `openwa_data` (WhatsApp session credentials live here).
- `openwa` gets its admin key from `OPENWA_API_KEY`, only when it has no key yet. To change it later, make a new key in OpenWA, put it in `.env`, then revoke the old one.

---

## 4. Backend (`back/`)

### 4.1 Stack

Node 22, Express 4, TypeScript, Prisma 5 on Postgres, BullMQ 5 on Redis, `@grpc/grpc-js`, zod, pino, passport (Google), bcrypt, Nodemailer (SMTP) with optional SendGrid fallback.
It runs with `tsx`. Tests use the built-in `node:test` runner.

### 4.2 Boot sequence (`back/src/index.ts`)

1. `app.ts` builds the Express app.
2. The four workers are imported. Importing them starts them: `email.worker`, `relay.worker`, `order.worker`, `followUp.worker`.
3. `app.listen(PORT)`. `PORT` comes from `process.env.PORT`, default 3000. `config.port` (from `API_PORT`) is defined but nothing uses it, so setting `API_PORT` has no effect.
4. `startToolServer()` starts the gRPC `ToolService` on `0.0.0.0:50051`. A failure here is logged and does not stop the API.

`email.worker.ts` builds the mail service at import. It uses SMTP when SMTP env vars are set, otherwise SendGrid when `EMAIL_PROVIDER_API_KEY` is set, and otherwise a development log transport. Production throws if no transport is configured; development no longer needs SendGrid to start.

### 4.3 HTTP pipeline (`back/src/app.ts`)

In this order:
1. `cors()` with no options (allows any origin).
2. `express.json()`. It also keeps the raw bytes in `req.rawBody`, which webhook checks need. The body limit is 25 MB on `/whatsapp/webhook` (media comes inside the JSON as base64) and the default 100 KB everywhere else. OpenWA leaves out files over 18 MB (`MEDIA_DOWNLOAD_MAX_BYTES` in `docker-compose.yml`), so a webhook always fits.
3. `cookie-parser`.
4. `passport.initialize()`.
5. `csrfProtection` (see 4.5).
6. `/api-docs` and `/api-docs.json` (Swagger, public).
7. `GET /health`.
8. `/uploads` as static files, no login.
9. The API router (`routes/index.ts`).
10. An error handler that returns `err.message`.

Express 4 does not catch errors thrown inside `async` handlers. One such error stops the whole process. A handler with any code outside a `try/catch` must be wrapped in `asyncHandler` (`lib/asyncHandler.ts`).

An error that nothing catches (`unhandledRejection`, `uncaughtException`) is logged, then `back` stops with exit code 1 (`lib/crashExit.ts`). It first gives the running queue jobs up to 5 seconds to end. Under `tsx watch` (today's `back/Dockerfile`), the container does not restart by itself: `tsx watch` stays alive and waits for a file change. A production image must run `back` without `watch`, so that `restart: unless-stopped` works.

### 4.4 Route map

Mounted in `back/src/routes/index.ts`. "Auth" means the `authenticate` middleware.

| Prefix | Module | Main routes | Auth |
|---|---|---|---|
| `/auth` | `modules/auth` | `signup`, `verify-email`, `login`, `refresh`, `forgot-password`, `reset-password`, `logout`, `logout-all`, `GET /me`, `PATCH /me` (shop name), `PATCH /me/preferences` (dashboard language), `google` | mixed |
| `/orders` | `modules/orders` | `GET /` (filters: `status`, `search`, `dateRange`, `noAnswer=true`), `GET /ids`, `GET /:id`, `PATCH /bulk-status`, `/bulk-hold`, `/bulk-tracking`, `POST /simulate-order` | all except `simulate-order` (dev only) |
| `/store-connection` | `modules/storeConnections` | `GET /status`, then `/shopify/*`: OAuth, order and product webhooks, sync, settings | mixed |
| `/whatsapp` | `modules/whatsapp` | `POST /webhook`, session create, pairing code, reconnect, disconnect, status, `GET /session/qr` (current QR, no session recreate), `GET /events` (SSE), notifications | all except `webhook` |
| `/agent-config` | `modules/agent-config` | `GET /`, `PUT /`, `POST /activate` | yes |
| `/products` | `modules/products` | `GET /`, `GET /ids`, `PATCH /bulk-agent` | yes |
| `/customers` | `modules/customers` | `GET /`, `GET /ids`, `PATCH /bulk-block` | yes |
| `/escalations` | `modules/escalations` | `GET /`, `POST /:id/resolve`, `POST /resolve-all` | yes |
| `/messages` | `modules/fakeMessages` | `POST /fake-messages` | none (dev only) |
| `/billing` | `modules/billing` | `GET /summary`, `POST /checkout`, `POST /cancel`, `POST /reactivate`, `POST /webhook`, `GET /payment/success`, `GET /payment/failure` | `summary`, `checkout`, `cancel`, `reactivate` only |
| `/conversations` | `modules/inbox` | `GET /` (filters: `filter`: `all`, `needs_human`, `escalated`, `mine`; `search`; cursor), `GET/POST /quick-replies`, `PATCH/DELETE /quick-replies/:id`, `GET /:id/messages`, `POST /:id/messages`, `POST /:id/messages/image` (raw image body + `X-Caption`), `POST /:id/messages/:messageId/retry`, `POST /:id/takeover`, `POST /:id/handback`, `POST /:id/read`, `POST /:id/unread` | yes |
| `/delivery` | `modules/delivery` | `status`, `providers`, `config`, `connect`, `disconnect`, `GET/PUT /wilaya-costs`, `ship-order/:orderId`, `tracking/:number`, `POST /webhook/:provider` | all except `webhook` |
| `/dashboard` | `modules/dashboard` | `GET /summary` | yes |
| `/onboarding` | `modules/onboarding` | `GET /status` (store, WhatsApp, agent and catalog checklist state, `nextStep`, `complete`) | yes |

Each module follows the same layout: `*.routes.ts` (paths and middleware), `*.controller.ts` (HTTP), `*.service.ts` (logic and Prisma).
Lists use cursor pagination (`types/pagination.types.ts`). `/orders`, `/products`, `/customers` and `/escalations` share `lib/cursor.ts`: a broken `cursor` answers 400.

`PATCH /orders/bulk-status` changes the orders and the `state` of their conversations in one transaction (`ORDER_CONVERSATION_STATE` in `conversationState.ts`). When the order was still `PENDING`, it also stops the planned Follow-ups, which would ask the customer to confirm. `currentOrderId` stays when an order ends: the agent, the Inbox and `bulk-hold` find the order through it, so a customer can still ask about a shipped or delivered order. The status rules (section 4.9) stop a late confirm, cancel or change.

`GET /orders/:id` returns one order scoped to the merchant (404 when absent) in the same shape as `/orders` rows. Both use `orders/serializeOrder.ts` (`customer` `{id,name,phone}`, `conversation` `{takenOverByHuman}` or null, `items` ordered by `position`, all order fields plus `customerName`/`customerPhone`, with no derived `productName` or `quantity` on the order). Inbox order context (`inbox/inbox.helpers.ts::serializeContextOrder`) also exposes `items` without top-level `productName` or `quantity`.

`GET /dashboard/summary` returns `DashboardSummary` for the logged-in merchant:
- `attention`: open escalations, disconnected WhatsApp session, and `PENDING` orders marked `noAnswerAt` or older than 24 h. Items have `kind` `escalation`, `whatsapp` or `order`, sorted by severity then oldest age.
- `pulse`: `confirmedToday` (CONFIRMED orders updated since local midnight), `waitingOnCustomer` (PENDING orders), `escalations` (open escalated conversations), `medianResponseSeconds` (customer message to next AI reply over the last 7 days, latest 5000 messages; null when no pair).
- `charts.orderTrend`: 14 local-day buckets ending today with `date`, `created`, `confirmed` (CONFIRMED/SHIPPED/DELIVERED) and `cancelled` counts. `charts.statusBreakdown`: all-time order count per status (all five statuses, zeros included).
- `recentOrders`: latest 8 orders, same row shape as `/orders`.

Metric definitions are in `docs/metrics/README.md`.

`GET /onboarding/status` reads live state rather than a separate progress table: store connection, WhatsApp session (and whether it is pending), agent config and catalog product count. `nextStep` prioritises an in-progress WhatsApp session, then store, WhatsApp, agent and activation; `complete` becomes true once the agent is activated. The same state drives the onboarding layout step badges, the `/onboarding` index resume redirect and the activation checklist.

### 4.5 Authentication and security middleware

- **Tokens.** `login` sets an access token in an `accessToken` cookie (httpOnly, `sameSite: strict`). The `authenticate` middleware also accepts `Authorization: Bearer`. A refresh token cookie is scoped to `/auth`. Refresh tokens are kept in Redis.
- **Revocation.** `authenticate` checks two Redis keys: `jwt-blacklist:<jti>` (one token) and `revoke-before:<merchantId>` (all tokens issued before a time). It then checks that the merchant still exists.
- **CSRF.** Double submit. The server sets a readable `csrf-token` cookie. The browser sends it back in `X-CSRF-Token`. The check runs on non-GET requests that carry an access cookie. The paths `/whatsapp/webhook`, `/delivery/webhook` and `/billing/webhook` are skipped.
- **Rate limits.** `express-rate-limit` on signup (5), login (10) and OTP routes (10), each per 15 minutes per IP. Delivery webhooks: 300 per minute per IP. `trust proxy` is not set, so behind a proxy all users share one limit.
- **Sign-up.** Email and password, then a 6-digit code sent by email (queue `email`). A code, for sign-up or password reset, works once and is deleted after 5 wrong tries. A new code starts again from zero, so nobody is locked out. Google OAuth is also available.
- **Validation.** `validate(schema, "body" | "query")` with zod schemas from `validators/`.

### 4.6 Queues and workers

| Queue | Producer | Worker | What it does | Attempts |
|---|---|---|---|---|
| `message` | WhatsApp webhook, fake messages; website orders, `bulk-hold` resume and escalation resolve (agent events) | `relay.worker.ts` (concurrency 5) | Calls the agent for one message (see section 8.1), or tells it about `order_created` / `handback` (8.2, 8.4). When the last try of a customer message fails, the customer is told a person will answer, and the chat goes to a human | 5, backoff 20 s exponential (the AI limits count per minute). One job at a time per Conversation, see 4.6.1 |
| `order-confirmation` | `orders.service.ts::ingestOrder` | `order.worker.ts` (concurrency 5) | Sends the confirmation text for an order. It skips an order that is not `PENDING` | 3, backoff 2 s exponential |
| `follow-up` | `followUps.plan.ts::planFollowUpsFor`, after every delivered agent reply or COD confirmation text | `followUp.worker.ts` (concurrency 5) | A delayed job per wait time. Sends one Follow-up (see section 8.6) | 3, backoff 5 s exponential |
| `email` | auth service | `email.worker.ts` | Sends localized verification/reset emails through the configured mail transport (SMTP, SendGrid or dev log). Job payloads carry a short-lived Redis `codeRef`, never the plaintext code | with backoff |

Queue names and options are in `back/src/queues/`.
`follow-up` is the only queue where jobs are planned for later. A `message` job is delayed too, when it waits its turn or its next try.
`sessionCheck.worker.ts` has no queue: it is a one-minute timer inside `back` (see 5.2).

#### 4.6.1 The line of a Conversation (`queues/conversationLine.ts`)

The jobs of one Conversation reach the agent one at a time, in arrival order. Other Conversations run at the same time.

- **The line.** A Redis sorted set `conversation-line:<conversationId>` holds the job keys. A customer message takes a place when its row is saved, so a voice note keeps its place while it is read. `order_created` and `handback` take it just before they are queued. A Follow-up takes it when it is due, not when it is planned.
- **Arrival** is the moment the webhook reaches `back`. OpenWA sends webhooks in parallel, so `handleWebhook` saves the messages of one sender one after the other (in memory, for one `back` process). OpenWA downloads a file before it sends the webhook, so a photo can still arrive after a text that was written later.
- **Who runs.** The `message` and `follow-up` workers first call `waitUntilFirst`. Only the first job of the line runs. Another job is delayed for 500 ms and checks again. This is not a failure and uses no try.
- **No lock to free.** A place ends when BullMQ has finished its job (done, or failed for good). BullMQ's own job lock (30 s by default, longer than the longest agent call, renewed while the job runs) covers a crash: when `back` dies, the same job runs again, usually in 1 to 2 minutes, and still before the others. A message whose result the agent already saved gets no second Turn (6.2.1). The line is deleted 7 days after its last use.
- **A failed job keeps its place.** The next message waits for its new try, so the order is never broken. The wait ends by itself: the tries stop after 5 minutes (plus the time of the calls), then the chat goes to a human and the messages behind it stay silent. An event that fails 5 times is dropped and the line goes on. So when the agent stays off, a message behind an event starts its own 5 minutes after the event's 5 minutes. The other choice was to let the next message pass, because the agent reads its unread messages first. It was not taken: when the agent was off or busy, it never saved the first message, so the second one would be answered before it.
- **A place with no job** (a voice note still being read, a message that could not enter the queue) is kept for 60 s, then given up. The message then goes to the end of the line.
- **Night.** A Follow-up that waits for the morning leaves the line.
- **Logs.** `[line] ... waited N s` when a job waited more than 30 s before its first try. There are no metrics.

Email delivery lives in `back/src/modules/mail/`. `resolveMailTransport` selects SMTP, SendGrid or the development log transport; SMTP uses Nodemailer with Gmail defaults (`smtp.gmail.com:465`, implicit TLS) and the `EMAIL_*` variables also used by `usthb-mosque-platform`. Templates are FR/EN/AR with escaped HTML and RTL Arabic; the auth service stores the OTP transiently in Redis (`mail-code:<ref>`, 15 min) and passes only `codeRef` to BullMQ.

### 4.7 Events and live updates

`back/src/events/eventBus.ts` is a plain in-process `EventEmitter`.
`GET /whatsapp/events` is a Server-Sent Events stream for the logged-in merchant. It pushes `session.status`, `notification`, `order.created` and `product.synced`.
Because the emitter lives in one process, this only works with one `back` instance.

### 4.8 Data model (`back/prisma/schema.prisma`)

15 models and 7 enums. Postgres.

```mermaid
erDiagram
    Merchant ||--o{ Customer : has
    Merchant ||--o{ Conversation : has
    Merchant ||--o{ Order : has
    Merchant ||--o{ Product : has
    Merchant ||--o| AgentConfig : has
    Merchant ||--o| WhatsAppSession : has
    Merchant ||--o| DeliveryProviderConfig : has
    Merchant ||--o{ StoreConnection : has
    Merchant ||--o{ WilayaDeliveryCost : has
    Merchant ||--o{ Notification : has
    StoreConnection ||--o| ShopifyConnection : has
    Customer ||--o{ Order : places
    Customer ||--o{ Conversation : chats
    Conversation ||--o{ Message : holds
    Conversation |o--o| Order : currentOrder
    Order ||--o{ OrderItem : holds
    Product ||--o{ OrderItem : orderedIn
```

| Model | Purpose |
|---|---|
| `Merchant` | The account. Email, password hash, shop name, preferred dashboard language (`fr`, `en`, `ar`), Google id, verified flag, `chatOrderCount` (the last short number given to a chat order). |
| `StoreConnection`, `ShopifyConnection` | The link to the shop: source, domain, encrypted token. |
| `AgentConfig` | Per-merchant settings: language, tone, follow-up wait times (`followUpDelays`) and on/off switch (`followUpsEnabled`), templates, `isActive`. |
| `Product` | Synced catalog item. Price (lowest in-stock option price, or lowest overall when all are sold out), currency, stock status, category, `variants` (Shopify JSON), `optionNames` (Shopify option names like `["Size", "Color"]`, default `[]`), an `agentEnabled` flag (the merchant's choice) and an `available` flag (false for a draft, archived, unpublished or deleted product). The agent shows and sells a product only when both are true (`FOR_SALE`). |
| `Customer` | A buyer. Unique on `(merchantId, phone)`. `phone` is null when a website order came with no number. Has `waJid`, `language`, `blocked`, wilaya, commune. |
| `Order` | A COD order. Totals, the store's currency on that day, delivery cost, wilaya, commune, street address, status, tracking number, `noAnswerAt` (the "No answer" mark, see section 8.6), `notifyPending` (the website order message did not go out yet, see 8.2), `notifyFailures` (its failed sends), `platformCreatedAt` (the day it was made in Shopify, null for an order made in the app). Its products live in `OrderItem`. `platformOrderId` is internal: it stops duplicates and names the parcel at the carrier. `orderNumber` is the number people see: the Shopify order name, or `C-1`, `C-2`... per shop for an order made in the app (`orders/orderNumber.ts`). It is null for a Shopify order saved before this field, until the next order sync; the API then sends `platformOrderId` in its place. On container start, `back/prisma/order-numbers.sql` adds the column and numbers the old chat orders, once. |
| `OrderItem` | One order line (`orderId` cascade, `productId`, `productName`, `variantId`, `optionLabel`, `quantity`, `unitPrice`, `position`). Snapshot of name, option and unit price on the day of the order. On container start, `back/prisma/order-items.sql` runs idempotently before `prisma db push` to migrate legacy single-product `Order` rows without data loss. |
| `Conversation` | One per `(merchantId, customerId)`. Holds `state`, `currentOrderId`, `currentProductId`, `takenOverByHuman`, `escalatedAt`, `escalationReason`, `lastReadMessageAt`, `memory`. |
| `Message` | One WhatsApp message. Direction `IN` or `OUT`, sender `CUSTOMER`, `AI` or `MERCHANT`, text, media fields, `whatsappMessageId`, `queueFailedAt` (it has no job yet, see 5.3), `deliveryStatus` (`queued`, `sent`, `failed`) and `deliveryError`. A reply of the agent that did not go out is `failed` too. |
| `WilayaDeliveryCost` | Delivery price per wilaya per merchant. |
| `WhatsAppSession` | One OpenWA session per merchant: session id, status, phone number, `autoReconnect` (see 5.2). |
| `DeliveryProviderConfig` | The merchant's carrier and credentials. One per merchant. |
| `Notification` | Dashboard notifications (escalations, disconnects). |
| `QuickReply` | Per-merchant saved canned replies shown in the Inbox composer. |
| `Subscription`, `Invoice` | Per-merchant trial/subscription status, current plan and period, pending Chargily checkout, paid invoice history, and `pauseNotifiedAt` (when the merchant was last told that the plan pauses the agent). |
| `Commune` | Reference list of Algeria's 58 wilayas and 1,541 communes, seeded by `back/prisma/seedCommunes.ts` each time the `back` container starts. `resolveCommune` (`tools/places.ts`) finds the official commune: first by name, without accents, spaces or signs, and with ة/ه and ى/ي read as the same letter; then an LLM picks from the list of that wilaya, or says it is not sure. |
| `SuggestedIntent` | Unused. |

State enums:
- `OrderStatus`: `PENDING`, `CONFIRMED`, `SHIPPED`, `DELIVERED`, `CANCELLED`.
- `ConversationState`: `IDLE`, `GREETING`, `PRODUCT_DISCOVERY`, `PRODUCT_SELECTED`, `WAITING_CONFIRMATION`, `CONFIRMED`, `SHIPPING`, `FINISHED`, `CANCELLED`.
- `ConversationStatus`: `ACTIVE`, `RESOLVED`.

Several columns exist but nothing writes or reads them (for example `Message.intent`, `Conversation.memory`, most of `AgentConfig`). See the report.
Migrations are in `back/prisma/migrations/`. The column `Customer.waJid` has no migration. `db push` hides this.

### 4.9 The tool layer

The agent has no database access to business data. It calls **tools**. The backend owns them.

```mermaid
flowchart TD
    A["agent: call_tool()"] -->|"ExecuteTool over gRPC"| S["grpc/tool.server.ts"]
    S --> K{"authorization header OK?"}
    K -->|no| E1["PERMISSION_DENIED"]
    K -->|yes| L["load Conversation by conversation_id"]
    L --> M{"merchant and customer ids match the row?"}
    M -->|no| E2["INVALID_ARGUMENT"]
    M -->|yes| G{"human takeover and read tool?"}
    G -->|yes| R1["success=false, tools suppressed"]
    G -->|no| B["toolContext.buildToolEntities: add ids, fill orderId and productId"]
    B --> X["tools/registry.ts: zod check, then run handler"]
    X --> T["apply state change"]
    T --> R2["ExecuteToolResponse"]
```

Key files:
- `back/src/grpc/tool.server.ts`: the gRPC server, auth, identity checks, takeover gate, logging. A failed tool logs its `errorCode` and a short `reason`. Put every value of a tool error in double quotes: `logReason` hides quoted text, so no customer data is logged.
- `back/src/grpc/toolResponse.ts`: turns a tool result into the wire response.
- `back/src/modules/ai/tools/errorCodes.ts`: the `error_code` every failed tool returns.
- `back/src/modules/ai/tools/registry.ts`: the 11 handlers. Each one is a function of explicit arguments.
- `back/src/modules/ai/schemas/intents.schemas.ts`: zod schema per tool, and the read/write split.
- `back/src/modules/ai/toolContext.ts`: adds `merchantId`, `customerId`, `conversationId`. Fills `orderId` from `Conversation.currentOrderId` and `productId` from `currentProductId` when the agent leaves them out.
- `back/src/modules/ai/conversationState.ts`: which tool moves the conversation to which state.
- `back/src/modules/ai/tools/toolMeta.ts`: the text descriptions that go to the agent.

The 11 tools:

| Kind | Tools |
|---|---|
| Read (7) | `searchProducts`, `selectProduct`, `getProductDetails`, `suggestProducts`, `calculateShipping`, `checkCommune`, `getOrderStatus` |
| Write (5) | `createOrder`, `confirmOrder`, `modifyOrder`, `cancelOrder`, `escalateConversation` |

Rules the layer enforces:
- Identity comes from the `Conversation` row, not from the agent.
- Order tools filter by `id`, `merchantId` and `customerId`. A customer cannot touch another customer's order.
- Read tools change the conversation state after they succeed (search moves it to `PRODUCT_DISCOVERY`, select moves it to `PRODUCT_SELECTED`). Write tools change state inside the handler.
- While a human owns the conversation, read tools are refused and write tools still run.
- `escalateConversation` sets `takenOverByHuman` and `escalatedAt`, and creates a notification, in one transaction: when one fails, both are undone and a retry works. Calling it twice does nothing the second time.
- Delivery cost is found by wilaya code. The wilaya can be a number ("16") or a name, matched without accents or signs. It is in DZD, so it is not added to a price in another currency. If no row matches, `calculateShipping` returns "not found". `createOrder` and `ingestOrder` instead use a cost of 0 and log a warning. `createOrder` takes `items: [{productId, variantId?, quantity, unitPrice?}]`. `unitPrice` is what the customer was told: when a line's price today differs, no order is made (`optionError: price_changed`). It validates each product/variant and stock through `connections/productOptions.ts` (`resolveOrderVariant`: a product with options refuses a missing, unknown or foreign `variantId` with `INVALID_ARGUMENT` and a sold-out option with `OUT_OF_STOCK`, naming the product and option; unit price and `optionLabel` come from the variant), builds `platformOrderId` as `AGENT-<idempotency key>` when the agent sends a key (otherwise `FAKE-<time>`), takes the next `orderNumber` of the shop, and writes the order, its `OrderItem` lines, the customer and the conversation in one transaction. A repeated call returns the first order.
- `confirmOrder` and `cancelOrder` write the order and the conversation state in one transaction.
- Order status rules (`orderRules.ts`, one place). `confirmOrder` moves only `PENDING` to `CONFIRMED`. On a `CONFIRMED` order it succeeds and writes nothing (a repeated yes). On a `CANCELLED` order it answers `ORDER_ALREADY_CANCELLED`, and on a `SHIPPED` or `DELIVERED` one `NO_PENDING_ORDER`. `cancelOrder` cancels a `PENDING` or `CONFIRMED` order with no tracking number; a `CANCELLED` order answers `ORDER_ALREADY_CANCELLED`, any other answers `NO_PENDING_ORDER`. `modifyOrder` updates `items` (full list of wanted lines), `wilaya`, `commune`, or `address` of a `PENDING` or `CONFIRMED` order with no tracking number inside one transaction that locks the order row (`SELECT ... FOR UPDATE`). An empty `items` list is refused (`INVALID_ARGUMENT`). A wanted line matching a saved line `(productId, variantId)` (the one with the same `unitPrice` first, when two saved lines differ only in price) keeps its saved `unitPrice`, name and option even if the product is gone or sold out; raising its quantity checks `FOR_SALE` and stock. Website lines with a null `variantId` or a product not in the catalog can stay, go down or be removed. A new product or option uses today's price, checks `FOR_SALE`, same currency, option and stock, and refuses `price_changed` when `unitPrice` differs. When the order already matches the requested items and address, `modifyOrder` succeeds idempotently without writing; otherwise, if `expected` (the lines with product, variant, quantity and unit price, the address and the delivery cost the agent saw) differs from the row, it answers `ORDER_CHANGED`. Other columns, like the "No answer" mark, do not count. The commune is resolved before the transaction. Total is recomputed with `recalculateOrderTotal` (`max(newDelivery, oldTotal + (newLinesSum - oldLinesSum) + (newDelivery - oldDelivery))`, rounded to 2 decimals) so Shopify discounts and untouched line prices stay intact and the total never drops below delivery cost. A `CONFIRMED` order with a `trackingNumber` has a parcel, so it can no longer be cancelled or changed.
- `createOrder` does not queue the COD confirmation job. The agent already asked the customer in the chat, and confirms the order right after the yes. Only orders made outside the chat (`ingestOrder`) queue the job.

### 4.10 Store connections (Shopify)

- Pattern: `AbstractStoreConnection`, `ShopifyConnection`, `StoreConnectionFactory` in `back/src/connections/`. A WooCommerce case is commented out.
- Connect: `GET /store-connection/shopify/authenticate` starts OAuth with a random nonce. `GET .../callback` finishes it.
- The access and refresh tokens are encrypted with `lib/crypto.ts` (AES-256-GCM, key from `ENCRYPTION_KEY`). A saved value starts with its format version, `v2:`.
- Webhooks from Shopify go to `/store-connection/shopify/webhooks/orders` and `/products`. Both check the Shopify HMAC on `req.rawBody`. The topics are `orders/create`, `orders/cancelled` and `products/create`, `update`, `delete`.
- `registerWebhooks` adds the missing topics first, then removes our app's webhooks of the same topics that point to an old address. `GET .../webhooks` marks each one with `current`, and the settings page shows only the current ones as registered.
- Product webhooks come without `inventory_management` since Shopify API 2024-07. `fillStockTracking` then asks Shopify (GraphQL `inventoryItem.tracked`) before the product is saved. If that fails, the webhook answers 500 and Shopify sends it again. A variant with a missing field counts as tracked; `null` means not tracked, so always for sale.
- `GET/PATCH /store-connection/shopify/store-settings` reads and saves the connection's `currency`.
- Status of a new Shopify order: `paid` is `CONFIRMED`, `refunded`/`voided` or a `cancelled_at` date is `CANCELLED`, and every other one is `PENDING`, so the customer is always asked. A cancelled order sends no message, and its planned Follow-ups stop. For an order the app already has, only those change the status, so a sync never undoes the customer's answer.
- Products keep the store's own currency (read from `shop.json` at each product sync). The merchant gets a notification when it is not DZD. `Product.price` is the lowest price among options that can be bought (or the lowest option price when all are sold out), and `Product.optionNames` stores Shopify's option names (`Size`, `Color`). What is kept from a Shopify product or order is in `connections/shopifyMapping.ts` and `connections/productOptions.ts`.
- Phone: the customer profile, then the delivery address, the order and the billing address. A local number gets `+213`. With no phone anywhere the order is saved and the merchant gets a notification.
- All calls go through `shopifyHttp()`: its errors hold no request, so a log never shows the app secret or a token, and a call stops after 30 seconds. A token is refreshed 5 minutes before it ends, and calls at the same time share one refresh. When Shopify refuses the login, `StoreConnection.isActive` becomes false, the dashboard shows the store as not connected and the merchant gets a notification. Order webhooks still work.
- On a new order, `ShopifyConnection.upsertOrders` saves the order and every `line_item` as an `OrderItem` (`variantId` from `variant_id`, `optionLabel` from `variant_title` with `"Default Title"`/null mapped to `""`, `unitPrice` after `discount_allocations`, exact Shopify `total_price`). The controller then calls `sendOrderNotification`, which creates or updates the conversation and sends a confirmation message. It also emits `order.created`.
- An order that enters by sync gets the same message when it is `PENDING`, less than 24 hours old in Shopify, and not cancelled or shipped there. It is saved with `notifyPending`, then `sendMissedOrderNotifications` sends it. The sync or the webhook saves the order, never both, so the message goes out once.
- A line whose product is not in the catalog is saved with a new `Product` that is not for sale (`available: false`). The merchant gets at most one notification per order (for recent orders, not those older than 24 hours). A later product sync fills the product in.
- Catalog sync: `POST sync-products` (the "Sync products" button in the store settings; no orders, so no customer gets a message), `GET sync-all` and `GET sync-orders`. Products and orders also sync when the store connects, products first.

### 4.10.1 Inbox

- `GET /conversations` returns the merchant's conversations, newest activity first, with customer, last message and unread count. Cursor pagination (`cursor`, `limit`) and filters `all`, `needs_human`, `escalated`, `mine`; `search` matches customer name/phone or message text.
- `GET /conversations/:id/messages` returns the conversation, full message history and context: customer, current order (or latest order), recent orders, products discussed and escalation reason. Every query is scoped by `merchantId`.
- `POST /conversations/:id/messages` accepts `{ text }` only when a human owns the chat (`takenOverByHuman`) and WhatsApp is connected. It saves the message as `OUT`/`MERCHANT` with `deliveryStatus: queued`, sends through OpenWA and updates it to `sent` or `failed` with `deliveryError`. A failed send is returned as a 201 message row so the UI can show Retry; `POST /conversations/:id/messages/:messageId/retry` re-sends it.
- `POST /conversations/:id/messages/image` takes a raw image body (JPEG/PNG/WebP/GIF, max 5 MB, signature-checked) and `X-Caption`, stores it under `uploads/media/`, saves an OUT image message and sends via OpenWA `send-image`. Retry re-reads the stored file and re-sends the same image/caption. The frontend composer validates type/size, previews the attachment and supports an optional caption.
- Quick replies are persisted per merchant in `QuickReply` (max 20, text up to 500 chars). Existing merchants were seeded with three localized defaults in the migration, new merchants are seeded during registration/Google signup; deleting all stays empty. `GET/POST /conversations/quick-replies` and `PATCH/DELETE /conversations/quick-replies/:id` back the composer manager (add/edit/delete) and buttons that fill the composer.
- `POST /conversations/:id/takeover` sets `takenOverByHuman: true`; `handback` releases it, clears escalation state and queues `TRIGGER_HANDBACK`. `read`/`unread` update `lastReadMessageAt`.
- Real-time: the `inboxEvents` emitter feeds `message.created` and `conversation.updated` SSE frames through `/whatsapp/events` (the dashboard invalidates Inbox queries); the Inbox also polls every 5 seconds as a fallback.

### 4.11 Delivery

- Pattern: `AbstractDeliveryProvider` with four drivers (`Yalidine`, `Procolis`, `Noest`, `Maystro`), created by `ProviderFactory`.
- A merchant connects one carrier with an id and token. `connect()` tests the credentials first. They are stored in `DeliveryProviderConfig`. They are encrypted like the Shopify tokens.
- `GET /delivery/wilaya-costs` lists the merchant's saved per-wilaya fees. `PUT /delivery/wilaya-costs` replaces them in one transaction from `{ costs: [{ wilayaCode, cost }] }`; codes must exist in the shared `WILAYAS` list and costs must be non-negative numbers.
- `POST /delivery/ship-order/:orderId` builds a parcel from the order and calls the carrier. The tracking number is saved on the order.
- `POST /delivery/webhook/:provider` receives carrier events. The webhook is only a hint: `back` reads the tracking number from it, then asks the carrier's API for the real status with the merchant's own token. Only Maystro is supported. The other carriers get 403, because we have no way to check their webhooks yet.
- Nothing calls `shipOrder` when an order is confirmed. Shipping is manual.

### 4.12 Billing

`modules/billing` owns the billing page data. `config/plans.ts` is the source of truth for the three plans (Base 10 000, Max 30 000, Entreprise 100 000 DZD) shown in the UI; no plan price is hardcoded in the frontend.

- `GET /billing/summary` (authenticated, tenant-scoped) lazily creates a `Subscription` row with a 14-day trial from the merchant's `createdAt`, derives `trialing` → `expired`, `active` → `past_due` unless cancellation is scheduled (then `canceled` at period end), and returns the plans, subscription state (including `cancelAtPeriodEnd`), usage counts and plan limits (orders, conversations, messages in the current billing period) and invoices.
- `POST /billing/checkout` creates a Chargily checkout for a plan with `metadata: { merchantId, plan }`, stores the pending plan/checkout on the subscription, and returns the checkout URL. Success/failure URLs return to `/dashboard/billing?checkout=success|failed`.
- `POST /billing/webhook` verifies the Chargily HMAC over `req.rawBody`, parses `checkout.paid` / failed events, activates the subscription for one month on payment (clearing `cancelAtPeriodEnd`) and records an `Invoice` (unique by Chargily checkout id). The same plan paid before its end adds one month after that end; another plan, or a plan that ended, starts now. A checkout that already has an invoice changes nothing. Failed events clear the pending checkout. The route is exempt from CSRF.
- `POST /billing/cancel` schedules cancellation at period end for active subscriptions; `POST /billing/reactivate` clears the scheduled cancellation before period end. Both return the refreshed summary; the Billing page confirms cancellation, shows the scheduled-end banner/note, and offers reactivation.
- `modules/billing/billing.quota.ts` decides when the plan pauses the agent (`checkPlanPause`). Orders and conversations are always saved, also at a limit or after the plan ended.
  - The agent is paused for the whole shop when the plan ended (`expired`, `past_due`, `canceled`), or when the shop has more orders or conversations than the plan has. The last order of the plan is still served; the next one pauses the agent. Trial uses Base limits (`300` orders / `1,000` conversations per month); active plans use their `config/plans.ts` caps (`null` = unlimited), counted month by month from the period start, also when several months are paid.
  - A paused agent is like an agent that is off (see `mayMessageCustomer` in section 6.4): the customer gets no automatic message, and the merchant can answer from the Inbox or the phone.
  - The merchant gets one `agent_paused` notification per period (`Subscription.pauseNotifiedAt`), and a new one when the plan ends. It is sent at the first check: a new Shopify order, or any message or event for the agent. So it is not sent at the exact minute the plan ends, and not when the merchant turned the agent off.
  - Nothing is stored for the pause: it is computed for each message. It ends alone with a new month, a payment after the end, or another plan. The same plan paid before its end does not reset the month, so it does not end a pause from a limit. Messages and order confirmations held back during the pause are not sent later.
  - A Shopify order counts on the day it was made in Shopify (`Order.platformCreatedAt`), so old imported orders do not count. An order saved before this column gets its date at the next order sync.
- Payment methods remain hosted-only through Chargily: no card details are stored, and the Billing page says so. Plan changes use hosted checkout; cancel/reactivate controls the subscription lifecycle.
- The sidebar secondary nav always contains Billing after onboarding, the account area shows the real trial/plan/overdue status once loaded, and the shell shows a notice for trial ending in ≤3 days or past-due/expired accounts.

### 4.13 Media

- OpenWA sends media inline in the webhook as base64.
- `whatsapp.controller.ts` writes it to `/app/uploads/media/<conversationId>-<timestamp>.<ext>`. `lib/uploads.ts` resolves the upload root (`/app/uploads` in Docker, repo `uploads/` on host, or `UPLOADS_DIR`) for static serving and for outbound Inbox images stored under `media/`.
- Voice notes go to `modules/ai/media/transcription.service.ts` (Gemini). Images go to `imageCaption.service.ts` (Gemini).
- The result is stored in `Message.text`. The agent only ever reads text.
- `/uploads` is served with no login.

### 4.14 Logging and tests

- pino is set up in `lib/logger.ts` and used only for gRPC logs. Everything else uses `console.log`.
- Tests: 12 files run by `npm test`. They cover the agent bridge and agent events, contract parity, the gRPC wire format, one order per key, conversation state, queue options, suggestion helpers, tool schemas, hold and resume, merchant messages and reply delivery.
- `back/scripts/grpc-check.ts` is an end-to-end gRPC check you run by hand. `e2e-message.ts` simulates one inbound message.

---

## 5. The WhatsApp channel

### 5.1 OpenWA

`OpenWA/` is a third-party bridge (v0.7.5), vendored into the repo. It has three local changes (a message-store key fix, a Node image pin, and resolving outbound phone JIDs to WhatsApp LIDs so Baileys sends successfully on accounts migrated to LID addressing).
In this project it runs with `ENGINE_TYPE=baileys`. Baileys is an unofficial WhatsApp Web client. There is no Chromium.
Compose sets `QUEUE_ENABLED=false`, `ALLOW_DEV_API_KEY=true`, `SSRF_ALLOWED_HOSTS=back,host.docker.internal`, `RESOLVE_LID_TO_PHONE=true` and `MEDIA_DOWNLOAD_MAX_BYTES=18874368` (18 MB), and maps `host.docker.internal` to the host gateway. When `back` runs bare on the host with local `OPENWA_URL` and `INTERNAL_URL`, `config/internal-url.ts` rewrites the webhook base to `host.docker.internal` so containerized OpenWA can reach it.

### 5.2 One session per merchant

- `WhatsAppSession` has a unique `merchantId` and a unique `sessionId`.
- `POST /whatsapp/session` creates an OpenWA session, waits up to 30 s for a QR code, and registers the webhook `http://back:3000/whatsapp/webhook` for `message.received`, `message.sent` and `session.status`.
- `GET /whatsapp/session/qr` returns the current OpenWA QR without recreating the session, `202 {pending:true}` while no QR is ready (including an authenticating scan), or `409` when the session is unavailable. It lets the onboarding page refresh the QR and resume a pending session after a page reload.
- Onboarding shows the QR with a 20 s countdown, refreshes it before expiry, recreates the session when a code stays stale, and polls status with backoff, a 120 s timeout and cleanup on success/timeout/unmount. The pairing-code tab uses the same polling lifecycle.
- All merchants use one OpenWA admin key (`OPENWA_API_KEY`).
- **Reconnect.** After a restart, `openwa` keeps every session off and sends no event. `workers/sessionCheck.worker.ts` runs `sessionCheck.ts::checkSessions` when `back` starts and then every minute. It asks OpenWA for the real status, saves it, and starts the sessions that are `disconnected` or `failed`.
- `WhatsAppSession.autoReconnect` says which sessions to start. It turns on when WhatsApp connects. It turns off when the merchant disconnects, when OpenWA asks for a new QR code (a device removed on the phone) and when OpenWA does not know the session. So these are never started again by the check.
- **Alerts.** The merchant gets one "WhatsApp disconnected" notification when a linked session fails, needs a new QR code, or is still off at the next check. It gets none while the QR code waits for its first scan, or for a restart that the first check repairs. The dashboard opens its "disconnected" window on this notification, not on a status change.
- An error from OpenWA does not change the saved status. Only a clear answer does (a 404 means the session is gone). `GET /whatsapp/session/qr` answers `202` in that case.
- Keep `AUTO_START_SESSIONS` off: it also starts the sessions that a merchant disconnected on purpose.

### 5.3 Inbound

`whatsapp.controller.ts::handleWebhook`:
1. Check `X-OpenWA-Signature` on the raw body, in dev too. A wrong one gets 401. The secret is set when the session is made, so after a change of `OPENWA_WEBHOOK_SECRET` delete the session and pair WhatsApp again. Reconnect is not enough.
2. Find the `WhatsAppSession` by `sessionId`. Unknown session: ignore.
3. Find the sender's phone. If the sender is a WhatsApp LID, try to resolve it to a phone.
4. Find the conversation for that customer.
   - Known phone: use the existing customer.
   - LID sender: find by `waJid`, or create a customer with a placeholder phone.
   - Unknown phone: ignore the message. A customer must exist first, from an order.
5. Save media to disk. Map the WhatsApp type to `text`, `voice` or `image`.
6. Create the `Message` row (`IN`, `CUSTOMER`) with the WhatsApp id in `whatsappMessageId`, and update `lastMessageAt`. A redelivered webhook (id already stored) is skipped.
7. For voice, the text becomes the transcript. For images, it becomes the customer's own text, then `[Photo: <description>]` on a new line. When the file is missing or cannot be read, `Message.text` is empty, also when the customer wrote something with the photo, and `content` keeps their words or a placeholder for the Inbox. Skipped when the customer is blocked, or the agent is off or paused by the plan.
8. Enqueue a `message` job. Its job id is the message id. It runs in arrival order (4.6.1). If Redis fails or does not answer in 5 s, `Message.queueFailedAt` is set and the webhook answers 500. OpenWA sends it again (3 tries, about 15 s in total), and step 6 then queues the saved message instead of skipping it. After the last try the message stays in the Inbox with no answer from the agent.

Not handled: groups and messages from the merchant's own number are not filtered out. Video, documents, locations and reactions become a placeholder or empty text.

### 5.4 Outbound

`modules/whatsapp/reply.service.ts::deliverAssistantReply`:
1. If a human owns the conversation, stop. Nothing is saved or sent.
2. Save each reply as an `OUT`, `AI` message row and bump `lastMessageAt`.
3. If the merchant's session is `connected` or `ready`, send the texts one by one with a typing indicator (`whatsapp.service.ts::sendMessagesSequentially`).
4. Write the WhatsApp id OpenWA returned for each send back onto the row created in step 2.
5. Any send error is logged and swallowed. The row already says "sent".

The target is the real phone number (`<phone>@c.us`). Only a customer with a placeholder phone falls back to the LID id.
Order confirmations and delivery notices follow the same rule: the row is created first, then the WhatsApp id is attached after the send (`modules/orders/orderConfirmation.service.ts`, `whatsapp.controller.ts::sendOrderNotification` and `::sendDeliveryStatusNotification`).

### 5.5 What the merchant types on the phone

`message.sent` covers every outgoing message of the linked account, including the sends above, so it cannot be stored blindly.
`modules/whatsapp/merchantMessage.service.ts::persistMerchantMessage`:
1. If `data.id` is already in `Message.whatsappMessageId`, it is our own send: stop, answered with `duplicate`.
2. Find the conversation by phone, then by LID jid.
3. Unknown recipient: upsert the customer on `(merchantId, phone)` (keeping the LID jid and push name) and create the conversation.
4. If the id is unknown, look for an own outgoing row (`direction OUT`, either `sender != MERCHANT` or a dashboard send with a `deliveryStatus`) with the same content in that conversation, created in the last 2 minutes. A hit is still our own send (the id the send API returned and the id on the webhook can disagree) and is answered with `duplicate`. The window is measured against our clock, not the webhook timestamp, and MERCHANT rows are excluded so a merchant repeating their own text is stored.
5. Store the message as `OUT`, `MERCHANT` with the WhatsApp id, and update `lastMessageAt`.

A logged out session produces no `message.sent` at all: with no live Baileys connection nothing the merchant types on the phone is observed, and no row is created. Re-pairing the session is the only fix for that case.

The merchant's reply does not change the agent: it is not enqueued and it does not set `takenOverByHuman`. Only an escalation or a hold does that.

---

## 6. The agent (`ecom_agent/`)

### 6.1 Stack

Python 3.12, `pydantic-ai-slim` (Google and Groq extras), pydantic 2, gRPC (`grpcio` 1.66), `psycopg` 3. No LangChain, LangGraph or LangSmith (removed in #138).
The Docker image runs as a non-root user. `entrypoint.sh` runs `python -m server`.
Tests: pytest (see 12.5). Evals: Pydantic Evals in `turn_evals/` (dev only, `requirements-dev.txt`). No linter and no type checker are configured.

### 6.2 Process

`server.py` builds the service, then starts a gRPC server with 10 threads on `0.0.0.0:50052`. At start it checks that an LLM API key is set (`GOOGLE_API_KEY` or `GROQ_API_KEY`) that `DATABASE_URL` is set and that `INTERNAL_API_KEY` is set and private, and it creates the agent tables (`agent.sessions`, `agent.turn_results`). If one of these fails, the process exits and Docker restarts it.

`TURN_GEMINI_MODEL` sets the Gemini model (default `gemini-3.1-flash-lite`). It is not `GEMINI_MODEL`, which only `back` reads.

It has two RPCs.
- `Health`: no auth. It says `SERVING` when Postgres answers `SELECT 1`, and `NOT_SERVING` when it does not. It does not call an LLM (the keys are checked at start) and it does not check `back`. Docker does not restart an unhealthy container, so a database outage starts no restart loop.
- `ProcessMessage(message_id, conversation_id, merchant_id, customer_id, trigger, settings)`: checks the bearer key. The shop name, tone, default language and failed turn limit in `settings` become `TurnInput.shop` (`ShopSettings`). An unknown tone or language uses the default.
  - A customer message: it loads the `Message` row with `db.py::get_message`. If the database fails here, the call fails and `back` sends it again. A voice note or a photo with no text is one `back` could not read: the fixed reply asks the customer to send it again or write it, in their language, and no LLM runs (`templates.py::media_not_read`). If the message is not from a customer, or has no text, it replies with a fixed greeting (`server.py::GREETINGS`, by the language setting). Otherwise it runs `run_turn()`.
  - `order_created` and `handback` run `run_turn()` with no message and no text. `follow_up` runs `run_turn()` too (see Follow-up below). A trigger number the stubs do not know is logged and gets an empty response.

Stop: on `SIGTERM` the server refuses new calls and lets the running ones end, for at most the turn lock wait + the 8 s Turn + 2 s (20 s by default). `stop_grace_period` in `docker-compose.yml` is 30 s: raise it too if you set `TURN_LOCK_TIMEOUT_SECONDS` to 20 or more.

`db.py` reads the `Message` row on one connection per server thread. A broken connection is opened again in the same read. The Turn lock, the Session store and the turn results still open a connection per use.

How `run_turn()` is called:
1. It builds a `TurnInput` from the four ids, the trigger and the message text, and calls `run_turn()` with the Postgres session store, the real `back` tools and the turn guard.
2. A reply is sent back as `DECISION_REPLY`. An escalation is sent back as `DECISION_ESCALATE` with `escalate_reason` and the fixed "a person will reply soon" text. With no reply and no escalation the response is empty (`order_created`, `handback`). A customer message that a later Turn already answered gets `DECISION_REPLY` with no text, and `back` sends nothing.
3. A busy Conversation answers `UNAVAILABLE`, and a database error fails the call, so `back` sends it again. A `handback` whose read of the order fails also answers `UNAVAILABLE` (`TriggerFailed`), so `back` sends the handback again. Any other error answers `DECISION_ESCALATE`, with no reason and no text: `back` then uses its own fixed text and the reason `agent_error` (8.4).

#### 6.2.1 Retries (`turn_guard.py`)

`back` sends the same message again when the call fails (BullMQ, up to 5 tries). The Turn must be safe to repeat.

- **One Turn at a time per Conversation.** `back` already sends one call at a time (4.6.1), so this is a second safety. The guard takes a Postgres advisory lock on the `conversation_id` (`pg_advisory_lock(hashtextextended(...))`). It uses its own connection. Postgres frees the lock when the connection closes, so a crash cannot leave it stuck. Without `DATABASE_URL` (tests, evals) it uses a lock in the process instead.
- **Wait limit.** A Turn waits up to `TURN_LOCK_TIMEOUT_SECONDS` (10). Then `ProcessMessage` answers the gRPC status `UNAVAILABLE`, and `back` retries later.
- **One result per message.** After the lock is taken, the guard looks for a saved result for `message_id`. If there is one, it returns it and the Turn does not run. If not, it runs the Turn and saves the result (escalate, text, reason). `PostgresTurnResults` keeps it in `agent.turn_results` (primary key `conversation_id, message_id`); tests and evals use `InMemoryTurnResults`. Nothing deletes the rows yet. Each row is small. A call with an empty `message_id` (an event from `back`) takes the lock but saves and reuses nothing.
- **Old tables.** `PostgresTurnResults` also drops the tables of the old LangGraph store (`agent.store`, `agent.store_migrations`) at start, with `DROP TABLE IF EXISTS`.
- **One order per Draft.** A Turn can still die after `createOrder` and before the result is saved. So `createOrder` sends the Draft id as `idempotency_key`. `back` builds the order's `platformOrderId` from it, and the unique index `(merchantId, platformOrderId)` makes a repeated call return the first order. See [grpc-contract.md](grpc-contract.md).
- A connection is held for the whole Turn, so at most 10 lock connections are open (one per server thread).

### 6.3 Tools (`tools/grpc.py`)

- `call_tool` reads the conversation identity from a context variable set by `tool_identity(...)`. It sends `ExecuteTool` with the bearer key. `turn/infra/back.py::BackTools` is the only caller.
- Recoverable results (not found, takeover) come back as a JSON string. Hard errors raise `ToolCallError`. `BackTools` maps `error_code` to typed results (see 6.5).
- Each call has a 15 s deadline (`TOOL_TIMEOUT_SECONDS`). A caller may pass a shorter `timeout`; the agent passes the time left in its Turn.
- `fetch_conversation_context` calls `GetConversationContext` and returns a `BackendContext` (`models/backend.py`).

### 6.4 What the agent does not do

- It only sees text. `back` turns voice notes into a transcript and images into a caption before the agent runs. LLM 1 has a rule for `[Photo: ...]`: it only says which product the customer means, never a yes, a quantity or an address. The Quick check skips these messages, and when a Turn holds only photos, code keeps only the product, as a search, and the question (`photo_only()`): no answer, cancel, Cart change, address, name or language. The agent cannot look at an image or match it to the catalog photos. A message with no text at all, such as a shared location, gets the fixed greeting.
- It does not start conversations. `back` asks it for a Follow-up when one is due (section 8.6).
- It does not check `AgentConfig.isActive` or `Customer.blocked`. `back` does, before it calls the agent: `runAgentBridge` stops for a blocked customer, or an agent that is off or paused by the plan (section 4.12), so there is no LLM call, no reply and no escalation. The webhook also skips the voice transcript and the image caption then. The order messages from `back` (confirmation, delivery status) are not sent either (`mayMessageCustomer`). `order_created` and `handback` still reach the agent: they run no LLM, and the Session must know the order when the agent is turned on again.

### 6.5 The Turn (`turn/`)

ADR 0007, spec #124. `server.py` calls `run_turn()` for every message and trigger (see 6.2).

- `turn/run.py`: `run_turn(TurnInput, deps) -> TurnOutput` is the only entry point. `TurnDeps` holds the session store, the `back` tools, the turn guard, the model lists for LLM 1 and LLM 2 (main model first, then the fallbacks) and the clock. Tests pass fakes there (in-memory store and guard). `run.py` holds no rules. It feeds the first event to `transition()`, runs each effect in order, and feeds each tool result straight back as a new event. The first event comes from `TurnInput.trigger`: a customer message becomes LLM 1's `Understood` (after `ignore_street_numbers`, see the address rules), unless the Quick check builds it first (see below), `order_created` becomes `OrderCreated` and `handback` becomes `HandbackReceived`, both with no LLM call (a trigger has its own event type, checked before the state rules), and `follow_up` becomes `FollowUpDue`, also with no LLM call. (`SearchResult` carries the whole `SearchProducts` request, so the rules know if the search was a question or a Cart change). It keeps every `Say` reply in a list (the same reply only once), then LLM 2 phrases them all in one call. An event with no `Say` gives `TurnOutput.reply = None` and LLM 2 is not called (`order_created`, `handback`, a `follow_up` with nothing to ask); a customer message must get a reply. A tool call effect (`ToolCall`) is every effect that is not `Say` or `Escalate`. They are counted in one place, per kind: a Turn runs at most `MAX_READS` (2) read calls and `MAX_WRITES` (2) write calls (a yes to the Summary needs `createOrder` and `confirmOrder`); one more raises `TooManySteps`. `run.py` makes one random Draft id (`uuid4`) per Turn and passes it to `transition()` as `new_draft_id`: a Draft opened in that Turn takes it, so `core/` stays pure and a lost Session row never reuses an old `createOrder` key.
  - `TurnOutput` has the `reply` text and an optional `escalation` reason. With an escalation, `back` must hand the Conversation to a human.
- **Shop settings** (`turn/core/shop_settings.py`). `TurnInput.shop` has the shop name, the tone (`friendly`, `formal`), the language setting and the failed turn limit. LLM 2 gets the name and the tone. The fixed texts (templates, "write to me again", "a person will reply soon") have one tone only. `reply_language()` picks the language of every reply: `auto` is the customer's language, `french` and `arabic` are always used, `derdja` keeps the customer's letters (Latin or Arabic). `Session.language` stays the customer's own language, because LLM 1 and the Quick check read it.
- **Failures and budget** (`run.py`, `turn/ai/budget.py`). `run_turn()` never raises for a model, tool or budget failure of a customer message. It does raise for `TurnBusy`, for a database error (Session store or turn guard) and for `TriggerFailed` (a read for a trigger from `back` failed, see Handback below), so `back` sends the message or the trigger again:
  - LLM 1 fails (every model, a bad answer, or no budget left), a tool fails (`ToolFailed`: a gRPC error, an error result, or an answer that can't be read), the Turn passes `MAX_READS` or `MAX_WRITES`, or time runs out before a tool call: `run_turn()` feeds `TurnFailed` to `transition()` with the last saved Session: the one from before the Turn, or the one saved after its last write. Only the failure count moves and the message is added to `Session.unread`. `run_turn()` raises `TurnUnanswered`, the server answers `UNAVAILABLE`, and `back` sends the message again later. The customer gets no text. The next Turn of the Conversation, for this message or a newer one, reads all the unread messages together, and the Quick check is skipped when there are several. The other messages are marked as handled, so their retries send nothing. When a write already worked in the failed Turn, reading the message again could do it twice: then the customer gets the fixed `OneMoment` text ("write to me again"). LLM 2 is not called.
  - `Session.failed_turns` counts failed Turns in a row. A Turn where LLM 1 answers sets it back to 0. The 3rd failure, or the merchant's own number (`AgentConfig.escalationThreshold`), escalates with reason `stuck` and resets the count.
  - `wants_human` escalates with `asked_human` and `angry` escalates with `angry` (`asked_human` wins when both are set), in any state. Only the language, the counts and a name the customer gives move. The customer gets the fixed "a person will reply soon" text (`human_will_reply`). `Session.not_understood` counts messages in a row that LLM 1 read but found nothing in, while something waits for an answer (a Draft, an open question, an order edit) or the customer asked something code has no answer for. The 3rd escalates with `not_understood`. A greeting, or a thank you after the order, does not count. The reasons are `refund`, `angry`, `asked_human`, `stuck`, `not_understood`; a refund or return on a received order, or a broken product also sets `wants_human`, so it escalates with `asked_human` and `refund` is not used.
  - `TurnBudget`: at most 3 LLM calls (`MAX_LLM_CALLS`) and 8 s (`TURN_SECONDS`) per Turn. The time starts when the Turn holds the Conversation lock, so waiting for the Turn before it does not count. Each model request counts, also a fallback attempt and Pydantic AI's one output retry in LLM 1. The provider SDKs do not retry on their own (`max_retries=0`). Each request gets a timeout of at most 3 s (`LLM_CALL_SECONDS`), so a slow Gemini leaves time for Groq. The timeout goes to the provider client and to an `anyio` limit around the call. A request is not started with less than 0.5 s left. The fallback model is tried on any request error except a spent budget. An answer LLM 1 can't parse is not a request error: the retry goes to the main model again. LLM 2 with no budget left falls back to the template texts. Each tool call gets the time left as its gRPC deadline (at most 15 s).
- `turn/core/`: pure models and rules. `Session` (state, language, `customer_wrote`, shown products, the `Draft`, the `delivery_address`, the `delivery_quote` of the Summary, the `customer_name` given in the chat, failed Turns, messages not understood, the `open_question`, the made order `order`, a pending order edit `edit: OrderEdit | None`, and `last_order_id`, the latest order the Session has seen), `Draft` (id, Cart of `CartItem`s, each with `product`, `quantity`, optional `option`, and while the option is missing the known values `chosen` and the unchecked words `said`), `Session.waiting_ops` (Cart changes still to handle), `PlacedOrder` (order id, Cart, Delivery address, `confirmed`, `total_amount`, `delivery_cost`), `BackOrder` (`core/orders.py`: back's current order, with `is_done()` and `recalculate_total()`), `Product.price` as a `Decimal` (exact totals, with `options: list[Option]` and `option_names: list[str]`), the `State` enum (5 states), `Understood` (LLM 1 output, `CartOp.options` for customer option words), the reply kinds, and `transition(session, event, *, new_draft_id) -> (session, effects)`. `Event = Understood | OrderCreated | HandbackReceived | OrderRead | ShippingFound | SearchResult | SearchDeferred | OrderMade | CommuneRejected | ProductGone | OrderLocked | ConfirmResult | ModifyResult | CancelResult | TurnFailed`; `Effect = ToolCall | Say | Escalate`, where a `ToolCall` is `SearchProducts`, `CalculateShipping`, `CheckCommune`, `ReadOrder` (the four reads), `CreateOrder`, `ConfirmOrder`, `CancelOrder` or `ModifyOrder`. The open question (`Session.open_question`, one at most) is `ConfirmCodOrder`, `CancelCodOrder`, `PickProduct`, `PickOption`, `PickLine`, `SearchRest`, `ConfirmSummary`, `ConfirmChange` or `AnythingElseQuestion`; LLM 1's "Our last question" is built from it. `READ_EFFECTS` lists the tool calls that only read; any other tool call counts as a write (`MAX_WRITES = 3`, to allow a lost `createOrder` catch-up `modifyOrder` before `confirmOrder`). `transition()` handles `OrderCreated` (any state moves to `cod_pending`, and `Session.order`, `Session.edit`, the Draft and the shown products are cleared, so a website order never mixes with an old chat order; a website order is not read from `back` here: the Session learns it on the first change, see "Handback and the real order"), `HandbackReceived` (reads the order, see below), `TurnFailed`, `wants_human` and `angry` first, in every state, then picks one handler per state; `browsing`, `collecting` and `summary_sent` share one handler, `cod_pending` and `ordered` share one order-editing handler over `Session.edit`. `core/` may import only `pydantic`, `typing`, `enum`, `dataclasses`, `datetime`, `decimal`, `re`, `unicodedata` and `turn.core` (`tests/agent_turn/test_layers.py` checks it).
  - `turn/core/options.py`: pure product option rules (ticket #186). Narrows `Product.options` with the customer's words (`narrow()`); code never trusts a value outside the shop's list. A product with only "Default Title" has no options; a product with one non-default variant is taken without asking. When one option is left in stock, it is picked without asking; none in stock replies `option_sold_out` with grouped remaining choices; no match replies `option_not_found` with grouped remaining choices. Lines that wait for an option are asked one at a time, in Cart order: `PickOption` names the line asked (a bare "42" answers that one); the other lines keep their own words. Several options for the asked line ("one in 42 and one in 43") split it. The option is asked before the address (no `CheckCommune` or `Summary` while missing, follow-ups repeat it, side questions keep it open, a plain "no" or cancel orders nothing). `fix_option_answer()` keeps a bare option value like `"42"` from becoming a quantity or street while `PickOption` waits, while `"2 en 42"` keeps both. `group_in_stock()` groups multi-axis options (e.g. color -> sizes) so LLM 2 never receives raw flat combinations. `price_from()` sets starting prices on lists when in-stock option prices differ, and `option_prices()` groups same-price options for single-product questions.
  - `turn/core/cart.py`: the Cart rules. A line is product + option. At most `MAX_CART_ITEMS` (10) lines and `MAX_QUANTITY` (20) per line: over that nothing changes, and the reply is `cart_full` (naming what was not added) or `quantity_too_high`. `pick_product()` finds the product a `CartOp` means: by position in the shown products, or by name (every word must be in the name, an exact name wins). A name we did not show becomes a `SearchProducts`. With one line and no name it takes the only shown product, else the product in the Cart. With many lines and no name: the one product just shown if it is not in the Cart, else the product whose options hold the said word, else `ask_which_line` for a change (`PickLine` keeps the op until the customer says which line). An unclear product asks `ask_which` (`PickProduct`): an answer like "lewla" with no quantity takes the waiting op's kind, quantity and options.
    - A second product is added beside the first. The same option again adds only when a number is given. With a number and a new option ("zid wa7da 43") it is a new line that keeps the rest of the option; without a number ("43 plutôt", `replace`) the line changes. `replace` with another product takes the place of the line `CartOp.replaces` names, or of the only line, and keeps its quantity unless a new one is given. While the new product's option is missing, the old line stays (`CartItem.takes_over`). At the option question, a numbered `add` of another value of a chosen option is one more line. `set_qty` 0 removes. An empty Cart keeps the Draft open and asks for a product.
    - **The queue.** All the ops of a message go to `Session.waiting_ops`, and `transition()` takes them one at a time: those that need no search first, then one search after another. An unclear product or line stops the queue until it is answered, and a side question or an address does not drop it; a cancel drops the question and the queue, and a no to `search_rest` drops the queue. A position becomes its product when the message is read, because a search changes the list. A bare quantity while "which one?" is open is for the waiting product. An answer to "which line?" with its own remove or new quantity, or with a no, runs instead of the waiting op. A Turn searches at most `MAX_SEARCHES` (6) products, and `run.py` defers a later search when less than `LLM_CALL_SECONDS` of the Turn is left (`SearchDeferred`), also when no time is left at all or a later search fails after an earlier one worked. The rest is asked for with `search_rest` ("shall I continue?"; a no drops them). There is no Summary while ops wait.
  - After a Cart change the reply shows the Cart (`cart_changed`; left out when the Summary follows, which lists it), then asks one question: which product or line, else the first missing option, else the rest of the searches, else a product (empty Cart), else the next missing address piece, else the Summary. While a search still runs, the Cart is shown once, after the last result (`SearchProducts.cart_before`). `run.py` says `product_unavailable`, `no_match` and `cart_full` once each for all their products.
  - **Side questions** (`turn/core/transition.py`, ticket #131). LLM 1 sets `question` (`price`, `delivery`, `stock`, `order_status`, or `other`) when the message asks something. That field is the side question: code does not guess it from empty fields. `delivery_question_place` is a separate field for the place a delivery question is about ("delivery to Alger?"); it is never saved, so `wilaya`, `commune` and `street` (the customer's own address) are not touched. Code answers with reads only, in every state, and a side question alone never runs a write tool (a made order that is not confirmed yet is not retried on a side question). A yes to the Summary with a side question in the same message makes the order and answers the question in the same Turn The read runs between `createOrder` and `confirmOrder` today, so a failed read leaves the order not confirmed.
    - `delivery`: `calculateShipping` for the place asked about, else the saved wilaya. The answer is `delivery_cost` or `delivery_unknown`. With no place at all the reply is `ask_delivery_place` and `Session.asked_delivery_place` is set: the next message (without a yes or no, a Cart change or a cancel) answers it. Its place (`delivery_question_place`, else the wilaya or commune LLM 1 filled) gets the delivery cost and is never saved as the address or sent to `modifyOrder`. LLM 1's prompt says so while the flag is set. Only the next message counts. A website order (`order_created`) and a handback clear the flag.
    - `order_status`: `ReadOrder` (back's current order, see below). The answer is `order_status` (status and tracking number) or `no_order`. It works in `browsing`: no "which product?".
    - `price` and `stock`: a product search for the product the message names; with no name, the product in the Cart, else the made order, else the only product shown; with none of them, `ask_product`.
    - A Turn runs at most `MAX_READS` (`MAX_SEARCHES` + 4) reads. A side question in the same message as a Cart change that needs a search is not answered, except `delivery`: a delivery question runs alongside a product search (unless the search names a product already in the order or the Draft) or a Cart add so both are answered.
    - For a single product whose in-stock option prices differ, `option_prices` already lists every in-stock option, so `available_options` is left empty to avoid repeating the list.
    - After the answer, the Draft is as it was and the open question comes back: the Summary again (`summary_sent`), "which line?" (`PickLine`), "which one?" (`PickProduct`, with its products as the shown products again), or the COD question. A message that only asks something (no `answer`, no Cart change, no cancel) does not answer the open question. When a message changes the Cart and also asks about a product, the reply shows the changed Cart (`cart_changed`) before the answer.
  - **Cancel a Draft.** `cancel` with a Draft open (`collecting` or `summary_sent`) closes it: the reply is `draft_closed` once, the state goes to `browsing`, and nothing goes to `back` (no order exists). A cancel wins over a yes in the same message. A plain no to the Summary still asks what to change. A cancel with no Draft does nothing special.
  - **Changing a made order until it ships** (`ordered` and `cod_pending`, ticket #188). Cart ops run on `Session.edit.cart` (a copy of `Session.order.cart`) using the exact same Cart, option, queue (`Session.waiting_ops`), and limit rules as the Draft. Before editing in `ordered`, `ReadOrder` checks the real order: if it already shipped (`is_done()`), adding a product opens a new Draft (`forget_order`), while editing or removing replies `too_late_to_change`. When the edit finishes:
    - Removing the last line drops `Session.edit` and asks if they want to cancel the order (`CancelCodOrder`) before `cancelOrder`.
    - If the total moves (`recalculate_total`), `Session.open_question` becomes `ConfirmChange` (new lines, old total, new total). A new wilaya first gets its delivery cost (`CalculateShipping`), so an address change alone can move the total too. A yes saves via `ModifyOrder(items=..., seen=...)` (and confirms right after if `cod_pending` had a yes in the original message, e.g. "wah, w zid tricot"). A plain no to `ConfirmChange` or to the address question drops `Session.edit` and keeps the order. A side question answers and asks `ConfirmChange` again. A yes that changes the lines or the address updates `Session.edit` and asks `ConfirmChange` again so the customer never approves an unheard total; a yes that only says the same change again saves it. In `cod_pending`, when something asked for is left out (not found, sold out, Cart full), the yes does not confirm: the reply says it and asks the COD question again. `ConfirmCodOrder` stays open until `confirmOrder` answers. A line that `back` refuses to raise goes back to its saved quantity (`only_kept`). A line back in the order keeps its saved price.
    - If the total stays the same (e.g. same-price option swap or address-only change), `ModifyOrder` saves directly and `order_changed` shows `back`'s saved lines and total.
    - If `back` returns `ORDER_CHANGED` (the order is not the one in `seen`), `ModifyResult(stale=True)` triggers `ReadOrder(purpose="stale")` to sync the Session to the real order instead of overwriting concurrent changes. If `back` returns `NO_PENDING_ORDER` (shipped in the middle), `Session.edit` is dropped and the reply is `too_late_to_change`.
    - On `OrderMade`, if `createOrder` returned an earlier order whose lines or address differ from the Draft (a lost `createOrder` response before the customer added another item), the agent catches up with `ModifyOrder` before `ConfirmOrder`.
    - In `cod_pending`, a plain no or cancel asks `CancelCodOrder` ("do you want to cancel?"); a no with a change edits the order and asks to confirm afterward; a yes with no change confirms immediately.
  - **Follow-up** (ticket #164). `trigger = follow_up` becomes `FollowUpDue`: no LLM 1, no Quick check, no tool call, and the Session is not changed. One exception: a Summary whose delivery price is not known yet reads it first, and then waits for a yes like any Summary. It gives two replies, `StillThere` ("still with us?", fixed text per language) and the question that waits, then LLM 2 phrases them like any reply. The question is `AskCodConfirm` for `ConfirmCodOrder`, or the next Draft question or the Summary for an open Draft. No reply (`TurnOutput.reply = None`) for browsing, after a first no (`CancelCodOrder`), and for an order that is made. The customer's answer to a Follow-up is a normal message, so "wah" confirms. Planning and sending are in `back` (section 8.6).
  - **Handback and the real order** (ticket #135). `trigger = handback` becomes `HandbackReceived`: no LLM, no reply. The agent reads back's current order with `ReadOrder(purpose="handback")` (`BackTools.current_order()`, the `GetConversationContext` call: the conversation identity and the time left in the Turn as its deadline) and `orders.sync()` sets the Session from it. A failed read (or no time left) raises `TriggerFailed`: nothing is saved, no failure is counted and no text is made, because no customer waits for it. `server.py` answers the gRPC status `UNAVAILABLE`, `back`'s `message` queue sees the error and sends the handback again (5 tries, exponential backoff from 1 s; see `grpc-contract.md`). The rules:
    - No order, or `CANCELLED`: the Session forgets its order. `ordered` and `cod_pending` go to `browsing`. A Draft the customer is filling stays.
    - Any other order: `Session.order` is filled from it (product, quantity, the unit price the customer was charged, rounded to 2 decimals, address, `confirmed`) and `Session.delivery_address` follows it. `PENDING` is a COD confirmation (`cod_pending` with `ConfirmCodOrder`), unless it is the chat order the Session already knows that is not confirmed yet (it stays `ordered` and the next message tries the confirm again). `CONFIRMED`, `SHIPPED` and `DELIVERED` are `ordered`.
    - An order the Session has not seen replaces the Draft. A handback also drops the shown products; the read of a message that needs the order (below) keeps them, so "the first one" still points at the product shown. The order it has seen (`last_order_id`) leaves a newer Draft alone: a second order in progress is not closed by the old order.
    - The same read fills `Session.order` for a website order the Session does not know: the first quantity or address change in `ordered` or `cod_pending` reads the order, then the message goes through again. So "dir 3" on a website order shows the real cart.
  - `turn/core/address.py`: the Delivery address rules. The address (`wilaya`, `commune`, `street`) is `Session.delivery_address`, beside the Draft, so a place given before a product is picked is kept. `browsing` and `collecting` save it from every message.
    - Place names. With no known wilaya, one place name is the wilaya, in whatever field LLM 1 put it. The same name written twice (wilaya and commune) is only the wilaya, unless it is the known wilaya: then it is also the commune ("Oran", Oran). Once the wilaya is known, code trusts the field LLM 1 chose. Names are compared without case, accents, hyphens or apostrophes. It does not match Latin to Arabic letters, and no list of wilayas or communes is checked.
    - A new wilaya drops the saved commune and street. A new commune drops the saved street. A street in the same message is kept. A first wilaya or commune is not a change, so a street given before it stays.
    - `ignore_street_numbers(heard, text)`: a quantity whose number the customer wrote only inside the street is removed from its `CartOp`. An op with no product and no position is dropped whole. A digit glued to a letter ("3andi") does not count as a number outside the street. It needs the message text, so `run.py` calls it before `transition()`.
    - `next_reply()` asks for the first missing piece: `ask_wilaya`, `ask_commune`, then `ask_street`. With nothing missing it gives `None`.
  - **Summary and chat order** (`summary_sent`, `ordered`).
    - A full Draft (Cart not empty, every option known, nothing left to search, full address) gets the `summary` reply (Cart, `items_total`, `delivery_cost`, `total`, address). `CalculateShipping(purpose="summary")` reads the delivery cost first and `Session.delivery_quote` keeps it, so the yes does not read it again; a new Summary after another message, or a new wilaya, reads it again. With no cost for the wilaya (or an order not in DZD), `delivery_cost` and `total` are `None` and the Summary says the delivery is not counted. The Session moves to `summary_sent` with the open question `ConfirmSummary`.
    - Yes: code sends `CreateOrder` (the Draft id is the idempotency key, see [grpc-contract.md](grpc-contract.md)), with the name the customer gave in the chat (`customerName`), if any. `back` saves it as `Customer.name`. `OrderMade` closes the Draft, saves it as `Session.order`, moves to `ordered` and sends `ConfirmOrder`. The Session is saved after each write. If `confirmOrder` fails (`ToolFailed`), `order.confirmed` stays false and the next customer message in `ordered` tries it again first, before anything else it asks. A cancel or a remove does not retry it: it goes to the COD "are you sure?" first. If `back` refuses the confirm because the order shipped (`OrderLocked`), the reply is `too_late_to_change` and `order.confirmed` is set, so it is not tried again. If the order is cancelled already (`ORDER_ALREADY_CANCELLED`), `run.py` feeds a `CancelResult` with no product name: the Session goes to `browsing`, `order` and the Draft are cleared, and the reply is `order_cancelled`. The same happens in `cod_pending`. A yes with a change to the Cart ("wah, w zid wa7ed": another line, option, quantity or price) shows the new Summary and waits for a new yes; a new address alone in the yes is applied and the order is made. A failed `createOrder` keeps `summary_sent`, so the next yes repeats it with the same key.
    - Before the Summary, `CheckCommune` asks `back` for the official commune and wilaya (`Session.checked_place` remembers it). Refused with `UNKNOWN_COMMUNE` (`CommuneRejected`, also possible from `createOrder` and `modifyOrder`): only the commune is dropped, the wilaya and street stay, the Session goes back to `collecting`, and the reply `unknown_commune` asks again (the CONTEXT.md rule for a failed order).
    - `createOrder` refuses a line (`ProductGone`: `OUT_OF_STOCK`, `NOT_FOUND`, a bad option or a changed price): no order was made, the Session goes back to `collecting`, and the Draft keeps its id. A gone or sold out product leaves the Cart (`product_unavailable`), and the new Summary of the other lines is sent in the same Turn for a new yes; with nothing left it asks what else they want. A sold out or unknown option keeps the line, reads the product again and asks. A changed price (`price_changed`) updates the lines and sends the new Summary. A yes whose message also adds something that could not be added does not make the order.
    - No (or a cancel): back to `collecting`. With no change in the message the reply is `ask_what_to_change`; with a change the new Summary is sent. Anything else (a side question, a new address piece) re-sends the Summary or asks for what is missing.
    - In `ordered`, line and address changes go through `ModifyOrder` (see "Changing a made order until it ships" above), never a second `createOrder`. Anything else replies `anything_else`, and the Session keeps `AnythingElseQuestion`. After that, a no or a thank you replies `goodbye`; a yes replies `anything_else` again.
    - LLM 1 also gets the saved Delivery address and, in `ordered`, the made order.
- `turn/ai/`: `understand()` (LLM 1, strict JSON schema output) and `phrase()` (LLM 2) with Pydantic AI. The models are Gemini (`TURN_GEMINI_MODEL`, default `gemini-3.1-flash-lite`) with Groq (`openai/gpt-oss-120b`) as the fallback; `budgeted()` wraps them in the Turn budget. A provider without an API key is skipped. Each thread builds its own models: `run_sync` gives each thread its own event loop, and an open HTTP connection belongs to one loop, so a model shared by the server threads fails under load. Prompts and templates live in `turn/ai/prompts/`.
  - **Natural phrasing (ticket #189).** LLM 2 gets no template draft in the customer's language. It gets the shop name, tone, target language, one plain-English goal per reply kind (`_GOALS`), the JSON facts (with `unit_price`/`line_total` on cart lines, raw options stripped), the customer's last message, and the last 4 shop messages (`ai`/`merchant`), both JSON-encoded as data only so chat text can never give instructions. `OneMoment` and `human_will_reply` stay fixed. After LLM 2 answers, `check_reply()` checks that required prices/totals/quantities appear (spaces, dots, commas, Arabic digits and common words for 2 are equal; `old_total` is not required on `ConfirmChange`), no currency-tagged price disagrees with Facts, the reply does not repeat one of the last 4 shop messages, it is in the asked language (`turn/ai/reply_language.py`: letters and a few marker words, names from the Facts do not count), a `ConfirmChange` is only proposed (it asks, and never says it is done), an `OrderChanged` alone asks nothing, and a search result is never called "the only one" (`is_one_search()`). On failure it retries once with the reason, then falls back to `template_text`.
  - **Quick check** (spec #156, [specs/quick-check.md](specs/quick-check.md)). Before LLM 1, a decision model (`gemini-decision-1`, Pydantic AI's `GoogleDecisionsModel`, same Google key) answers closed questions about the customer message in one call: yes / no / other to our last question, and the odds that the customer wants a person, is angry, asks to cancel, or says anything more (`extra`: a question, a change, an address, a product). `turn/ai/quick_check.py` asks; `turn/core/quick_check.py::quick_understood()` decides. Code builds the `Understood` itself (with the Session's language, or the message's script when it changed from Latin to Arabic letters or back; nothing else set) only when `extra` is at most 0.2 and one of these holds: the open question is `ConfirmSummary`, `ConfirmChange` or `ConfirmCodOrder` and yes is at least 0.9 (and cancel at most 0.2), or no is at least 0.7; or wants a person is at least 0.8, or angry at least 0.9. The first message of a customer always goes to LLM 1 (`Session.customer_wrote`), because the Quick check does not read the language. For `CancelCodOrder`, Quick check is skipped completely so LLM 1 always reads the answer against the exact question sent in the recent chat. Otherwise LLM 1 reads the message as before. It has its own 2 s timeout inside the Turn's 8 s and is not one of the 3 LLM calls. Any error or timeout is logged and LLM 1 runs: it never makes a Failed Turn. `TurnDeps.quick_check_model`: `None` (tests) is off, `"default"` (`server.py`) builds one per thread, and is off without a Google key. Measured on the labeled set (`turn_evals/cases/quick_check.yaml`, `python -m turn_evals.quick_check`): 28 of 72 lines skip LLM 1, about 0.6 s a call; at the 0.9 angry bar no skip is wrong. The free tier allows 50K input tokens a minute (about 1K a call).
  - Only `TURN_GEMINI_MODEL` and the API keys are read from the environment. The Groq model name is fixed in `turn/ai/models.py`, and the timeouts in `turn/ai/budget.py`.
- `turn/infra/`: `BackTools` wraps the gRPC client (`tools/grpc.py`). It maps `back`'s error codes to typed results that the rules handle, so a refusal is not a failed Turn: `BackTools` also reads: `shipping_cost()` (`calculateShipping`, `None` for a wilaya with no cost) and `current_order()` (`GetConversationContext` through `tools.grpc.fetch_conversation_context`, which raises `ToolCallError`). `UNKNOWN_COMMUNE` from `createOrder` or `modifyOrder` becomes `CommuneRejected`, `OUT_OF_STOCK`, `NOT_FOUND` or an `optionError` from `createOrder` or `modifyOrder` becomes `ProductGone`, `NO_PENDING_ORDER` from `confirmOrder` or `cancelOrder` becomes `OrderLocked`, `NO_PENDING_ORDER` from `modifyOrder` becomes a refused `ModifyResult`, `ORDER_CHANGED` from `modifyOrder` becomes `ModifyResult(stale=True)`, and `ORDER_ALREADY_CANCELLED` from `confirmOrder` or `cancelOrder` becomes a `CancelResult` (the order is cancelled). Any other error is `ToolFailed`. There are two session stores with the same interface (`load`, `save`): `PostgresSessionStore` and `InMemorySessionStore` (tests, no database).
  - `PostgresSessionStore` keeps one JSONB row per Conversation in `agent.sessions` (`conversation_id`, `session`, `updated_at`). It creates the schema and the table with `CREATE ... IF NOT EXISTS` when it starts. It opens one short connection per call, with no pool yet. With the lock and the message read, a Turn opens at least 4 connections. A new field on `Session` needs a default value, so old rows still load. A row that no longer matches `Session` is logged (without its values) and the Conversation starts a fresh Session. Draft ids are random, so a fresh Session never reuses a `createOrder` key.
- **One Turn at a time.** `run_turn()` runs the whole Turn inside `TurnGuard.run_once` (see 6.2.1), so a repeated message gets its first reply (and its escalation reason) and does not run again. An event from `back` has no message id, so it runs every time. It raises `TurnBusy` when the lock is not free in time. The caller must not wrap `run_turn()` in a second `run_once`: it would wait for its own lock.
- **When the Session is saved.** It is loaded at the start of the Turn. It is saved right after the result of every write, and once more before LLM 2 phrases the reply. A Turn that fails after only reads changes only the failure count (see Failures and budget).
- Today it handles four paths. LLM 1's prompt sees the shown products, the Cart (or the made order), the saved Delivery address, our last question and the recent chat. The recent chat is the last 10 messages sent before the one being read (`RECENT_MESSAGES`, `BackTools.recent_messages()`), oldest first. "Before" uses the message's `createdAt`, which `server.py` reads with the message and passes as `TurnInput.sent_at`, so a burst of messages or the same text twice can't mix them up. Messages of Failed Turns that this Turn reads as new are left out of it (`UnreadMessage.sent_at`). Each line is one JSON object a line (`{"from": "customer" | "ai" | "merchant", "text": ...}`), so a customer's text can't pass for a merchant line. It only explains what the new message points to ("li 9bel", "same address"): yes, no, cancel, angry and "a person" come only from the new message. It is read only when LLM 1 runs (not when the Quick check reads the message), with at most 2 s (`RECENT_CHAT_SECONDS`); if `back` can't send it, LLM 1 reads the message without it. `run.py` reuses that same list (no second read) to pass the last 4 shop messages to LLM 2; when Quick check handled the message, LLM 2 runs without them. A message LLM 1 found nothing in (no field filled, or only `question: other`) gets `how_can_i_help` when no Draft or question is open, else `not_understood` and the same question again; only `Session.not_understood` changes, and the 3rd in a row goes to a human. In `cod_pending` and `ordered` the COD and after-order rules answer as before. That question is `Session.open_question`, one at most. It has nine kinds: `ConfirmCodOrder` and `CancelCodOrder` (the COD confirmation), `PickProduct` (which of these products?), `PickOption` (which option for the waiting cart line, with values chosen so far), `PickLine` (which line of the Cart?), `SearchRest` (search the products still waiting?), `ConfirmSummary` (the Summary: yes or no), `ConfirmChange` (the changed order's new total: yes or no) and `AnythingElseQuestion` (the order is made, anything else?). A new website order replaces any open question. Answering a question clears it, except `AnythingElseQuestion`, which stays after the closing reply. In `collecting`, with a product in the Cart and no open question, the prompt also says which address piece is missing, so a bare place name or street can be read.
  - A product question in `browsing`. LLM 1 reads the message, code runs `searchProducts`, LLM 2 writes the reply, and the Session remembers the shown products.
    - No match: `back` also sends up to 3 close products in stock (`similar`), from the same Gemini call that looks for the match. `NoMatch` offers them with prices and they become the shown products, so "the first one" works. When one message asks for many products, a missing one gets close products only when no other product still waits, and only if they are still the shown ones at the end of the Turn. The text of a customer photo goes with the search (`photo`), only to pick close products.
    - LLM 2 gets `more` only when it is true, and must never say a product is the only one, or that there are others when `more` is not there: a search result is not all the shop has.
  - Starting an order. A product and a quantity open a Draft, the customer can add, remove, replace or change the quantity, and the agent collects the saved Delivery address (wilaya, commune, street).
  - The Summary and the made order. A full Draft gets the Summary. A yes makes the order (`createOrder`, then `confirmOrder`). After that, changes go through `modifyOrder` (see the Summary and chat order notes above).
  - The COD confirmation. `order_created` moves the Session to `cod_pending` and sends nothing (`back` ignores the answer, see 8.2). A yes runs `confirmOrder` and moves to `ordered`. A first no or cancel asks "do you want to cancel the order?" (`CancelCodOrder` / `AskCancelOrder`). From there, a yes (with no change) or a second cancel runs `cancelOrder` and moves to `browsing`: `order_created` already closed any chat Draft. A plain no keeps the order and asks `AskCodConfirm` (never confirms by a guess), or returns to `ordered` if the order was already confirmed. Any unclear message, or a yes with a change, asks `AskCancelOrder` again. If `back` refuses the `confirmOrder` or the `cancelOrder` because the order can no longer change (see below), the reply is `too_late_to_change` and the Session moves to `ordered`.

---

## 7. The gRPC boundary

Two services, defined in `contracts/proto/`.

| Service | Proto | Served by | Called by | Address |
|---|---|---|---|---|
| `AgentService` | `agent/v1/agent.proto` | agent | back | `agent:50052` |
| `ToolService` | `tools/v1/tool.proto` | back | agent | `back:50051` |

- **Auth.** Every RPC except `AgentService.Health` needs `authorization: Bearer <INTERNAL_API_KEY>`. Both sides use one shared key. Both sides refuse to start when it is missing or is the old public value.
- **Transport.** Plain text (insecure channels). Safe only because the ports stay on the Compose network.
- **Codegen.** The Python side uses generated stubs in `ecom_agent/grpc_gen/`, committed to git. The TypeScript side loads the `.proto` files at runtime with `@grpc/proto-loader`, so it has no generated code. See [grpc-ts-loading.md](grpc-ts-loading.md).
- **Regenerate.** After a `.proto` change run `ecom_agent/scripts/gen_stubs.sh`. Commit the `.proto` and `grpc_gen/` together.
- **Payloads.** `ProcessMessageRequest` has four ids, a `trigger` and the merchant's `settings`. The agent reads the message text from Postgres itself. `ExecuteTool` sends and returns JSON strings, plus an `idempotency_key` that only `createOrder` uses (the agent sends the Draft id). `GetConversationContext` returns typed fields: the customer, the current order, the current product and the last messages. The agent calls it for the recent chat before LLM 1 (see 6.5), and when it needs `back`'s current order (`BackTools.current_order()`, 1 message: a handback, an order status question, a change to an order it does not know yet).
- **Decisions.** `DECISION_REPLY` and `DECISION_ESCALATE` are used. `DECISION_UNAVAILABLE` exists, and `back` treats it like escalate, but the agent never sends it.
- **Deadlines.** `ExecuteTool` 15 s (or the time left in the Turn) and `GetConversationContext` 5 s from the agent. From `back` (`back/src/grpc/agentDeadline.ts`): a customer message 20 s (the 10 s turn lock wait, the 8 s Turn and a 2 s margin), an agent event 10 s. The lock wait comes from `TURN_LOCK_TIMEOUT_SECONDS`, the same variable the agent reads. On a deadline the job fails and BullMQ retries it.
- **Tool list.** `contracts/src/generated/tools.json` is generated from the backend registry by `back/scripts/export-contract.ts`. `back` has a test that fails if it drifts. The Python tool definitions are a hand copy and no test covers them.

Full rules: [grpc-contract.md](grpc-contract.md), [contracts/README.md](../contracts/README.md).

---

## 8. Main flows

### 8.1 Inbound customer message

```mermaid
sequenceDiagram
    participant C as Customer
    participant O as openwa
    participant B as back webhook
    participant Q as message queue
    participant W as relay worker
    participant A as agent
    participant T as ToolService
    participant DB as postgres

    C->>O: message
    O->>B: POST /whatsapp/webhook
    B->>DB: save Message IN
    B->>Q: add job with messageId
    B-->>O: 200
    Q->>W: job
    W->>DB: load message and conversation
    alt human owns the conversation
        W-->>W: stop, no reply
    else agent owns it
        W->>A: ProcessMessage
        A->>DB: read Message row
        loop tools needed
            A->>T: ExecuteTool
            T->>DB: scoped read or write
            T-->>A: result
        end
        A-->>W: REPLY or ESCALATE
        alt REPLY
            W->>DB: save Message OUT
            W->>O: send text
            O->>DB: attach whatsappMessageId
            O->>C: reply
            O-->>B: message.sent, skipped as duplicate
        else ESCALATE
            W->>DB: takenOverByHuman, notification
        end
    end
```

If the agent call fails, the job is retried up to 5 times. After that the job is dropped and the customer gets no answer.

### 8.2 Order created (Shopify)

```mermaid
sequenceDiagram
    participant S as Shopify
    participant B as back
    participant DB as postgres
    participant O as openwa
    participant C as Customer

    S->>B: POST orders webhook (HMAC)
    B->>B: verify HMAC on raw body
    B->>DB: upsert customer and order
    B->>DB: create or update conversation, set currentOrderId
    B->>O: send order message (merchant template)
    O->>C: WhatsApp message
    B-->>S: 200
    B-->>B: emit order.created (SSE)
```

With no merchant template, the order message is a French default that ends with a yes/no COD question (`modules/whatsapp/orderMessage.ts`; `front` keeps the same default in the `settings.json` texts). The template can use `{address}` (street, commune and wilaya) or `{wilaya}` alone; a template a merchant saved before keeps its own text.

For a new order that is `PENDING` (it needs COD confirmation), `back` also queues an agent event. The relay worker calls `ProcessMessage` with `trigger = order_created` and sends nothing from the answer. A paid Shopify order (`CONFIRMED`) gets a message with no question, and the agent gets the `order_confirmed` trigger instead, so it reads the order from `back`. Neither path sends it while WhatsApp is not connected: the Shopify path sets `Order.notifyPending`, and `sendMissedOrderNotifications` sends the waiting ones when OpenWA reports the session as connected. A message that was sent but could not be saved is not sent again. After 3 failed sends while WhatsApp is connected (`Order.notifyFailures`), the order stops waiting and the merchant gets a notification. The Shopify path also sends none for an order with no phone.

For simulated orders (`POST /orders/simulate-order`), `ingestOrder` does the same work, then sets the conversation state to `WAITING_CONFIRMATION` and queues an `order-confirmation` job. That job sends a fixed three-message text in Derdja, French or Arabic (`orderConfirmation.templates.ts`), by the merchant's language setting (`auto` is Derdja), with the full address. The last line is a yes/no COD question in every language.
The two paths use different texts. Only the simulated path sets the state.

### 8.3 Customer confirms or cancels

1. The customer replies "yes" or "cancel". This is the normal flow of 8.1.
2. The agent picks `confirmOrder` or `cancelOrder`.
3. `back` fills `orderId` from `Conversation.currentOrderId` if the agent did not send it.
4. The handler changes the order status and moves the conversation to `CONFIRMED` or `CANCELLED`.
5. The agent writes the reply.

In the agent's tool definitions, `orderId` is optional for `confirmOrder`, `cancelOrder`, `modifyOrder` and `getOrderStatus`. The agent leaves it out and `back` uses the current order.
Confirming an order does not create a shipment.

### 8.4 Escalation

Escalation happens in these ways (the agent never calls `escalateConversation`; code decides, see 6.5):
- `run_turn()` crashes (`DECISION_ESCALATE` with no reason), or the last try of a message gets no answer from the agent. `back` uses the reason `agent_error`.
- The customer asks for a human, got a broken product, or wants a refund or return on a received order (`asked_human`), or is angry (`angry`), too many Turns fail in a row (`stuck`, 3 by default), or 3 messages in a row are not understood (`not_understood`). `TurnOutput` carries the reason and a fixed text for the customer.
- The merchant puts a conversation on hold (`PATCH /orders/bulk-hold`). This sets only `takenOverByHuman`.

On escalation `back` first sends the customer the agent's text, or its own when there is none (`modules/ai/handover.ts`, in the shop's language). Then it sets `takenOverByHuman=true`, `escalatedAt`, `escalationReason` and `status=ACTIVE`, and creates a `Notification` with the reason. The chat goes to a human even when that message cannot be sent. `status=ACTIVE` puts a chat that was resolved before back on the Escalations page.
The merchant sees it in the dashboard (Escalations page and notifications), then answers from their own phone.

**Handback.** The merchant gives the chat back to the agent in one of two ways:

| Action | Chats it covers | Also sets |
|---|---|---|
| `POST /escalations/:id/resolve` or `POST /escalations/resolve-all` | The escalated chat (resolve all: every open escalation), with or without an order | `status=RESOLVED` |
| `PATCH /orders/bulk-hold` with `hold: false` | The chats whose current order is picked | nothing |

The agent reads the current order and sets its Session from it (see 6.5). It sends no message.

`modules/escalations/handBack.ts` runs both. It releases a chat with one write that matches only a held chat, then queues `trigger = handback` if that write changed the row. So a chat that is already released gets no second handback, even when two requests arrive together. If the job cannot be queued, the chat stays released and the error is only logged. No message goes to the customer.

### 8.5 Delivery status

1. The merchant connects a carrier and calls `POST /delivery/ship-order/:orderId`.
2. `back` creates the parcel and stores the tracking number.
3. The carrier calls `POST /delivery/webhook/<provider>`.
4. `back` asks the carrier's API for the status, maps it to `SHIPPED`, `DELIVERED` or `CANCELLED`, updates the order, and messages the customer for `shipped` and `delivered`. The same event twice sends one message.
5. If the carrier does not answer, the order does not change and the webhook gets 502.

Only Maystro works today. See 4.11.

### 8.6 Follow-up

`modules/followUps/followUps.ts` holds the rules. `followUps.plan.ts` and `followUps.service.ts` give it Prisma, the queue and the agent.

1. After the agent reply or the COD confirmation text is delivered, `back` plans. If the send failed, it plans nothing. It does not know if a question waits. The agent knows (section 6).
2. The plan saves the question time in `Conversation.followUpPlannedAt` and sets `followUpsSent` to 0. It adds one delayed `follow-up` job per wait time, each counted from the question time. The wait times are `AgentConfig.followUpDelays` in hours (default 2, 24, 48). They are read at plan time, so a change applies to new questions only. Rules (shared schema `followUpSettingsSchema`, checked by the front and by `PUT /agent-config`): 1 to 5 wait times, each a whole number from 1 to 168. If `AgentConfig.followUpsEnabled` is false (default true), nothing is planned. The job id has the question time, so a new question makes new jobs and the old ones are stale.
   **Night.** Nothing goes out from 21:00 to 09:00, Algeria time (`followUps.ts::afterNight`). A Follow-up due at night runs between 09:00 and 09:30. When several are due in the same night, only the last one is planned. The worker checks the hour again, so a late job waits for the morning too.
3. When a job is due, it does nothing if the plan was replaced, the chat is taken over or escalated, the customer is blocked, the agent is off or paused by the plan, Follow-ups are off (this stops the jobs already planned), or the customer wrote after the question. Removing jobs is not needed.
4. Otherwise it calls the agent with `trigger = follow_up`. An empty answer, or any decision but a reply, sends nothing. An agent or gRPC error fails the job (it retries) and the customer gets no message.
5. A reply goes out through `deliverAssistantReply`. It returns true only when WhatsApp took the messages. Then `followUpsSent` is set to `step + 1` (only if the plan is still current). A job whose step is already counted does nothing, so a retry cannot send the same Follow-up twice. If delivery returns false, nothing is counted and the job does not retry. A Follow-up reply does not plan again, because it does not pass through the agent bridge.
6. The customer is checked again after the agent answers, because a message can arrive during the call. A chat handback clears `followUpPlannedAt`, so an old plan does not resume.
7. **No answer.** Each job carries `steps`, the number of Follow-ups in its own plan (so a later change of the wait times does not move the mark). After the last one is sent (`step + 1 >= steps`), `markNoAnswer` sets `Order.noAnswerAt` on the conversation's current order, but only if it is still `PENDING`. It is a mark, not an order status, and the order is not cancelled. A failed send, or a step that is not the last, sets nothing. When the customer writes again (`conversationService.addMessage` for an inbound message, and the simulated message), `orders/noAnswer.ts::clearNoAnswer` clears the mark. The Orders page has a "No answer" filter (`GET /orders?noAnswer=true`, read from the URL `?noAnswer=true`) and a tag on each marked order. The home page shows the count (`GET /orders?noAnswer=true&limit=1`, `pagination.total`) and links to that list. Both are scoped to the merchant (`orders/ordersWhere.ts`).

---

## 9. Frontend (`front/`)

### 9.1 Stack

React 18, Vite 5, TypeScript, Tailwind 3, `react-router-dom` 6, `i18next` (French, English, Arabic), `sonner` for toasts, `lucide-react` icons.
Server state uses TanStack Query (`front/src/api/queries.ts`); accessible primitives use Radix (`front/src/components/primitives/`); tokens and fonts are in `front/src/styles/tokens.css` and `@fontsource` (IBM Plex Sans / Arabic / Mono). The shell is in `front/src/components/layout/` and every dashboard screen renders through `Page`. `/design` lists the primitives and states.

### 9.2 Routes (`front/src/App.tsx`)

| Path | Page | Notes |
|---|---|---|
| `/login`, `/signup` | auth pages | Sign-up leads to email code verification |
| `/onboarding` | resume | Redirects to the server-derived `nextStep` from `/onboarding/status`, or `/dashboard` when onboarding is complete |
| `/onboarding/store` | Shopify connect | Real store status, disconnect, re-register webhooks; specific error fixes with retry |
| `/onboarding/whatsapp` | QR pairing | QR countdown and auto-refresh before expiry, manual refresh, pending-session resume after reload, polling with backoff/120 s timeout/unmount cleanup, "still waiting" hint, pairing-code tab |
| `/onboarding/agent` | agent settings | Saves shop name and config; sample preview uses fixed language/tone copy (no LLM call) |
| `/onboarding/activate` | activation | Checklist from `/onboarding/status`: store, WhatsApp, catalog product count and saved agent config; missing rows link to their step; activation error retry |
| `/dashboard` | Overview | Real KPIs, order activity chart, needs-attention queue beside it, recent orders |
| `/dashboard/orders` | orders ledger | URL state (filters, sort, columns), infinite cursor scroll, `?order=<id>` detail drawer, bulk actions, ship |
| `/dashboard/customers` | customers | Bulk block |
| `/dashboard/catalog` | products | Toggle agent per product |
| `/dashboard/escalations` | escalations | Shows why the agent handed over (`escalationReason`). Links to `wa.me` to reply from a phone |
| `/dashboard/settings` | settings | Routed sections `/agent`, `/store`, `/whatsapp`, `/wilaya`, `/delivery`, `/account`; legacy `?tab=` links redirect |
| `/dashboard/billing` | `pages/dashboard/Billing.tsx` | Trial/subscription status, plans from `config/plans.ts`, usage counters, invoices, Chargily checkout; sidebar bottom nav + account link; legacy `/dashboard/settings/billing` and `?tab=billing` redirect here |
| `/design` | design system | Primitives and token reference |
| `/dashboard/notifications`, `/dashboard/profile` | | |

The Inbox route `/dashboard/inbox` covers conversations and takeover. Forgot/reset password routes exist at `/forgot-password` and `/reset-password`.

Layout routes (`AppLayout`, `OnboardingLayout`, `SettingsLayout`) are imported eagerly so the shell and the settings inner sidebar stay mounted while child pages change. Each lazy page route has its own `<Suspense>` boundary and a page-specific skeleton (`components/layout/PageSkeletons.tsx`, `pages/onboarding/OnboardingSkeletons.tsx`, `pages/dashboard/settings/SettingsSkeletons.tsx`), so onboarding no longer shows the dashboard fallback and settings section switches keep the inner navigation stable.

### 9.3 How it talks to the backend

- `front/src/lib/api.ts` uses `fetch` with `credentials: 'include'` and an empty base URL. All calls are relative paths.
- In development, Vite proxies each API prefix to `back` (`front/vite.config.ts`). The committed target is `http://back:3000`, which works inside the Docker `front` container. On a laptop outside Docker it must be `http://localhost:3000`, so the target should come from an env variable.
- On a non-GET request it reads the `csrf-token` cookie and sends `X-CSRF-Token`.
- On `401` it calls `POST /auth/refresh` once, shared between parallel requests, then retries. If that fails it raises an `auth:expired` event.
- Tokens are never in JavaScript. Only a small `user` object is kept in `localStorage`.
- `lib/notifications.tsx` opens the SSE stream at `/whatsapp/events`.

### 9.4 i18n

Locale files: `front/src/i18n/locales/{fr,en,ar}/*.json`, same keys across all three locales, enforced by a copy-parity test. French, English and Arabic are localized, dates/numbers/currency use `Intl` helpers in `lib/format.ts`, and Arabic sets `<html lang="ar" dir="rtl">` with logical Tailwind utilities and an Arabic font. The pseudo-locale `ar-XB` checks key coverage. New UI copy goes in locale files; sample agent replies for the onboarding preview live in `pages/onboarding/agentPreview.ts` because they show the configured customer language rather than the dashboard locale.

---

## 10. `shared/`, `contracts/`, `landing/`

**`shared/`** (`@ecomassistant/shared`): TypeScript source consumed directly by workspace packages. Contains the 58-wilaya list (`WILAYAS`, `getWilayaCode`), delivery provider metadata, and zod schemas and types. Only the wilaya and provider helpers are imported anywhere. The types have drifted from the Prisma enums.

**`contracts/`** (`@ecomassistant/contracts`): the `.proto` files, the tool name list, and `src/generated/tools.json`. It is the single source of truth for the back-to-agent contract. Rules are in [contracts/README.md](../contracts/README.md).

**`landing/`**: a separate Next.js 16 and React 19 marketing site with Tailwind 4 and its own npm lockfile. It is not part of the pnpm workspace. It shows prices that do not match `back/src/config/plans.ts`.

**Workspace.** `pnpm-workspace.yaml` lists `back`, `front`, `shared`, `contracts`. `OpenWA/` and `landing/` are separate apps with their own `package-lock.json`.

---

## 11. Configuration

There are three kinds of env file, and they are not interchangeable.

| File | Read by | When |
|---|---|---|
| root `.env` (from `.env.example`) | Docker Compose (`env_file:`) for every service except `front` and `openwa`, which get only the variables named in `docker-compose.yml` | Always with Compose |
| `back/.env` | `back` when run with `pnpm dev` outside Docker | Local dev |
| `ecom_agent/.env` | `ecom_agent/config.py` | Agent outside Docker only |

Compose does not read `back/.env` or `ecom_agent/.env`. Inside the `back` container the bind mount still shows `back/.env`, but `dotenv` does not overwrite variables that Compose already set, so the root `.env` wins.

Variables by owner:

| Group | Variables | Read by |
|---|---|---|
| Database | `POSTGRES_*`, `DATABASE_URL` | postgres, back, agent |
| Redis | `REDIS_URL`, `REDIS_HOST` | back |
| Auth | `JWT_SECRET`, `JWT_EXPIRES_IN`, `REFRESH_TOKEN_TTL`, `GOOGLE_*` | back |
| Encryption | `ENCRYPTION_KEY` (64 hex characters) | back |
| Internal gRPC | `INTERNAL_API_KEY` | back and agent (must match) |
| gRPC addresses | `AGENT_GRPC_ADDR` (back to agent), `TOOLS_GRPC_ADDR` (back bind), `BACK_TOOLS_GRPC_ADDR` (agent to back), `TOOLS_GRPC_ENABLED` | back and agent |
| WhatsApp | `OPENWA_URL`, `OPENWA_API_KEY` (also openwa), `OPENWA_WEBHOOK_SECRET`, `INTERNAL_URL` | back |
| Dashboard | `VITE_API_PROXY_TARGET`, `VITE_DEV_AUTH` | front |
| LLM (agent) | `GROQ_API_KEY`, `GOOGLE_API_KEY`, `TURN_GEMINI_MODEL` | agent |
| Turn lock | `TURN_LOCK_TIMEOUT_SECONDS` (default 10) | agent (how long a Turn waits) and back (its deadline). `back` does not start if it is not under 300, the time the message retries last |
| LLM (back) | `GEMINI_API_KEY_1..6` | back media and catalog tools |
| Shopify | `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`, `SHOPIFY_SCOPES` | back |
| Billing | `CHARGILY_*` | back |
| Email | `EMAIL_TRANSPORT` (optional), `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USER`, `EMAIL_PASSWORD`, `EMAIL_FROM`, `EMAIL_FROM_NAME`, optional `EMAIL_PROVIDER_API_KEY` | back |

`back/src/config/index.ts` throws at start if a required variable is missing. These have no fallback: `DATABASE_URL`, `JWT_SECRET`, `JWT_EXPIRES_IN`, `CHARGILY_BASE_URL`, `CHARGILY_PUBLIC_KEY`, `CHARGILY_PRIVATE_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `ENCRYPTION_KEY`, `INTERNAL_API_KEY`, `OPENWA_API_KEY`, `OPENWA_WEBHOOK_SECRET`. The Gemini client needs at least one Gemini key. Email is not required to start in development: the mail service logs messages when no SMTP or SendGrid credentials are set. Production requires either SMTP (`EMAIL_USER` and `EMAIL_PASSWORD`, optionally `EMAIL_HOST`/`EMAIL_PORT`) or `EMAIL_PROVIDER_API_KEY`.
It also refuses the old public value of `INTERNAL_API_KEY`, and outside dev the ones of `OPENWA_API_KEY` and `OPENWA_WEBHOOK_SECRET`. `NODE_ENV` defaults to `development`, so set it on a server.

The encryption key: `back/scripts/reencrypt-secrets.ts` saves old secrets again with `ENCRYPTION_KEY`. Run it once after the key is set. If the key is lost, merchants must connect their shop and carrier again.
`.env.example` still lists `MESSAGE_HANDLER` and `LANGSMITH_*`, which no code reads.

---

## 12. Cross-cutting concerns

### 12.1 Multi-tenancy

- Every business table has `merchantId`.
- HTTP routes take the merchant from the login token (`req.merchant.merchantId`).
- gRPC tools take it from the `Conversation` row.
- WhatsApp webhooks take it from the `WhatsAppSession` row.
- The delivery webhook looks for the order across merchants, but asks the carrier with the token of the order's own merchant.
- The two no-login test routes accept any `merchantId` (dev only: 404 when `NODE_ENV` is not `development`).

### 12.2 Security model today

Good:
- httpOnly, same-site strict cookies, double-submit CSRF, revocation in Redis.
- Shopify OAuth nonce and HMAC checks.
- Tool identity comes from the database row.
- Non-root user in the agent image.

Weak (details in the report):
- OpenWA runs without `NODE_ENV=production`, so its own checks and its open Swagger page stay in dev mode. Redis has no password.
- No TLS, no backups and no production images yet.
- Public `/uploads`. Secrets and phone numbers in logs.
- No `helmet`, open CORS, no request timeout.

### 12.3 Reliability

- Queue jobs retry with backoff. The agent side is safe to repeat: one Turn at a time per Conversation, one saved result per message, and one order per message (see 6.2.1). `back` sends the jobs of one Conversation one at a time and in order (4.6.1).
- `back` gives the customer message call a 20 s deadline: 10 s for the turn lock, 8 s for the Turn and a margin. A longer call fails and BullMQ retries; the retry waits for the turn lock and gets the saved result. The agent does not stop a Turn when `back` cuts the call.
- A job that waits for its Conversation holds no worker slot of `back`. It only takes one for a moment, every 500 ms. Thousands of waiting jobs would slow the others. The agent's lock is only met when `back` runs a job again while the first call still runs.
- The Sessions and the per-message results are saved in Postgres. Nothing deletes old `agent.turn_results` rows yet.
- The webhook does slow work (transcription) before it answers OpenWA.
- Outbound sends have no retry, except the first message of a website order.

### 12.4 Observability

- `back`: `console.log` almost everywhere. pino for gRPC only.
- `agent`: Python `logging` at INFO. The full state and message text are logged.
- No metrics, no tracing, no error reporting.
- Health: `GET /health` on `back` checks no dependency. gRPC `Health` on the agent checks Postgres only.

### 12.5 Testing and delivery

- `back` tests run with `npm test`. `src/__tests__/merchantSettings.test.ts` (settings from the API to the customer) `src/__tests__/messageOrder.test.ts` (order from the webhook to the agent), `src/queues/__tests__/conversationLine.test.ts` (Redis only) and the other tests on real Postgres (like `*.postgres.test.ts`) are skipped unless `TEST_DATABASE_URL` and `TEST_REDIS_URL` are set; use throwaway ones. `front`, `shared`, `contracts` have none.
- `ecom_agent` has pytest tests in `ecom_agent/tests/` and evals in `ecom_agent/turn_evals/`.
  - Tests: from `ecom_agent/`, `uv pip install -r requirements-dev.txt`, then `pytest`.
    `requirements-dev.txt` adds pytest and Pydantic Evals to `requirements.txt`; the Docker image installs only `requirements.txt`.
    The tests use fake models only (`models.ALLOW_MODEL_REQUESTS = False`), so they need no key and no network.
    The retry tests (`test_turn_guard.py`, `test_retry_settings.py`) need no database. The Postgres cases in `test_turn_guard.py` are skipped unless `TEST_DATABASE_URL` is set. They call `pg_advisory_lock`, and one test writes to `agent.turn_results`. The Postgres cases in `tests/agent_turn/test_session_saving.py` need the same variable. They create `agent.sessions` and leave their rows there, so use a test database.
    `tests/agent_turn/test_side_questions.py` and `test_handback.py` run `run_turn()` for the side question, cancel, second order, COD change and handback cases; the fake shop (`turn_evals/fake_shop.py`, one `FakeShop` per test) also fakes `GetConversationContext` (`fake_get_context`). `test_server_turn.py` covers how `serve()` builds the service and `ProcessMessage` with `run_turn()`, with fake models and the fake shop. `tests/agent_turn/test_threads.py` runs Turns on 10 threads against a fake LLM server on localhost. Neither needs a database or a key. `test_reliability.py` covers the stop on `SIGTERM`, the kept connection and `Health`; its one Postgres case needs `TEST_DATABASE_URL` and ends the connections named `ecom_agent_read`.
  - The agent's evals are in `ecom_agent/turn_evals/` (Pydantic Evals, `requirements-dev.txt`). Each case is a short
    chat in `turn_evals/cases/*.yaml`, run through the real `run_turn()` with one real model and a `FakeShop`.
    - Run: from `ecom_agent/`, `python -m turn_evals.run --model gemini` (or `groq`). Options: `--cases`, `--only`,
      `--repeat`, `--no-judge`, `--quick-check`, `--fallback groq` (a second model used only when the first one
      fails, like the agent's own Gemini then Groq).
    - Code checks: what back wrote (created, confirmed, cancelled, changed), escalation, failed Turns. A write the case
      does not expect, or one made before the last step, is a false one. `gemini-decision-1` judges the reply text only, with closed questions (right language, Algerian words, polite, true facts, answers the question, does the expected thing); a score under 0.5 fails it.
    - Pass: no false create, confirm or cancel, and 90%+ of cases pass the code checks.
    - Results: `turn_evals/results/<date>-<model>-<cases>.md`, plus a `.log` with why a Turn failed.
    - Free tiers: the runner waits so a run stays under 13 Gemini requests or 4 Groq requests a minute.
    - The runner gives a Turn 60 s and an LLM call 25 s (the agent's own limits are 8 s and 3 s), so a slow free tier
      does not count as a failed Turn.
- `lint` scripts are `echo 'lint ok'`.
- CI: `.github/workflows/ci.yml` runs on every PR and push to `dev` and `main`: agent pytest (with Postgres) and the gRPC stub check, the `back` and `front` build and `back` tests, and the `landing` lint and build.
- Git: `dev` is the default branch and `main` is for releases. Work goes in `feat/<name>` and `fix/<name>` branches and merges to `dev` by pull request.

---

## 13. Known gaps

Grouped by what they block.

| Gap | Evidence | Where to look |
|---|---|---|
| Unsafe to expose to a network | no-login routes, webhook bypass, open ports, hardcoded key | [PROJECT_REPORT.md](PROJECT_REPORT.md) |
| Confirmed orders are not shipped | `confirmOrder` only changes status | [roadmap.md](roadmap.md) |
| The agent does not stop when `back` cuts the call | the customer message call has a 20 s deadline, but the agent never checks `context.is_active()` and has no graceful shutdown (the agent side of retries is safe, see 6.2.1) | [PROJECT_REPORT.md](PROJECT_REPORT.md) |
| Not deployable | dev-mode images, `db push`, CI has no lint, Docker build or migration check | [PROJECT_REPORT.md](PROJECT_REPORT.md) |
| The agent cannot match a product photo to the catalog | back only writes a text caption | [roadmap.md](roadmap.md) |
| WooCommerce, official WhatsApp API, stored payment methods | plan limits (they pause the agent) and cancel/reactivate work; payments stay hosted-only through Chargily; WooCommerce and Cloud API are later items | [roadmap.md](roadmap.md) |


---

## 14. Glossary

The domain words (Merchant, Customer, Conversation, Flow, Draft, Escalation and others) are in [CONTEXT.md](../CONTEXT.md).
Technical terms:

| Term | Meaning |
|---|---|
| JID | A WhatsApp address, for example `2137...@c.us`. |
| LID | A privacy id WhatsApp uses instead of a phone number in some chats. |
| OpenWA | The WhatsApp bridge service. |
| Baileys | The WhatsApp Web library OpenWA uses here. Unofficial. |
| BullMQ | The job queue library on Redis. |
| gRPC | The typed call protocol between `back` and the agent. |
| Proto | The `.proto` file that defines gRPC messages and services. |
| Pydantic AI | The Python library the agent uses to call the LLMs (LLM 1 and LLM 2). |
