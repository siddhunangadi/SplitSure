import os
import psycopg2
from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

load_dotenv()  # must run before settlements reads its environment variables

from settlements import router as settlements_router  # noqa: E402
from receipts import router as receipts_router  # noqa: E402

app = FastAPI(title="SplitSure API")
app.include_router(settlements_router)
app.include_router(receipts_router)


# Which websites may call this API from a browser.
# Set ALLOWED_ORIGIN_REGEX on Render; locally it defaults to localhost.
ALLOWED_ORIGIN_REGEX = os.getenv(
    "ALLOWED_ORIGIN_REGEX",
    r"http://(localhost|127\.0\.0\.1)(:\d+)?",
)

app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=ALLOWED_ORIGIN_REGEX,
    allow_methods=["*"],
    allow_headers=["*"],
)

DATABASE_URL = os.getenv("DATABASE_URL")

@app.api_route("/", methods=["GET", "HEAD"])
def health_check():
    if not DATABASE_URL:
        return {"status": "error", "database": "DATABASE_URL not set"}
    try:
        conn = psycopg2.connect(DATABASE_URL)
        cur = conn.cursor()
        cur.execute("SELECT version();")
        db_version = cur.fetchone()[0]
        cur.close()
        conn.close()
        return {
            "status": "SplitSure API is live",
            "database": "connected",
            "postgres_version": db_version.split(",")[0]
        }
    except Exception as e:
        return {"status": "error", "database": str(e)}

@app.api_route("/ping", methods=["GET", "HEAD"])
def ping():
    return {"status": "awake"}
