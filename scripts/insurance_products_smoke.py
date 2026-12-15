"""HTTP and migration smoke checks using a temporary copy of the Balibima DB."""
from __future__ import annotations

import json
import os
import shutil
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from datetime import date
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "CodeNova-backend"
PYTHON = BACKEND / "venv" / "Scripts" / "python.exe"
SOURCE_DB = BACKEND / "backend" / "balibima.db"
PRODUCT_KEY = "balibima-demo-paddy-v1"


def check(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)
    print(f"PASS: {message}")


def call(base: str, path: str, *, method: str = "GET", token: str | None = None,
         payload: dict | None = None) -> tuple[int, dict]:
    headers = {"Accept": "application/json"}
    body = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        body = json.dumps(payload).encode()
    if token:
        headers["Authorization"] = f"Bearer {token}"
    request = urllib.request.Request(base + path, data=body, method=method, headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=8) as response:
            data = response.read()
            return response.status, json.loads(data) if data else {}
    except urllib.error.HTTPError as error:
        data = error.read()
        return error.code, json.loads(data) if data else {}


def main() -> None:
    if not PYTHON.exists():
        raise SystemExit(f"Backend Python environment not found: {PYTHON}")
    test_root = Path(tempfile.mkdtemp(prefix="balibima-product-smoke-"))
    database = test_root / "products.sqlite"
    runner = test_root / "runner.py"
    output = (test_root / "server.log").open("w", encoding="utf-8")
    process: subprocess.Popen[str] | None = None
    try:
        with sqlite3.connect(SOURCE_DB) as source, sqlite3.connect(database) as target:
            source.backup(target)
            before = {
                table: source.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
                for table in ("farmers", "applications", "claims")
            }

        runner.write_text(
            "import os, sys\n"
            "from pathlib import Path\n"
            "sys.path.insert(0, os.environ['BALIBIMA_SOURCE'])\n"
            "import backend.database as database\n"
            "database.DB_PATH = Path(os.environ['BALIBIMA_TEST_DB'])\n"
            "database.init_db()\n"
            "database.init_db()\n"
            "from backend.main import app\n"
            "import uvicorn\n"
            "uvicorn.run(app, host='127.0.0.1', port=int(os.environ['BALIBIMA_TEST_PORT']), log_level='error')\n",
            encoding="utf-8",
        )
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        env = os.environ.copy()
        env.update({
            "BALIBIMA_SOURCE": str(BACKEND),
            "BALIBIMA_TEST_DB": str(database),
            "BALIBIMA_TEST_PORT": str(port),
            "BALIBIMA_ENV": "development",
        })
        process = subprocess.Popen(
            [str(PYTHON), str(runner)], cwd=test_root, env=env,
            stdout=output, stderr=subprocess.STDOUT, text=True,
        )
        base = f"http://127.0.0.1:{port}"
        for _ in range(80):
            if process.poll() is not None:
                raise RuntimeError(f"Test API exited early; log: {test_root / 'server.log'}")
            try:
                status, health = call(base, "/health")
                if status == 200 and health.get("status") == "healthy":
                    break
            except Exception:
                pass
            time.sleep(0.25)
        else:
            raise RuntimeError(f"Test API did not start; log: {test_root / 'server.log'}")

        with sqlite3.connect(database) as conn:
            after = {
                table: conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
                for table in before
            }
            product_rows = conn.execute(
                "SELECT id,name,crop_name,premium_type,rate,subsidy_rule_id "
                "FROM insurance_products WHERE seed_key=?", (PRODUCT_KEY,),
            ).fetchall()
            seeded_count = conn.execute(
                "SELECT COUNT(*) FROM insurance_products WHERE seed_key=?", (PRODUCT_KEY,)
            ).fetchone()[0]
            created_by_nullable = not next(
                row[3] for row in conn.execute("PRAGMA table_info(insurance_products)")
                if row[1] == "created_by"
            )
        check(after == before, f"startup migration preserved existing farmer/application/claim counts: {after}")
        check(seeded_count == 1, "repeated startup seeded exactly one demonstration product")
        check(created_by_nullable, "system-seeded product records do not impersonate an admin creator")

        status, _ = call(base, "/api/applications/products?crop_name=Rice")
        check(status == 401, "product listing requires authentication")

        phone = "98" + str(10000000 + int(time.time() * 1000) % 89999999)
        password = "ProductSmoke!Temporary01"
        status, registration = call(base, "/api/auth/register", method="POST", payload={
            "full_name": "Temporary Product Test Farmer", "phone": phone,
            "address": "Temporary test only", "password": password,
        })
        check(status == 201, "temporary farmer registration succeeded in isolated database")
        token = registration["token"]
        status, listed = call(base, "/api/applications/products?crop_name=Rice", token=token)
        check(status == 200 and len(listed["products"]) == 1, "Rice query returns the active Paddy demo product")
        product = listed["products"][0]
        product_id = product["id"]
        check(product["crop_name"] == "Rice / Paddy" and product["is_fictional"], "product identifies the matching crop and fictional provider")
        status, none = call(base, "/api/applications/products?crop_name=Maize", token=token)
        check(status == 200 and not none["products"], "crop filter excludes nonmatching active products")
        status, denied = call(base, "/api/applications/products?include_inactive=true", token=token)
        check(status == 403, "farmer cannot request the administrative inactive-product list")

        status, quote = call(base, "/api/applications/quote", method="POST", token=token, payload={
            "insurance_product_id": product_id, "crop_name": "Rice",
            "land_area": 4, "area_unit": "Ropani", "crop_value": 200000,
            "district": "Test District", "season": "Monsoon 2026",
        })
        check(status == 200, "Rice/Paddy alias receives a server-side quotation")
        check(quote["estimated_premium"] == 10000, "5% gross premium estimate is NPR 10,000 on NPR 200,000")
        check(quote["estimated_subsidy"] == 8000, "80% of gross premium demo subsidy is NPR 8,000")
        check(quote["estimated_farmer_contribution"] == 2000, "estimated farmer contribution is NPR 2,000")
        check(quote["quote_status"] == "ESTIMATE_ONLY" and quote["subsidy_status"] == "NOT_CONFIRMED", "quote and subsidy remain unconfirmed estimates")

        status, mismatch = call(base, "/api/applications/quote", method="POST", token=token, payload={
            "insurance_product_id": product_id, "crop_name": "Maize",
            "land_area": 4, "area_unit": "Ropani", "crop_value": 200000,
            "district": "Test District", "season": "Monsoon 2026",
        })
        check(status == 422, "quote rejects a product/crop mismatch")

        status, draft = call(base, "/api/applications/drafts", method="POST", token=token, payload={
            "crop_name": "Rice / Paddy", "land_area": 4, "area_unit": "Ropani",
            "crop_value": 200000, "district": "Test District", "season": "Monsoon 2026",
            "insurance_product_id": product_id,
        })
        check(status == 201, "draft with selected product was created")
        status, restored = call(base, f"/api/applications/drafts/{draft['id']}", token=token)
        check(status == 200 and restored["data"]["insurance_product_id"] == product_id, "saved draft restores the selected product ID")

        status, _ = call(base, "/api/applications/products", method="POST", token=token, payload={
            "name": "Unauthorized test", "crop_name": "Maize", "premium_type": "percentage",
            "rate": 5, "starts_on": date.today().isoformat(),
        })
        check(status == 403, "farmer cannot configure products")

        with sqlite3.connect(database) as conn:
            farmer_id = registration["farmer"]["id"]
            conn.execute("UPDATE farmers SET role='admin' WHERE id=?", (farmer_id,))
            conn.commit()
        admin_token = token
        status, all_products = call(base, "/api/applications/products?include_inactive=true", token=admin_token)
        check(status == 200 and len(all_products["products"]) == 1, "admin can inspect configured products")
        status, created = call(base, "/api/applications/products", method="POST", token=admin_token, payload={
            "name": "Temporary Maize Product", "crop_name": "Maize", "premium_type": "percentage",
            "rate": 4, "starts_on": date.today().isoformat(),
        })
        check(status == 201, "administrator can create a configurable product")
        new_id = created["product_id"]
        status, _ = call(base, f"/api/applications/products/{new_id}", method="PATCH", token=admin_token, payload={"is_active": False})
        check(status == 200, "administrator can deactivate a configurable product")
        with sqlite3.connect(database) as conn:
            conn.execute("UPDATE farmers SET role='farmer' WHERE id=?", (farmer_id,))
            conn.commit()
        status, inactive_filter = call(base, "/api/applications/products?crop_name=Maize", token=token)
        check(status == 200 and not inactive_filter["products"], "inactive products are excluded from the farmer list")
        status, expired_quote = call(base, "/api/applications/quote", method="POST", token=token, payload={
            "insurance_product_id": new_id, "crop_name": "Maize",
            "land_area": 4, "area_unit": "Ropani", "crop_value": 200000,
            "district": "Test District", "season": "Monsoon 2026",
        })
        check(status == 404, "quote rejects an inactive product")
        print("PASS: product dropdown API, seed migration, crop eligibility, quote, draft persistence, and admin controls")
    finally:
        if process and process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=5)
        output.close()
        shutil.rmtree(test_root, ignore_errors=True)


if __name__ == "__main__":
    main()
