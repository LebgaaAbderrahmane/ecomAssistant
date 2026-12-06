"""Level 2 evals: full chats against the real back in Docker, not the fake shop.

Needs the stack up with AGENT_ENGINE=turn and the fake shop seeded (see cases/real.yaml).
Run from ecom_agent/:  .venv/bin/python -m turn_evals.real_back [--only summary_yes]
"""

import argparse
import json
import os
import time
import urllib.request
from datetime import datetime
from pathlib import Path

import psycopg
import yaml

import config  # noqa: F401  loads ecom_agent/.env (DATABASE_URL on 127.0.0.1)

HERE = Path(__file__).parent
BACK_URL = os.environ.get("REAL_BACK_URL", "http://127.0.0.1:3000")
MERCHANT_ID = "eval-merchant"
WEBSITE_ORDER = {
    "productId": "eval-nike",
    "quantity": 1,
    "wilaya": "Oran",
    "commune": "Es Senia",
    "address": "cité 200 logements",
    "customerName": "Client Test",
}
REPLY_TIMEOUT = 180  # the agent can wait on a rate-limited free LLM tier
POLL = 1.0


def post(path: str, body: dict) -> dict:
    req = urllib.request.Request(
        BACK_URL + path, data=json.dumps(body).encode(), headers={"Content-Type": "application/json"}, method="POST"
    )
    with urllib.request.urlopen(req, timeout=30) as res:
        return json.loads(res.read())


def wait_for(check, what: str):
    deadline = time.monotonic() + REPLY_TIMEOUT
    while time.monotonic() < deadline:
        result = check()
        if result is not None:
            return result
        time.sleep(POLL)
    raise TimeoutError(f"no {what} after {REPLY_TIMEOUT}s")


def replies_after(db, conversation_id: str, after) -> list[str]:
    rows = db.execute(
        """SELECT text FROM "Message" WHERE "conversationId" = %s AND direction = 'OUT' AND sender = 'AI'
           AND "createdAt" > %s ORDER BY "createdAt", id""",
        (conversation_id, after),
    ).fetchall()
    return [r[0] for r in rows]


def escalated(db, conversation_id: str) -> bool:
    row = db.execute('SELECT "takenOverByHuman" FROM "Conversation" WHERE id = %s', (conversation_id,)).fetchone()
    return bool(row and row[0])


def session_stamp(db, conversation_id: str):
    row = db.execute("SELECT updated_at FROM agent.sessions WHERE conversation_id = %s", (conversation_id,)).fetchone()
    return row[0] if row else None


def send_message(db, phone: str, text: str) -> tuple[str, list[str]]:
    sent = post("/messages/fake-messages", {"merchantId": MERCHANT_ID, "customerPhone": phone, "text": text})
    conversation_id = sent["conversationId"]
    after = db.execute('SELECT "createdAt" FROM "Message" WHERE id = %s', (sent["messageId"],)).fetchone()[0]

    def check():
        got = replies_after(db, conversation_id, after)
        if got:
            return got
        return ["(escalated to a human, no reply)"] if escalated(db, conversation_id) else None

    return conversation_id, wait_for(check, f"reply to {text!r}")


def simulate_order(db, phone: str, conversation_id: str | None) -> tuple[str, list[str]]:
    before = session_stamp(db, conversation_id) if conversation_id else None
    made = post("/orders/simulate-order", {"merchantId": MERCHANT_ID, "customerPhone": phone, **WEBSITE_ORDER})
    conversation_id = made["conversationId"]
    after = db.execute('SELECT "createdAt" FROM "Order" WHERE id = %s', (made["orderId"],)).fetchone()[0]
    texts = wait_for(lambda: replies_after(db, conversation_id, after) or None, "COD confirmation message")
    # The order_created Turn must save the Session before the customer answers, or the agent misses the order.
    wait_for(lambda: True if session_stamp(db, conversation_id) not in (None, before) else None, "order_created Turn")
    return conversation_id, texts


def final_order(db, phone: str) -> str:
    statuses = [
        r[0]
        for r in db.execute(
            """SELECT o.status FROM "Order" o JOIN "Customer" c ON c.id = o."customerId"
               WHERE c."merchantId" = %s AND c.phone = %s ORDER BY o."createdAt" """,
            (MERCHANT_ID, phone),
        ).fetchall()
    ]
    if not statuses:
        return "none"
    names = {"PENDING": "created", "CONFIRMED": "confirmed", "CANCELLED": "cancelled"}
    got = [names.get(s, s.lower()) for s in statuses]
    return got[0] if len(got) == 1 else " + ".join(got)


def run_chat(db, case: dict, phone: str) -> dict:
    transcript: list[tuple[str, str]] = []
    conversation_id = None
    error = None
    unanswered = 0
    try:
        for step in case["steps"]:
            if step == "@order_created":
                conversation_id, texts = simulate_order(db, phone, conversation_id)
                transcript.append(("back", "(website order created)"))
            else:
                transcript.append(("customer", step))
                conversation_id, texts = send_message(db, phone, step)
            transcript += [("agent", t) for t in texts]
    except (TimeoutError, OSError) as e:
        error = str(e)
        unanswered = 1
    order = final_order(db, phone)
    passed = error is None and order == case["order"]
    return {
        "name": case["name"],
        "phone": phone,
        "expected": case["order"],
        "order": order,
        "error": error,
        "unanswered": unanswered,
        "passed": passed,
        "transcript": transcript,
    }


def write_report(results: list[dict], started: datetime) -> Path:
    passed = sum(r["passed"] for r in results)
    lines = [
        "# Evals: real back, real cases",
        "",
        f"{started:%Y-%m-%d %H:%M}, chats={len(results)}",
        "",
        f"**{passed}/{len(results)} passed**: the order at the end is the expected one and every message got a reply.",
        "",
        "| chat | expected order | got | replies | result |",
        "|---|---|---|---|---|",
    ]
    for r in results:
        replies = "missing" if r["unanswered"] else "all"
        lines.append(f"| {r['name']} | {r['expected']} | {r['order']} | {replies} | {'✅' if r['passed'] else '❌'} |")
    for r in results:
        lines += ["", f"## {r['name']} {'✅' if r['passed'] else '❌'}", ""]
        if r["error"]:
            lines.append(f"- error: {r['error']}")
        lines += ["", "```text"]
        lines += [f"{who + ':':<9} {text}" for who, text in r["transcript"]]
        lines.append("```")
    path = HERE / "results" / f"{started:%Y-%m-%d-%H%M}-real-back.md"
    path.write_text("\n".join(lines) + "\n")
    return path


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--only", help="run one chat by name")
    args = parser.parse_args()
    cases = yaml.safe_load((HERE / "cases" / "real.yaml").read_text())["cases"]
    if args.only:
        cases = [c for c in cases if c["name"] == args.only]
        if not cases:
            raise SystemExit(f"no chat named {args.only!r}")
    started = datetime.now()
    # A new fake customer phone per chat, so no chat sees another one's Conversation.
    run_id = int(time.time()) % 100000
    results = []
    with psycopg.connect(os.environ["DATABASE_URL"], autocommit=True) as db:
        for i, case in enumerate(cases):
            result = run_chat(db, case, f"213599{run_id:05d}{i:02d}")
            print(f"{'PASS' if result['passed'] else 'FAIL'} {case['name']}: expected {case['order']}, got {result['order']}")
            results.append(result)
    print(f"results: {write_report(results, started)}")


if __name__ == "__main__":
    main()
