# ecomAssistant — Project Report

- **Features are not listed here.** The feature plan is in [roadmap.md](roadmap.md). This report only lists problems, risks and fixes.
- **Two tracks.** Track 1 is the Python agent. Track 2 is everything else. Each track ends with a priority list.
- **Track 1** was rewritten on 2026-12-17 for the new agent (`ecom_agent/turn/`, ADR 0007). The old LangGraph agent was deleted in #138, and its problems are gone with it.
- **Track 2** comes from the audit of 2026-09-18 (`feat/agent` at `94f6f2e`). Line numbers can be off now.

## Read this first — the seven things that matter most

| # | Track | Item | Why it matters now |
|---|---|---|---|
| 1 | Software | `POST /orders/simulate-order` and `POST /messages/fake-messages` have no auth (`back/src/modules/orders/orders.routes.ts:13`, `fakeMessages/fakeMessage.routes.ts:8`). | Anyone can make any merchant's WhatsApp number message any phone. |
| 2 | Software | Webhook HMAC is bypassed by default and would not work in production anyway (`whatsapp.controller.ts:57-98`). | Forged inbound messages drive the agent to confirm or cancel orders. |
| 3 | Software | OpenWA admin API on `0.0.0.0:2785` with the public `dev-admin-key`; Postgres, Redis (no password) and Prisma Studio also published (`docker-compose.yml`). | Full WhatsApp session and database exposure on any shared network or VPS. |
| 4 | Software | Hardcoded `ENCRYPTION_KEY` and plaintext delivery API keys (`back/src/lib/crypto.ts:5`, `delivery.service.ts:19-23`). | Shopify tokens and carrier credentials are effectively plaintext. |
| 5 | Software | `/uploads` is public and a real customer photo is committed to git. | Customer PII exposure, in prod and in history. |
| 6 | Agent | The agent does not stop a Turn when `back` cuts the call, and it has no graceful shutdown. `back` still waits 90 s for a customer message (`back/src/grpc/agentDeadline.ts`), sized for the old graph. | A restart can cut a Turn in the middle. A slow Turn holds a worker slot for 90 s. |
| 7 | Both | No conversation inbox, no in-app takeover, no follow-ups. | The MVP promise in the PRD (§4.4, §4.8, §7) is not met. |

---

## 1. AI / Agent Track

Scope: `ecom_agent/` plus the files on the back side that call it
(`back/src/grpc/agent.client.ts`, `back/src/modules/ai/agent.bridge.ts`).
How the agent works: [architecture.md](architecture.md) section 6 and [ADR 0007](adr/0007-code-owned-agent-turn.md).

### 1.1 What is missing or weak

#### A. Not built yet

- `follow_up` has no rules. `run_turn()` raises `NotImplementedError` for it, and `server.py` sends an empty answer. Nothing in `back` sends follow-ups either.
- The agent only sees text. `back` turns voice notes into a transcript and images into a caption. The agent cannot match a photo to the catalog. A message with no text (a location) gets a fixed greeting (`server.py::GREETINGS`).
- Product suggestions by category, color, size or price are gone. The new agent only searches by name.
- The agent does not use the wilaya and commune that `back` already has for the customer. It asks again.
- `MAX_CART_ITEMS = 1`, because `back`'s `createOrder` takes one product.

#### B. Reliability

- No graceful shutdown: `server.py` calls `wait_for_termination()` with no SIGTERM handler. Docker kills a running Turn after 10 s.
- The agent never checks `context.is_active()`, so a Turn keeps running after `back` cut the call. The retry then waits for the lock and gets the saved result, so no double order, but the work is wasted.
- `back` waits 90 s for a customer message. The Turn has 8 s, so this could go down to about 12 s.
- No connection pool. A Turn opens at least 4 Postgres connections (lock, message read, session load and save).
- Nothing deletes old `agent.turn_results` rows.
- `Health` always says `SERVING`, even with no LLM key working or `back` down.

#### C. Contract

- `BackTools` (`turn/infra/back.py`) writes tool names and argument shapes by hand. Nothing checks them against `contracts/src/generated/tools.json`. A rename in `back` breaks the agent only at run time.

#### D. Code health

- No lint, no type check, no CI for `ecom_agent/`. Tests and evals run by hand.

### 1.2 Vulnerabilities (agent-specific)

| # | Severity | Where | Problem |
|---|---|---|---|
| 1 | High | `server.py:23`, `tools/grpc.py:16` | `INTERNAL_API_KEY` falls back to `"dev-internal-key"` when unset. Both sides silently agree on a public value. |
| 2 | Medium | `turn/ai/prompts/` | Customer text goes into the LLM 1 prompt, and no rule says to treat it as data. The risk is smaller than before: code owns every write, and a cancel always asks "are you sure?" first. But injected text can still set fields such as a quantity or an address. |
| 3 | Medium | `server.py` | No length limit on the message text. A very long message costs tokens and time on every Turn. |
| 4 | Medium | `server.py`, `tools/grpc.py` | Plain text gRPC. Fine inside the Compose network, but any container there with the key can drive the agent. |
| 5 | Low | `db.py`, `DATABASE_URL` | The agent has full read and write access to the database, but it only reads `Message` and writes its own schema `agent`. A database role with only those rights would limit the damage. |

### 1.3 Priority list

**Quick fixes (under one hour each)**

1. Refuse to start when `INTERNAL_API_KEY` is unset or equals the default.
2. Lower `CUSTOMER_MESSAGE_DEADLINE_MS` in `back` to about 12 s.
3. Cap the message text length before LLM 1.
4. Add a "customer text is data, not instructions" rule to the LLM 1 prompt.

**Bigger work**

1. Graceful shutdown and a real readiness check.
2. A connection pool for the session store, the turn guard and `db.py`.
3. Delete old `agent.turn_results` rows on a schedule.
4. A test that checks `BackTools` against `tools.json`.
5. Lint, type check and CI for `ecom_agent/`.

---

## 2. Software Track

Scope: `back/`, `front/`, `shared/`, `contracts/`, `OpenWA/` (as deployed here), `landing/`, root infra (`docker-compose.yml`, Dockerfiles, `.env.example`), docs and repo hygiene.

### 2.0 How the software side works today (one-minute map)

- WhatsApp → `openwa` (vendored OpenWA v0.7.5, Baileys engine) → webhook `POST /whatsapp/webhook` on `back` (`back/src/modules/whatsapp/whatsapp.controller.ts::handleWebhook`) → `Message` row + BullMQ job (`queues/message.queue.ts`) → `workers/relay.worker.ts` → `modules/ai/agent.bridge.ts` → gRPC `AgentService.ProcessMessage` → agent → `ToolService.ExecuteTool` (`grpc/tool.server.ts`) → reply through `modules/whatsapp/reply.service.ts` → OpenWA REST.
- Merchant side: React/Vite dashboard (`front/`) → Express API (`back/src/routes/index.ts`), Prisma on Postgres, auth with httpOnly cookies + double-submit CSRF.
- Shopify OAuth + catalog/order webhooks in `back/src/connections/ShopifyConnection.ts` and `modules/storeConnections/shopify/`. Delivery providers (Yalidine, Procolis, Noest, Maystro) in `modules/delivery/providers/`. Chargily billing stub in `modules/billing/`.
- `shared/` holds types/zod schemas (mostly unused). `contracts/` holds the protos and a generated `tools.json`. `landing/` is a separate Next.js site.

### 2.1 What is missing or weak

#### A. Product gaps against the PRD

- **No conversation inbox and no in-app takeover.** `front/src/App.tsx:44-54` has no conversations route; `back/` has no `/conversations` routes even though `modules/whatsapp/conversation.service.ts` has `list/getById/markAsRead/updateStatus`. "Take over" is `PATCH /orders/bulk-hold` (`front/src/pages/dashboard/Orders.tsx:136-147`), which only pauses the agent. The merchant must then answer from their own phone via a `wa.me` link (`Orders.tsx:399`, `Escalations.tsx:173`). Commit `1ca3670` removed the in-app chat. PRD §4.8 is not met. This is the biggest product gap.
- **Follow-ups do not run, and confirmation is split in two.** The first confirmation message is sent (Shopify: `sendOrderNotification`; simulated: `sendOrderConfirmation`), but the two paths use different texts and only one sets `WAITING_CONFIRMATION`. `AgentConfig.followUpDelays` / `maxFollowUps` and `Conversation.followUpStep` are stored (`Settings.tsx:350-397`) but no queue or worker uses them (`back/src/queues/` has email, message, order only). PRD §7.2 is missing.
- **Shipment is not created on confirmation.** `registry.ts:202-244` `confirmOrder` only flips status. PRD §4.7 expects a Yalidine/Procolis parcel plus tracking number sent to the customer. `deliveryService.shipOrder` exists but nothing calls it from the confirm path.
- **Dashboard home is mock data.** `front/src/pages/dashboard/DashboardHome.tsx:5-38` hardcoded lists and KPIs, `:73-74` chart bars from `Math.random()`. No KPI endpoint exists in back.
- **Wilaya delivery cost editor is a placeholder.** `Settings.tsx:1181-1194` renders two strings. No back routes touch `WilayaDeliveryCost`. Without hand-seeded rows, `calculateShipping` returns NOT_FOUND and `createOrder` logs "defaulting to 0" (`registry.ts:488`).
- **Billing is a stub.** `billing.routes.ts:9` registers the Chargily webhook as `GET` (Chargily POSTs); `billing.controller.ts:6-9` only logs; `chargily.client.ts::verifyWebhookSignature` is never called; no `Subscription` model; `config/plans.ts` prices only a checkout; no plan limit is enforced anywhere; no 14-day trial. `front/src/pages/dashboard/Billing.tsx` is empty; the sidebar shows a hardcoded "Growth Plan / Expires on Jul 11, 2026" (`Sidebar.tsx:144-151`).
- **Forgot-password page missing.** `Login.tsx:85-91` links to `/forgot-password`; no route exists. Back has `POST /auth/forgot-password`.
- **Onboarding has no server-side state.** `Activation.tsx:45` marks steps done by index; `AgentConfig.tsx:27-29` swallows errors and moves on. `StoreConnection.tsx:102-103` WooCommerce card just navigates; the connector is commented out (`connections/StoreConnectionFactory.ts:32-36`).
- **Image-to-product search is half built.** `modules/ai/media/imageCaption.service.ts` produces a caption but nothing feeds it into `searchProducts`.

#### B. Backend correctness

- **Copy-paste bug in `orders.controller.ts:71-85` (`getOrderIds`).** After `res.json({ ids })` it calls `ingestOrder(req.body)` on a GET and answers twice. Every `/orders/ids` call runs an unscoped `product.findFirst` and then throws "headers already sent".
- **Unhandled promise rejections crash the API.** Express 4 does not catch rejected handlers. No try/catch in `listOrders`, `patchBulkStatus` (`status as any`), `createCheckout`, all `agent-config` handlers, delivery `getStatus/getProviders/getConfig/disconnectProvider`, `listProducts`, `storeConnections/index.ts:10`. A bad base64 cursor in `orders.service.ts:23-26` or an invalid status string kills the process (Node 22 exits on unhandled rejection). `prevCursor` derefs `orders[0]` on an empty page (`orders.service.ts:111-113`, same in products/customers/escalations).
- **Inbound media is dropped by the body limit.** `app.ts:14` `express.json()` keeps the default 100 KB limit; OpenWA inlines base64 media up to 50 MB. Any voice note or image above roughly 75 KB gets a 413 and the message is lost. Media is also written with `fs.writeFileSync` on the request path (`whatsapp.controller.ts:211`) and transcription/caption run inline before the 200 (`:246-294`), so OpenWA's 10 s webhook timeout can fire and retry.
- **Inbound duplicates are only partly handled.** Back now saves `data.id` in `Message.whatsappMessageId` (unique) and ignores a webhook whose id is already saved (`205d135`). Still open: it ignores `X-OpenWA-Idempotency-Key`; the check is read, then insert, so two deliveries at the same moment can race; worker concurrency 5 (`relay.worker.ts:11`) has no per-conversation ordering.
- **After 5 failed BullMQ attempts** on a customer message, `relay.worker.ts:18` only logs; nobody is escalated and the customer gets nothing. The call has a 90 s deadline, so a hung agent can use up the tries.
- **Shopify gaps.** `products/delete` is registered on the same URL as create/update (`ShopifyConnection.ts:182`) and `handleProductWebhook` never checks `x-shopify-topic`, so deleted products are upserted. `upsertOrders` writes `commune: null` into a non-null column (`:410`) and creates customers with `phone: ""` (`:398-400`), which collides on `@@unique([merchantId, phone])` on the second such order. `saveStoreConnection` matches by `merchantId` only (`shopify.service.ts:156`), so reconnecting a different shop keeps the old domain. `refreshAccessToken` posts JSON where the exchange uses form encoding (`ShopifyConnection.ts:79-87`).
- **Prisma schema drift.** `Customer.waJid` and its index (`schema.prisma:129,140`) exist in no migration. It only works because `back/Dockerfile:25` runs `prisma db push` on every boot.
- **Dead columns and code after the legacy-agent removal (commit `cf535fe`).** Never written: `Message.intent/confidence/parsedIntents/toolResults`, `Conversation.owner`, `Conversation.followUpStep`, `Merchant.verificationTokenHash/ExpiresAt`, model `SuggestedIntent`. Never read: `AgentConfig.followUpDelays/maxFollowUps/deliveryProvider`. Dead in `modules/ai`: `memory.types.ts`, `suggestionHelpers.memoryExclusionIds`, the `excludedProductIds` injection (`toolContext.ts:67-80`), `isWriteTool` (`intents.schemas.ts:51`), the empty `LEGACY_ONLY_TOOL_NAMES` guard (`tool.server.ts:158-171`), `matchProductsWithLLM().isReference` (`searchHelpers.ts:15-45`), `openwaService.checkPhone`, `shopify.service.generateNonce`, every provider's `getFee`. Not dead: `clients/gemini.client.ts` is still used by `searchProducts`/`suggestProducts` (`searchHelpers.ts:87`), so back still calls an LLM; its default model `gemini-3.5-flash` (`gemini.client.ts:14`) disagrees with compose (`gemini-2.5-flash`).
- **Boot-time hard failures on optional features.** `email.worker.ts:6-12` and `gemini.client.ts:10-12` throw at import; `index.ts:4` imports the worker, so the API cannot start without SendGrid and Gemini keys.
- **Delivery cost lookups use wilaya names** (`registry.ts:187-189,484-486`, `orders.service.ts:145`) while the unique key is `wilayaCode`. "Alger" vs "16" vs "Algiers" silently falls back to 0.
- **LID senders create fake phone rows.** A `@lid` sender is auto-upserted with `phone = lid digits` (`whatsapp.controller.ts:160-171`), while a normal unknown sender is dropped (`:179-182`).
- **Groups and self-messages are not filtered.** Back never checks `data.isGroup` or `data.fromMe`. With `RESOLVE_LID_TO_PHONE=true`, a known customer writing in a group is processed as a private message.
- **Message types.** Handled: text, image (Gemini caption), audio/voice/ptt (Gemini transcript), sticker as image. Placeholder: video, document → `"[video message]"` (`:231`). Dropped with empty body: location, contact, revoked. Ignored: quoted messages, reactions, read receipts (`message.ack` not subscribed, `:55`).
- **Swagger** (`config/swagger.yaml`) is titled "BrainForge API" and covers only auth routes.

#### C. WhatsApp channel operations

- **Webhook registration** happens once per session at creation (`whatsapp.controller.ts:463-469`, `:698-704`) and is never re-checked. If the `openwa_data` volume is wiped, webhooks vanish silently.
- **One shared OpenWA ADMIN key** for all merchants (`config/index.ts:20`). No per-merchant scoped key.
- **QR pairing** (`front/src/pages/onboarding/WhatsAppSetup.tsx`): `POST /whatsapp/session` blocks up to 30 s (`controller:440-457`); the front shows one QR and never refreshes it (`:30-33`), but Baileys rotates the QR about every 20 s. Polling (`:35-46`) never times out and has no `disconnected` branch. A pairing-code endpoint exists (`:666`) with no UI.
- **Sessions do not auto-start.** OpenWA `AUTO_START_SESSIONS` defaults to false and compose does not set it. After `docker compose restart openwa` every merchant stays disconnected until they click reconnect (`Settings.tsx:945`).
- **Outbound has no retry and no delivery status.** OpenWA failure is logged and swallowed (`reply.service.ts:116-118`) after the OUT row was already saved (`:83-94`): DB says sent, customer got nothing. `SendResult.messageId` is discarded. Typing delays stack (back `whatsapp.service.ts:144-186` plus OpenWA `SIMULATE_TYPING`).
- **Lost messages when back is down.** `QUEUE_ENABLED=false` in compose, so OpenWA delivers directly with 3 retries over about 30 s, then drops.
- **Media files** go to `/app/uploads/media/<conversationId>-<Date.now()>.<ext>` with no cleanup, no size cap in back, no MIME whitelist (unknown → `.bin`).

#### D. Frontend quality

- **Arabic is offered but has no RTL.** `Topbar.tsx:25-29` offers `ar`; `index.html:2` is fixed `lang="fr"`; no `dir` switch anywhere; layout uses physical utilities (`Sidebar.tsx:158` `left-0`, `AppLayout.tsx:12` `lg:ml-[250px]`).
- **i18n bypass.** All three locales share the same keys (checked by script), but many strings are hardcoded French: `Orders.tsx:55-62`, `Catalog.tsx:32-36`, `Escalations.tsx:29-40`, `Notifications.tsx:25-36`, search placeholders (`Orders.tsx:294`, `Customers.tsx:189`, `Catalog.tsx:215`), `api.ts:87,98`. About 40 EN values are copies of FR.
- **Small bugs.** Duplicate SHIPPED/DELIVERED filter options and duplicate React keys (`Orders.tsx:301-309`); `Customers.tsx:105` navigates with `?search=` that Orders never reads; polling intervals in `Settings.tsx:957,1017` never cleared on unmount; `ProviderShipModal.tsx:45-53` fires one request per order; no React ErrorBoundary; `index.html:9` light-mode classes fight dark mode; `Topbar.tsx:301` placeholder email; page-level `interface Order/Customer/Product` redeclared instead of imported from `shared`.
- **Vite proxy target.** The committed target is `http://back:3000`, which is right for the Docker `front` container. A local edit to `http://localhost:3000` works on a laptop but breaks that container. Read the target from an env variable instead (`VITE_API_PROXY_TARGET`).

#### E. `shared/` is mostly dead and drifted

- Only four symbols are imported anywhere (`DELIVERY_PROVIDERS`, `getProviderMeta`, `DeliveryProviderKey`, `getWilayaCode`). The zod schemas in `shared/src/schemas/index.ts` have zero consumers; front does not depend on zod.
- Drift vs Prisma: `types/index.ts:3` `OrderStatus` lowercase with `failed` vs Prisma `PENDING..CANCELLED`; `:4` `ConversationStatus` six values vs Prisma two plus a separate `ConversationState`; `:115` roles `agent|customer|system` vs `CUSTOMER|AI|MERCHANT`; `:60` stockStatus lacks `low_stock` used in `Catalog.tsx:33`; `schemas/index.ts:31` caps wilayaCode at 48 while `utils/index.ts` lists 58; `signupSchema` expects `name`, front sends `shopName`.

#### F. Contracts and proto

- `contracts/src/tools.ts` and `generated/tools.json` are in sync, and `contract.test.ts` guards the TS side. The agent writes tool names by hand in `turn/infra/back.py`, and nothing checks them. `back/scripts/export-contract.ts` is run by hand.
- `ProcessMessageRequest` (`agent.proto`) carries ids, a trigger and the merchant's settings (failed turn limit, shop name, tone, default language). No text, media, history, trace id or deadline hint. The real contract is "shared DB + ids", which the proto hides. `DECISION_UNAVAILABLE = 3` is undocumented in `docs/grpc-contract.md`. `entities_json`/`data_json` are stringly typed. The contracts version was `0.1.0` until the `idempotency_key` field; it is `0.3.0` now.

#### G. Infra, repo hygiene, docs

- **No lint, no format.** CI (`.github/workflows/ci.yml`) runs the tests and builds, but no linter (#50). No husky. `lint` scripts are `echo 'lint ok'` (`front/package.json:11`, back, shared, contracts). Back has 7 `node:test` files (`agentBridgeCore`, contract parity, `conversationState`, queue constants, `suggestionHelpers`, tool schemas, `reply.service`) that nothing runs automatically. Front has zero tests. Nothing covers auth/JWT/CSRF/OTP, webhook HMAC, `tool.server.ts`, any registry handler, delivery providers, Shopify, billing.
- **Tracked junk.** `git ls-files` shows `error-handling-implementation-plan.pdf`, `docs/MIME-Type-Handling-Architecture_tmp.html`, and `uploads/media/cmr7lee2o0001obdpk02uhh7b-1783243977555.jpg` (a real customer photo, committed in `1ca3670`).
- **Package manager mismatch.** `pnpm-workspace.yaml:6` `allowBuilds` needs pnpm 10; `package.json:12` says `pnpm >=9`; no `packageManager` field; Dockerfiles use `corepack prepare pnpm@latest`. `landing/` uses npm with its own lockfile.
- **Dev images shipped as prod.** `front/Dockerfile:20` runs the Vite dev server; `back/Dockerfile:25` runs `prisma db push` then `tsx watch`; both as root.
- **Compose.** No `networks:` segmentation, no resource limits, no healthcheck on `back` or `front`, `agent` waits on `service_started` only. Prisma Studio port 5555 published though nothing runs Studio.
- **Docs drift.** `.env.example` still sets `MESSAGE_HANDLER` (no code reads it) and the LangSmith variables (LangSmith was removed in #138), defines `GEMINI_MODEL` twice, and has an "OpenAI/OpenWA" typo. `docs/grpc-ts-loading.md` references a missing `contracts/src/grpc/types.ts`.
- **Observability.** None beyond pino in two gRPC files and `console.log` everywhere else. No Sentry, no metrics, no alerting.
- **Landing.** `landing/src/lib/constants.ts:1` `APP_URL` defaults to the API URL, so every CTA (`Navbar.tsx:47,53`, `Hero.tsx:18`, `Pricing.tsx:110`, `CTA.tsx:23`) goes to the backend unless `NEXT_PUBLIC_APP_URL` is set. `Hero.tsx:24` links to a missing `#demo`. Footer legal/social links are `href="#"`. **Pricing mismatch:** landing shows Starter 4 900 / Growth 9 900 / Pro 19 900 DA; `back/src/config/plans.ts:2-4` has Base 10 000 / Max 30 000 / Entreprise 100 000 DZD. Landing promises "2/5 connexions boutique" and "Accès API", both out of PRD scope. `AnimatedHeroText.tsx:5` says "68 wilayas" (shared lists 58). `Testimonial.tsx` shows a named customer quote with numbers (51% to 74%); remove it unless it is a real, approved quote; `FAQ.tsx:24` claims encryption at rest.

### 2.2 Vulnerabilities

| # | Severity | Where | Problem |
|---|---|---|---|
| 1 | Critical | `back/src/modules/orders/orders.routes.ts:13`, `back/src/modules/fakeMessages/fakeMessage.routes.ts:8` | `POST /orders/simulate-order` and `POST /messages/fake-messages` have no `authenticate` and no `NODE_ENV` gate. Both take `merchantId` and `customerPhone` from the body, upsert customers, create orders/messages and enqueue jobs. Anyone can make any merchant's WhatsApp number message any phone (spam → ban), burn LLM quota, and pollute data. |
| 2 | Critical | `back/src/lib/crypto.ts:5`, `back/src/modules/delivery/delivery.service.ts:19-23` | `ENCRYPTION_KEY = "temp_test_key_123"` with static salt `"salt"`, AES-256-CBC without MAC. Shopify tokens are plaintext to anyone with the repo. Delivery `apiId/apiToken` are stored in plaintext. PRD §5 requires encryption at rest. |
| 3 | Critical | `back/src/modules/whatsapp/whatsapp.controller.ts:57-67,93-98`, `back/src/config/index.ts:16,21` | Webhook HMAC is skipped when `config.isDev`, and `NODE_ENV` defaults to `development`. Even in production it would reject everything: back reads `x-hub-signature-256`, OpenWA sends `X-OpenWA-Signature: sha256=<hex>` (`OpenWA/src/modules/webhook/webhook.service.ts:282,447`); back hashes `JSON.stringify(req.body)` instead of `req.rawBody` (`app.ts:15-17`); `timingSafeEqual` throws on length mismatch → 500. Default secret is `whsec_dev`. Port 3000 is published, CSRF exempts the route (`csrf.ts:11`), no rate limit. A forged `message.received` drives the agent to confirm/cancel orders; a forged `session.status` marks a merchant disconnected. |
| 4 | Critical | `docker-compose.yml:103-106`, `OpenWA/src/modules/auth/auth.service.ts:26-28` | OpenWA is published on `0.0.0.0:2785` with `ALLOW_DEV_API_KEY=true`, which seeds the public `dev-admin-key` as ADMIN. No `NODE_ENV` in the container, so OpenWA's own production refusal never runs; Swagger at `/api/docs` is on. With that key: send messages as any merchant, read all chats, export the DB and session creds (`infra.controller.ts` export endpoints), add a webhook to any public URL and mirror every message. |
| 5 | High | `back/src/modules/delivery/delivery.service.ts:76-91` | IDOR: `createParcel` runs `prisma.order.update({ where: { id: input.orderId } })` with no `merchantId`. A merchant can overwrite another tenant's tracking number and provider. (`shipOrder` at `:32-41` scopes correctly.) |
| 6 | High | `back/src/modules/delivery/delivery.routes.ts:15`, `providers/YalidineProvider.ts:123`, `NoestProvider.ts:184`, `ProcolisProvider.ts:139`, `MaystroProvider.ts:150-162` | `POST /delivery/webhook/:provider` has no auth; `verifyWebhookSignature` returns `true` for three providers and only checks shape for Maystro. A crafted body with a guessable `platformOrderId` marks any merchant's order DELIVERED/CANCELLED and messages the customer (`delivery.service.ts:104-157`, matched across all merchants). |
| 7 | High | `back/src/config/index.ts:20,21,25`, `back/src/grpc/tool.server.ts:69-72` | Silent fallbacks to `dev-admin-key`, `whsec_dev`, `dev-internal-key`. `INTERNAL_API_KEY` compared with `!==` (not timing-safe). If unset, both services agree on the public default. |
| 8 | High | `docker-compose.yml:7-8,19-20,36-37` | Postgres 5432, Redis 6379 (no password) and Prisma Studio 5555 published to the host. On a VPS that is an open Redis and a DB GUI on the internet. |
| 9 | High | `back/src/app.ts:34`, `docker-compose.yml:44`, `whatsapp.controller.ts:209`, git history | `/uploads` is served by `express.static` with no auth; filenames are `<conversationId>-<timestamp>.<ext>`. One real customer photo is tracked in git (`uploads/media/*.jpg`, commit `1ca3670`). Needs `git rm --cached` and a history scrub. |
| 10 | High | `docker-compose.yml:41-43,90-93` | Whole repo bind-mounted (`.:/app`) into `back` and `front`, including `.env`, `back/.env`, `ecom_agent/.env`, `.git`. `env_file: .env` injects every secret (JWT, Shopify, Chargily, all API keys) into the front container that needs only `VITE_*`. |
| 11 | High | `front/Dockerfile:20`, `back/Dockerfile:25` | Vite dev server and `tsx watch` + `prisma db push` on boot, as root, with unpinned `pnpm@latest`. Not deployable. |
| 12 | High | `whatsapp.controller.ts`, `queues/message.queue.ts`, `messageQueueOptions.ts:1` | Partly fixed in `205d135`: a webhook whose `data.id` is already saved is ignored. A forged webhook with a new id is still processed (see #3). BullMQ retries 5× and can resend a reply that was already delivered. |
| 13 | Medium | `auth.service.ts:60,224`, `billing.controller.ts:7`, `whatsapp.controller.ts:106,120,255`, `agentBridgeCore.ts:60`, `ShopifyConnection.ts:144`, `reply.service.ts:109` | Secrets and PII in logs: OTP codes, full Chargily body, phone + message text, agent replies, the whole Shopify catalog. Pino redaction (`lib/logger.ts:11`) only covers the two gRPC files. `app.ts:37-40` returns raw `err.message` to clients. |
| 14 | Medium | `auth.service.ts:273-276`, `JWT_EXPIRES_IN=7d` | Password reset deletes refresh tokens but never sets a revoke-before, so a 7-day access token stays valid. `logoutAllDevices`/`resetPassword` use blocking `redis.keys()`. |
| 15 | Medium | `lib/otp.ts:4`, `auth.service.ts:105-111,250-255` | OTP from `Math.random()`. bcrypt compare runs before `checkOTPAttempts`, so a correct guess on attempt 6+ still succeeds. `trust proxy` is never set, so the per-IP limiter sees one IP behind a proxy. |
| 16 | Medium | `auth.service.ts:160,163,169`, `auth.controller.ts:206` | User enumeration via distinct login errors, `forgot-password` 404, signup 409. |
| 17 | Medium | `back/src/app.ts:13-27` | No `helmet`, `cors()` wildcard (front sends `credentials: 'include'`; works only through the Vite proxy), no `trust proxy`, no request timeout, Swagger UI and `/api-docs.json` public, `x-powered-by` on. CSRF double-submit and `sameSite: strict` cookies are good; `secure` is tied to `NODE_ENV` which defaults to development. |
| 18 | Medium | `config/passport.ts:22-36`, `auth.service.ts:298,201` | Google auto-links to any merchant with the same email, including unverified ones; `googleAuth` issues tokens without `isVerified`, but `refreshToken` rejects unverified merchants, so those sessions break later. |
| 19 | Medium | `front/src/lib/auth.tsx:102-112,130-140` | On `Failed to fetch` or any 5xx, login/signup fall back to `devLogin()` and route to `/dashboard` with `id: "dev-1"`, not gated on `VITE_DEV_AUTH`. An outage becomes a fake session and hides errors. |
| 20 | Medium | `front/vite.config.ts:7`, `front/package.json:7` | Dev server binds `0.0.0.0` with no `allowedHosts`; any LAN peer reaches the dashboard and, through the proxy, the API. |
| 21 | Medium | `docker-compose.yml` | No resource limits, no network segmentation, no healthchecks on back/front. One noisy container starves the rest. |
| 22 | Medium | `OpenWA/src/engine/adapters/baileys.adapter.ts:142,183`, volume `openwa_data` | Baileys credentials are plaintext JSON on the volume; `openwa.sqlite` stores every message a second time. No encryption, no backup. Volume access = WhatsApp account takeover. |
| 23 | Medium | `whatsapp.controller.ts:78` | `resolveSenderPhone` trusts `data.senderPhone` from the payload. With #3 the attacker picks which customer to impersonate. Cross-merchant is safe (scoped by `waSession.merchantId`). |
| 24 | Low | `grpc/tool.server.ts:222-233` | Human-takeover gate suppresses read tools but lets write tools (`cancelOrder`, `modifyOrder`, `createOrder`) run. The bridge already skips the agent when taken over, so this only matters in a race, but the policy is inverted. |
| 25 | Low | `providers/YalidineProvider.ts:90`, `schema.prisma` | `trackingNumber` from params is interpolated into provider URLs. `ShopifyConnection.shopDomain` lacks `@unique`, so two merchants could claim one shop. |
| 26 | Business | `docker-compose.yml:107` `ENGINE_TYPE=baileys` | Baileys is an unofficial WhatsApp Web client. It breaks WhatsApp's terms; a merchant's number can be banned with no warning, which kills all their customer chats at once. PRD §4.3 specifies the official Cloud API. |
| — | OK | `front/` | Positive notes: no `dangerouslySetInnerHTML`/`eval`; React escapes customer text; access/refresh tokens are httpOnly cookies with `sameSite: strict`; single-flight refresh on 401 (`api.ts:70-93`); no `.env` was ever committed; Shopify OAuth nonce/HMAC and webhook HMAC are correct. |

### 2.3 Priority list

**Quick fixes (under one hour each)**

1. Add `authenticate` and an `if (!config.isDev) return 404` gate to `/orders/simulate-order` and `/messages/fake-messages`.
2. Fix the OpenWA signature in `whatsapp.controller.ts`: read `x-openwa-signature`, strip `sha256=`, hash `req.rawBody`, guard `timingSafeEqual` against length mismatch, remove the `isDev` bypass (or gate it on an explicit `ALLOW_UNSIGNED_WEBHOOKS`).
3. `docker-compose.yml`: drop `ALLOW_DEV_API_KEY`, set `API_MASTER_KEY=${OPENWA_API_KEY}`, `NODE_ENV=production`, `ENABLE_SWAGGER=false`, `AUTO_START_SESSIONS=true` on `openwa`; remove or bind to `127.0.0.1:` the `2785`, `5432`, `6379`, `5555` mappings; add `--requirepass` to Redis.
4. Make `INTERNAL_API_KEY`, `OPENWA_API_KEY`, `OPENWA_WEBHOOK_SECRET` required in `config/index.ts` and use `crypto.timingSafeEqual` in `tool.server.ts`.
5. Move `ENCRYPTION_KEY` to env, switch to AES-GCM with a random IV, and encrypt delivery credentials with it.
6. Scope `createParcel`'s `order.update` by `merchantId` and validate its body with zod.
7. Remove the `getOrderIds` tail (`orders.controller.ts:77-84`).
8. `express.json({ limit: '25mb' })` on the webhook route; add `helmet`, `app.disable('x-powered-by')`, `cors({ origin: config.frontendUrl, credentials: true })`, `app.set('trust proxy', 1)`.
9. Dedupe inbound: the id is saved and a known id is ignored (`205d135`). Still to do: on Prisma `P2002` return 200 and skip. Early-return on `data.isGroup` / `data.fromMe`.
10. Put `/uploads` behind `authenticate` (or a merchant-scoped route). `git rm --cached` the tracked `_tmp.html`, PDF and `uploads/media/*.jpg`.
11. Delete the OTP `console.log`s; use `crypto.randomInt`; set a revoke-before in `resetPassword`.
12. Delete the `devLogin` fallback in `front/src/lib/auth.tsx`; keep only the explicit `VITE_DEV_AUTH` path and document it.
13. `vite.config.ts`: read the proxy target from `VITE_API_PROXY_TARGET`, set it to `http://back:3000` in compose; add `allowedHosts`.
14. Fix `WhatsAppSetup.tsx`: stop polling after about 40 tries, refresh the QR every 20 s, show `disconnected`.
15. Landing: point `APP_URL` at the dashboard, align `Pricing.tsx` with `plans.ts`, fix "68 wilayas", remove `#demo` or add the section.
16. `.env.example`: drop `MESSAGE_HANDLER` and the LangSmith variables; dedupe `GEMINI_MODEL`.
17. Add `packageManager: "pnpm@10.x"` to root `package.json`; pin pnpm in both Dockerfiles. Add a `wrapAsync` helper (or Express 5) so rejected handlers reach the error middleware.
18. Generate the missing `waJid` migration; add `@unique` to `ShopifyConnection.shopDomain`.

**Bigger work**

1. Idempotent inbound pipeline: `whatsappMessageId` as BullMQ `jobId`, per-conversation serialization, outbox pattern for sends with retry and pacing.
2. Real delivery-webhook verification per provider and per-merchant webhook URLs.
3. Auth-gated, tenant-scoped media serving with retention; media enrichment in a worker.
4. Per-merchant OpenWA keys and a startup check that the webhook is still registered.
5. Production images, `prisma migrate deploy`, network segmentation, resource limits, healthchecks.
6. Either make `shared/` the real contract (align enums with Prisma, use its zod schemas in `validate()`) or cut it down to `delivery/providers.ts` and `utils`.
7. Proto v2 with real payloads (`text`, `media`, `language`, `merchant_config`, `trace_id`), documented deadlines, and a single generated tool catalog for Python.
8. Repo-wide lint/format/test setup (eslint + prettier + vitest for front, supertest + test DB for back) and a real CI pipeline.
9. Structured logging with redaction everywhere; Sentry and a React error boundary in front; `/metrics` on back with alerting on the agent healthcheck.
