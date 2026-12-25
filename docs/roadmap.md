# Roadmap

A simple list of features.
`[x]` means it is built. `[ ]` means it is next.
Bug fixes and security work are not here. Those are in [PROJECT_REPORT.md](PROJECT_REPORT.md).
How the system works is in [architecture.md](architecture.md).

---

## AI (the agent)

### Done

- [x] **Answer customer messages.** The agent reads a WhatsApp message and writes a reply.
- [x] **Search products.** The customer asks for a product and gets matching products with prices.
- [x] **Offer close products.** When the shop does not have the product asked for, the agent shows up to 3 close ones in stock with prices (#238).
- [x] **Product details.** The agent gives price, stock, description and the product photo.
- [x] **Remember the chosen product.** The customer picks a product and the agent keeps it in mind.
- [x] **Collect missing order info.** The agent asks step by step for product option (size, color), quantity, wilaya, commune and street, using each option's exact price and stock (#186).
- [x] **Many products in one order.** Up to 10 lines in one chat order; a sold out line or a changed price is told before the order is made (#187).
- [x] **Change the lines of an order until it ships.** Add, remove, change option or quantity on a made or pending website order with confirmation when the total moves (#188).
- [x] **Create, change, confirm and cancel an order.** The agent does this with tools in the backend.
- [x] **Delivery price by wilaya.** The agent tells the customer the delivery cost.
- [x] **Order status.** The agent tells the customer the status and tracking number.
- [x] **Hand over to a human.** The agent escalates when it cannot help.
- [x] **Two AI providers.** If Gemini fails, the agent uses Groq.
- [x] **Remember the chat.** The agent remembers what was said while the agent is running.
- [x] **Agent evals.** Short test chats with a fake shop (`ecom_agent/turn_evals/`), scored by code checks and an LLM judge, plus a runner against the real `back` (#137).
- [x] **Confirm an order from the customer's reply.** The customer says "oui" and the agent confirms the current order. It never asks for an id. (Tested in French. Other languages are in the language item below.)
- [x] **Keep the agent's working notes after a restart.** The agent's own state (an order in progress, the fields already collected) is saved in Postgres (`agent.sessions`), one row per conversation.
- [x] **See the recent chat.** The agent understands "the one before" or "same address": LLM 1 reads the last 10 chat messages.
- [x] **Side questions keep the order open.** The customer asks the price, the delivery cost, the stock or the order status while an order is open. The agent answers with read-only tools and the order stays as it was. A second product after an order starts a new order, and "khlas, ma bghitch" closes the order request. (#131)
- [x] **Take the chat back from the merchant.** After a handback the agent reads the current order from `back`, sets its memory from it (made, changed, cancelled or none) and sends no message. (#135)

- [x] **Rebuild the agent as a code-owned workflow.** Code owns the order and every write; the LLM only reads the message and writes the reply. The old LangGraph agent is deleted. See ADR 0007 and issue #124 (#138).
- [x] **Detect an angry customer or a request for a human.** The agent hands over at once, with the reason.
- [x] **Quick check.** A fast decision model reads plain yes, no and "I want a human" before LLM 1, so simple messages skip an LLM call (15 of 59 in the evals). Why and later uses: [specs/quick-check.md](specs/quick-check.md) (#156).

### Next

- [ ] **Suggest products.** Suggest products by category, color, size, price or taste. The old graph had it; the new agent only searches by name.
- [ ] **Speak the customer's language.** Detect Derdja, French or Arabic and answer in the same one.
- [x] **Use the merchant's settings.** The shop name, the tone (formal or friendly), the default language, the on/off switch, blocked customers (#101) and the failed turn limit (#86).
- [x] **Follow-up messages.** If the customer does not answer, the agent writes a reminder in the customer's language. The scheduler that sends them (2h, 24h, 48h) is in the Software list.
- [x] **Tell the customer about the human.** When the agent hands over, it says "a person will reply soon".
- [ ] **Remember customers for a long time.** Keep name, address and language, even after a restart. Partly done: `back` gives the name, language, wilaya and commune at each message. The agent's own notes (for example the address) now survive a restart. It still does not use the saved wilaya and commune (see "Don't ask what we already know").
- [ ] **Don't ask what we already know.** Use the wilaya and commune that `back` has for the customer, and skip those questions when the customer orders.
- [ ] **Lookup tools for older data.** `getOrderHistory` for past orders ("same as last time") and `searchChatHistory` for messages older than the last 10. Add them when a test or a real chat shows the need.
- [ ] **Check the quality of replies.** An LLM-judge evaluator that checks the reply is in the customer's language and says clearly what happened (for example "cancelled").
- [ ] **Suggest related products after a confirmation.** Offer one or two products that fit the order.

### Later

- [ ] **Handle other message types.** Location, video and documents. Today the agent answers them with a fixed greeting or a placeholder text.
- [ ] **Understand product photos.** The customer sends a photo and the agent finds the product in the catalog.
- [ ] **Send tracking updates in the customer's language.**
- [ ] **Reply with a voice note.**

---

## Software (backend, dashboard, WhatsApp, delivery)

### Done

- [x] **Sign up and log in.** Email with a code, or Google. Log out on one or all devices.
- [x] **Onboarding pages.** Store, WhatsApp, agent settings, activation. QR auto-refreshes with a countdown, polling backs off and times out, steps resume from server state, the agent preview reflects language and tone, and the activation checklist uses real store, WhatsApp, catalog and config state.
- [x] **Connect Shopify.** Login with Shopify, then products and orders come in by webhook.
- [x] **Connect WhatsApp.** One number per merchant. The merchant scans a QR code.
- [x] **Receive WhatsApp messages.** Text, voice notes (turned into text) and images (described in text).
- [x] **Send a confirmation message.** When an order arrives, the customer gets a message.
- [x] **Orders page.** Filters, bulk status change, bulk hold of the agent.
- [x] **Customers page.** List and bulk block.
- [x] **Catalog page.** Products, with an on/off switch for the agent per product.
- [x] **Escalations page.** Conversations that need a human, with a resolve button.
- [x] **Live notifications.** New orders, escalations and connection changes show up at once.
- [x] **Pause the agent on a chat.** A simple on/off switch for takeover.
- [x] **Delivery companies.** Connect Yalidine, Procolis, Noest or Maystro. Ship an order and get a tracking number.
- [x] **Delivery updates.** The carrier sends a status and the customer gets a WhatsApp message.
- [x] **Agent settings.** Language, tone, follow-up delays and message templates are saved.
- [x] **Dashboard in three languages.** French, English and Arabic.
- [x] **Arabic right-to-left dashboard.** Arabic sets RTL, logical layout, per-merchant language preference survives re-login.
- [x] **Start a payment.** The backend creates a Chargily checkout for a plan and the Billing page exposes plans, trial/subscription status, usage and invoices; the webhook activates the plan and records an invoice.
- [x] **Save the delivery address on the order.** The customer gives a street address and it is stored with the order.

### Next

- [x] **Conversations page.** See all chats with the full message history.
- [x] **Take over from the dashboard.** The merchant writes a reply that goes to WhatsApp, then hands the chat back to the agent.
- [x] **Save messages the merchant sends from the phone.** Store them in `Message` with `sender: MERCHANT`, so the agent and the dashboard see them.
- [x] **Follow-up scheduler.** Send the reminders at the times the merchant chose. Stop when the customer answers.
- [x] **Mark the order "No answer" after the last Follow-up.** A mark on the order, with a filter on the Orders page and a count on the home page.
- [ ] **Ship when the order is confirmed.** Create the parcel at the carrier and send the tracking number to the customer.
- [x] **Delivery price table.** The merchant edits the price for each of the 58 wilayas. A default table comes with a new account.
- [ ] **Real numbers on the home page.** Confirmation rate, average time to confirm, pending follow-ups, failed orders, and the latest escalations.
- [x] **Subscriptions.** Plans, a 14-day free trial, order/conversation limits that pause the agent, plan changes, cancel/reactivate, the billing page and invoices (Chargily hosted checkout; no stored cards).
- [x] **Forgot and reset password pages.**
- [ ] **Try the agent before going live.** The merchant chats with the agent on their own catalog.
- [x] **Save onboarding progress.** The merchant continues where they stopped.

### Later

- [ ] **Connect WooCommerce.**
- [ ] **Official WhatsApp Cloud API.** An option next to the QR code, with approved message templates.
- [x] **Pairing code login.** Link WhatsApp with a code as an alternative to the QR code.
- [ ] **Read and delivery status.** Show if a message was delivered and read, and mark customer messages as read.
- [ ] **Product cards.** Send a product photo with its name and price, and reply to a specific customer message.
- [ ] **Message templates page.** The merchant edits the confirmation and follow-up texts.
- [ ] **Landing page.** Working buttons, and prices that match the real plans.

---

Big decisions: [adr/](adr/).
