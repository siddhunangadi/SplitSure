"""Settle-up payments with Razorpay.

Flow:
  1. Browser -> POST /settlements/order   (who to pay, how much)
     We check the user really owes that much, create a Razorpay order with our
     secret key, and save a "pending" settlement.
  2. Browser opens Razorpay Checkout with that order id; the user pays.
  3. Browser -> POST /settlements/verify  (ids + signature from Razorpay)
     We check the signature with our secret key. Only if it matches is the
     settlement marked "paid". The browser can't fake this: it doesn't know
     the secret.

This backend connects to Postgres as the database owner (DATABASE_URL), which
skips Row Level Security, so every route checks permissions itself.

Only Python's standard library is used here (urllib, hmac), so no new packages.
"""

import base64
import hashlib
import hmac
import json
import os
import urllib.error
import urllib.request
import uuid
from contextlib import contextmanager
from decimal import Decimal, ROUND_HALF_UP

import psycopg2
from fastapi import APIRouter, Header, HTTPException, Request
from pydantic import BaseModel, Field

router = APIRouter(prefix="/settlements", tags=["settlements"])

DATABASE_URL = os.getenv("DATABASE_URL")
SUPABASE_URL = os.getenv("SUPABASE_URL", "").rstrip("/")
SUPABASE_PUBLISHABLE_KEY = os.getenv("SUPABASE_PUBLISHABLE_KEY", "")
RAZORPAY_KEY_ID = os.getenv("RAZORPAY_KEY_ID", "")
RAZORPAY_KEY_SECRET = os.getenv("RAZORPAY_KEY_SECRET", "")
RAZORPAY_WEBHOOK_SECRET = os.getenv("RAZORPAY_WEBHOOK_SECRET", "")

PAISE = Decimal("0.01")


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

@contextmanager
def db():
    """One database connection per request; commits on success, rolls back on error."""
    conn = psycopg2.connect(DATABASE_URL)
    try:
        with conn:
            with conn.cursor() as cur:
                yield cur
    finally:
        conn.close()


def current_user_id(authorization: str | None) -> str:
    """Ask Supabase who owns this login token. Returns the user's id."""
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(401, "Missing login token")
    if not SUPABASE_URL or not SUPABASE_PUBLISHABLE_KEY:
        raise HTTPException(500, "Server is missing SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY")

    req = urllib.request.Request(
        f"{SUPABASE_URL}/auth/v1/user",
        headers={"apikey": SUPABASE_PUBLISHABLE_KEY, "Authorization": authorization},
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            return json.load(resp)["id"]
    except urllib.error.HTTPError:
        raise HTTPException(401, "Login expired. Please sign in again.")


def group_balances(cur, group_id: str) -> dict[str, Decimal]:
    """Net balance of every member: positive = others owe them."""
    cur.execute(
        """
        with paid as (
          select paid_by as uid, sum(amount) as amt from public.expenses
          where group_id = %(g)s group by paid_by
        ), share as (
          select s.user_id as uid, sum(s.amount) as amt
          from public.expense_splits s join public.expenses e on e.id = s.expense_id
          where e.group_id = %(g)s group by s.user_id
        ), sent as (
          select from_user as uid, sum(amount) as amt from public.settlements
          where group_id = %(g)s and status = 'paid' group by from_user
        ), received as (
          select to_user as uid, sum(amount) as amt from public.settlements
          where group_id = %(g)s and status = 'paid' group by to_user
        )
        select gm.user_id::text,
               coalesce(paid.amt, 0) - coalesce(share.amt, 0)
             + coalesce(sent.amt, 0) - coalesce(received.amt, 0)
        from public.group_members gm
        left join paid     on paid.uid     = gm.user_id
        left join share    on share.uid    = gm.user_id
        left join sent     on sent.uid     = gm.user_id
        left join received on received.uid = gm.user_id
        where gm.group_id = %(g)s
        """,
        {"g": group_id},
    )
    return {uid: Decimal(net) for uid, net in cur.fetchall()}


def razorpay_request(method: str, path: str, body: dict | None = None) -> dict:
    """Call the Razorpay API with our secret key (HTTP Basic auth)."""
    if not RAZORPAY_KEY_ID or not RAZORPAY_KEY_SECRET:
        raise HTTPException(500, "Server is missing RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET")
    token = base64.b64encode(f"{RAZORPAY_KEY_ID}:{RAZORPAY_KEY_SECRET}".encode()).decode()
    req = urllib.request.Request(
        f"https://api.razorpay.com/v1{path}",
        method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Authorization": f"Basic {token}", "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            return json.load(resp)
    except urllib.error.HTTPError as e:
        detail = e.read().decode(errors="replace")
        raise HTTPException(502, f"Razorpay error: {detail}")


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

class OrderRequest(BaseModel):
    group_id: uuid.UUID
    to_user: uuid.UUID
    amount: Decimal = Field(gt=0, max_digits=12, decimal_places=2)


@router.post("/order")
def create_order(body: OrderRequest, authorization: str | None = Header(default=None)):
    me = current_user_id(authorization)
    group_id, to_user = str(body.group_id), str(body.to_user)
    amount = body.amount.quantize(PAISE, rounding=ROUND_HALF_UP)

    if amount < Decimal("1.00"):
        raise HTTPException(400, "Razorpay's minimum payment is ₹1")
    if to_user == me:
        raise HTTPException(400, "You can't pay yourself")

    with db() as cur:
        balances = group_balances(cur, group_id)
        if me not in balances:
            raise HTTPException(403, "You are not a member of this group")
        if to_user not in balances:
            raise HTTPException(400, "That person is not in this group")

        i_owe = -balances[me]           # how much I owe in total
        they_are_owed = balances[to_user]
        limit = min(i_owe, they_are_owed)
        if limit <= 0 or amount > limit + PAISE:
            raise HTTPException(400, f"You can pay this person at most ₹{max(limit, 0):.2f}")

        settlement_id = str(uuid.uuid4())
        order = razorpay_request("POST", "/orders", {
            "amount": int(amount * 100),        # Razorpay works in paise
            "currency": "INR",
            "receipt": settlement_id[:40],
            "notes": {"settlement_id": settlement_id, "group_id": group_id},
        })

        cur.execute(
            """
            insert into public.settlements (id, group_id, from_user, to_user, amount, status, razorpay_order_id)
            values (%s, %s, %s, %s, %s, 'pending', %s)
            """,
            (settlement_id, group_id, me, to_user, amount, order["id"]),
        )

    return {
        "settlement_id": settlement_id,
        "order_id": order["id"],
        "amount": order["amount"],      # paise
        "currency": order["currency"],
        "key_id": RAZORPAY_KEY_ID,      # public key id, safe to send to the browser
    }


class VerifyRequest(BaseModel):
    razorpay_order_id: str
    razorpay_payment_id: str
    razorpay_signature: str


@router.post("/verify")
def verify_payment(body: VerifyRequest, authorization: str | None = Header(default=None)):
    me = current_user_id(authorization)

    # Razorpay signs "order_id|payment_id" with our secret. If we get the same
    # result, the payment really happened for this order.
    expected = hmac.new(
        RAZORPAY_KEY_SECRET.encode(),
        f"{body.razorpay_order_id}|{body.razorpay_payment_id}".encode(),
        hashlib.sha256,
    ).hexdigest()
    if not hmac.compare_digest(expected, body.razorpay_signature):
        raise HTTPException(400, "Payment signature does not match")

    with db() as cur:
        cur.execute(
            """
            update public.settlements
            set status = 'paid', razorpay_payment_id = %s, paid_at = now()
            where razorpay_order_id = %s and from_user = %s and status = 'pending'
            returning id
            """,
            (body.razorpay_payment_id, body.razorpay_order_id, me),
        )
        row = cur.fetchone()
        if row is None:
            # Already marked paid (e.g. the request was sent twice) is fine
            cur.execute(
                "select id from public.settlements where razorpay_order_id = %s and from_user = %s and status = 'paid'",
                (body.razorpay_order_id, me),
            )
            row = cur.fetchone()
            if row is None:
                raise HTTPException(404, "No matching settlement")

    return {"status": "paid", "settlement_id": str(row[0])}


# ---------------------------------------------------------------------------
# Webhook: Razorpay tells us directly when a payment succeeds
# ---------------------------------------------------------------------------
# A backup for /verify: if the payer closes the tab before the browser reports
# back, Razorpay still calls this, so the settlement is never left "pending".
# Razorpay signs the raw request body with the webhook secret (set in the
# Razorpay dashboard). No login token here, since Razorpay is the caller.

@router.post("/webhook")
async def razorpay_webhook(request: Request, x_razorpay_signature: str | None = Header(default=None)):
    if not RAZORPAY_WEBHOOK_SECRET:
        raise HTTPException(500, "Server is missing RAZORPAY_WEBHOOK_SECRET")

    raw = await request.body()
    expected = hmac.new(RAZORPAY_WEBHOOK_SECRET.encode(), raw, hashlib.sha256).hexdigest()
    if not x_razorpay_signature or not hmac.compare_digest(expected, x_razorpay_signature):
        raise HTTPException(400, "Invalid webhook signature")

    event = json.loads(raw)
    if event.get("event") not in ("payment.captured", "order.paid"):
        return {"status": "ignored"}

    payment = event["payload"]["payment"]["entity"]
    with db() as cur:
        cur.execute(
            """
            update public.settlements
            set status = 'paid', razorpay_payment_id = %s, paid_at = now()
            where razorpay_order_id = %s and status <> 'paid'
            returning id
            """,
            (payment["id"], payment["order_id"]),
        )
        row = cur.fetchone()

    # Always answer 200 for a valid event, even if it matched nothing
    # (already paid, or an order from somewhere else); otherwise Razorpay retries.
    return {"status": "paid" if row else "no change"}
