# EcomAssistant

An AI agent on WhatsApp for Algerian online shops. It confirms cash-on-delivery orders, answers questions about products, and hands hard cases to a human.

## Language

**Merchant**:
The shop owner who uses EcomAssistant.
_Avoid_: seller, client, user

**Customer**:
The shop's buyer. The person who writes on WhatsApp.
_Avoid_: client, buyer, user

**Conversation**:
One chat between one merchant's shop and one customer.
_Avoid_: thread

**Takeover**:
A human owns the Conversation. The agent stays silent.

**Escalation**:
The agent hands the Conversation to a human. It turns Takeover on.
_Avoid_: handoff

**COD**:
Cash on delivery. The customer pays the driver when the parcel arrives.

**Wilaya**:
An Algerian province. There are 58.
_Avoid_: province, state

**Commune**:
A town inside a wilaya.
_Avoid_: city, town

**Delivery address**:
The wilaya, commune and street where an order is sent. The Session keeps the latest one the customer gave. A new wilaya or commune drops the saved street, so the agent asks for it again. One exception: after a failed order, a new commune in the same wilaya keeps the street, because the customer typed it seconds ago in the same order.

**Derdja**:
Algerian Arabic. Often written in Latin letters and mixed with French.
_Avoid_: Darija, Darja

**Tool**:
A backend action the agent can call, such as creating an order or looking up a delivery cost.
_Avoid_: function, intent

**Draft**:
The order the customer is building in the chat: its Cart and its Delivery address. A Conversation has at most one. A side question never closes it. It closes when the order is created, the customer cancels, or the agent escalates because it is stuck. A change after that is a change to the order, never a new Draft.
_Avoid_: pending call, flow

**Follow-up**:
A reminder the agent sends when the customer stops answering while a Draft is open or an order waits for COD confirmation. Any customer message stops the follow-ups.
_Avoid_: nudge, relance

**Order number**:
The number people see for an order: the Shopify order name (`1001`), or `C-1`, `C-2`... for an order made in the app. The platform order id is internal.
_Avoid_: order id

**Cart**:
The products in a Draft, each with its chosen option (if any) and a quantity. A line is one product and option: the same product in two options is two lines. At most 10 lines and 20 pieces per line. The customer can add, remove, replace a product or change a quantity.
_Avoid_: basket, items

**Product option**:
One buyable version of a product (size, color, etc.), from Shopify `Product.variants`, with its own price and stock. A product whose only variant is "Default Title" has no options.

**Order line**:
One product in an order, with its option, quantity and the unit price of that day (`OrderItem`). An order can hold many.

**Summary**:
The message that lists a full Draft and asks the customer to say yes or no. A yes creates the order.
_Avoid_: recap

**COD confirmation**:
The yes or no question about an order that came from the shop's website. The order already exists. A yes confirms it, a no cancels it.

**Ready**:
A Draft is ready when every piece it needs is known, so the agent can run the tool. For an order, that includes the Delivery address. Until then it is still being collected.

**Session**:
What the agent remembers about one Conversation: where the Conversation is now, the Draft, any pending edit to the made order, the open question, the products shown to the customer, the Delivery address and the customer's language.
_Avoid_: conversation notes, memory, flow

**Open question**:
The question the agent asked and waits an answer for, one at most. The customer's next yes or no answers it.

**Turn**:
One run of the agent for one customer message. It ends with a reply or an Escalation.
_Avoid_: request, job

**Quick check**:
A fast first look at a customer message that answers only closed questions (yes or no, wants a human). When it is sure and the message says nothing more, the Turn skips the reading step.
_Avoid_: classifier, router

**Failed Turn**:
A Turn where a model or a tool failed, or the time ran out. The message stays unread: back sends it again a little later, and the next Turn reads it first. When the order already changed in that Turn, the customer is asked to write again. 3 in a row (or the merchant's own number) make an Escalation. A Turn that works resets the count.
