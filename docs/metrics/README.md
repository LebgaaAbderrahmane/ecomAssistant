# Metrics

Definitions for the numbers shown on the Overview screen. The screen calls `GET /dashboard/summary` once and reads these fields; no number is computed in the browser from sample data.

Timezone: server local time. `now` is the time the summary is computed. All queries are scoped to the logged-in `merchantId`.

## Pulse (KPI cards)

| Field | Definition | Source | Window |
|---|---|---|---|
| `pulse.confirmedToday` | Number of orders with status `CONFIRMED` whose `updatedAt` is since local midnight (`00:00` today). | `Order` count | Today (local day) |
| `pulse.waitingOnCustomer` | Number of orders with status `PENDING`. | `Order` count | Current |
| `pulse.escalations` | Number of conversations with `escalatedAt` set and `status != RESOLVED`. | `Conversation` count | Current |
| `pulse.medianResponseSeconds` | Median seconds from a customer message (`sender=CUSTOMER`) to the next AI message (`sender=AI`) in the same conversation. Pairs are built per conversation over the latest 5,000 messages; `null` when no pair exists. | `Message` sample | Last 7 days |

## Charts

### Order activity (`charts.orderTrend`)

14 local-day buckets ending today (oldest first), including today. Each point is:

- `date`: `YYYY-MM-DD` in server local time.
- `created`: orders created on that day.
- `confirmed`: orders created on that day whose current status is `CONFIRMED`, `SHIPPED` or `DELIVERED`.
- `cancelled`: orders created on that day whose current status is `CANCELLED`.

The chart derives pending orders for a day as `created - confirmed - cancelled` (never below zero) so the stack always adds up. Source: `Order` rows created since the first bucket.

### Status breakdown (`charts.statusBreakdown`)

All-time current order counts for every status in a fixed order: `PENDING`, `CONFIRMED`, `SHIPPED`, `DELIVERED`, `CANCELLED`. Missing statuses are returned with `count: 0`. Source: `Order` grouped by `status`.

## Needs attention (`attention`)

Items are derived from open escalations, disconnected WhatsApp sessions, and `PENDING` orders that are either marked `noAnswerAt` or older than 24 hours. Ordered by severity (`danger`, `warning`, `info`) then oldest age. The screen shows 5 at a time and expands to all.
