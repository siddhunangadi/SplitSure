import os
import psycopg2
from dotenv import load_dotenv
from fastapi import FastAPI

load_dotenv()

app = FastAPI(title="SplitSure API")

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
