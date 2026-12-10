"""Read a receipt photo with Google Gemini.

Browser -> POST /receipts/scan  { image_base64, mime_type }
We send the image to Gemini with our secret API key and ask for structured
JSON (shop, date, total, items). We then check the items add up to the total,
so the page can warn when the AI may have misread something.

Login is required so strangers can't use up our Gemini quota.
"""

import json
import os
import urllib.error
import urllib.request
from decimal import Decimal

from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel, Field

from settlements import current_user_id

router = APIRouter(prefix="/receipts", tags=["receipts"])

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")

MAX_IMAGE_BASE64 = 8_000_000  # ~6 MB image; the page shrinks photos well below this

PROMPT = """You are reading a photo of a shop or restaurant bill for an expense-splitting app in India.
Return the bill details. Rules:
- is_receipt: false if the image is not a bill/receipt/invoice.
- merchant: the shop or restaurant name, short (e.g. "Thalassa, Goa").
- date: the bill date as YYYY-MM-DD, or null if not visible.
- currency: ISO code, usually "INR".
- total: the final amount actually paid (after taxes, service charge and discounts).
- items: each line item with its amount; include taxes/service charge as their own items.
- notes: one short sentence about anything unclear (blurry, cut off, handwritten), or "".
Never invent numbers you cannot read."""

RESPONSE_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "is_receipt": {"type": "BOOLEAN"},
        "merchant": {"type": "STRING", "nullable": True},
        "date": {"type": "STRING", "nullable": True},
        "currency": {"type": "STRING", "nullable": True},
        "total": {"type": "NUMBER", "nullable": True},
        "items": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {"name": {"type": "STRING"}, "amount": {"type": "NUMBER"}},
                "required": ["name", "amount"],
            },
        },
        "notes": {"type": "STRING"},
    },
    "required": ["is_receipt", "items", "notes"],
}


class ScanRequest(BaseModel):
    image_base64: str = Field(max_length=MAX_IMAGE_BASE64)
    mime_type: str = Field(pattern=r"^image/(jpeg|png|webp)$")


def ask_gemini(image_base64: str, mime_type: str) -> dict:
    if not GEMINI_API_KEY:
        raise HTTPException(500, "Server is missing GEMINI_API_KEY")
    body = {
        "contents": [{
            "parts": [
                {"inline_data": {"mime_type": mime_type, "data": image_base64}},
                {"text": PROMPT},
            ],
        }],
        "generationConfig": {
            "responseMimeType": "application/json",
            "responseSchema": RESPONSE_SCHEMA,
            "temperature": 0,
        },
    }
    req = urllib.request.Request(
        f"https://generativelanguage.googleapis.com/v1beta/models/{GEMINI_MODEL}:generateContent",
        method="POST",
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json", "x-goog-api-key": GEMINI_API_KEY},
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            data = json.load(resp)
    except urllib.error.HTTPError as e:
        detail = e.read().decode(errors="replace")[:500]
        if e.code == 429:
            raise HTTPException(429, "AI is busy (free quota reached). Try again in a minute.")
        raise HTTPException(502, f"Gemini error {e.code}: {detail}")

    try:
        text = data["candidates"][0]["content"]["parts"][0]["text"]
        return json.loads(text)
    except (KeyError, IndexError, json.JSONDecodeError):
        raise HTTPException(502, "AI could not read this image. Try a clearer photo.")


@router.post("/scan")
def scan_receipt(body: ScanRequest, authorization: str | None = Header(default=None)):
    current_user_id(authorization)  # must be logged in

    result = ask_gemini(body.image_base64, body.mime_type)
    if not result.get("is_receipt"):
        raise HTTPException(422, "This doesn't look like a receipt. Try another photo.")

    items = [
        {"name": str(i.get("name", "")).strip()[:80], "amount": round(float(i.get("amount") or 0), 2)}
        for i in result.get("items") or []
    ]
    total = result.get("total")
    total = round(float(total), 2) if total is not None else None
    items_sum = float(sum(Decimal(str(i["amount"])) for i in items))

    # Our own check on the AI's answer: do the lines add up to the total?
    if total is None:
        check = "no_total"
    elif not items:
        check = "no_items"
    elif abs(items_sum - total) <= max(1.0, total * 0.01):
        check = "match"
    else:
        check = "mismatch"

    return {
        "merchant": (result.get("merchant") or "").strip()[:200],
        "date": result.get("date"),
        "currency": (result.get("currency") or "INR").upper(),
        "total": total,
        "items": items,
        "items_sum": round(items_sum, 2),
        "check": check,
        "notes": result.get("notes") or "",
    }
