import sqlite3
import os
from datetime import date
from pathlib import Path
from contextlib import contextmanager

DB_PATH = Path(__file__).resolve().parent / "balibima.db"


@contextmanager
def get_connection(enforce_foreign_keys: bool = True):
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute(
        f"PRAGMA foreign_keys = {'ON' if enforce_foreign_keys else 'OFF'}"
    )

    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def _seed_demo_insurance_product(conn: sqlite3.Connection) -> None:
    """Create the fictional paddy product in development without impersonating an admin."""
    environment = os.environ.get("BALIBIMA_ENV", "development").strip().lower()
    explicit_enable = os.environ.get("BALIBIMA_SEED_DEMO_PRODUCTS", "").strip().lower() in {
        "1", "true", "yes", "on"
    }
    if environment in {"production", "prod"} and not explicit_enable:
        return

    product_key = "balibima-demo-paddy-v1"
    existing = conn.execute(
        "SELECT id FROM insurance_products WHERE seed_key=? OR "
        "(provider_id=1 AND name=? AND crop_name=?) LIMIT 1",
        (product_key, "Paddy Crop Insurance - Demo", "Rice / Paddy"),
    ).fetchone()
    if existing:
        return

    rule_key = "balibima-demo-paddy-subsidy-v1"
    rule = conn.execute(
        "SELECT id FROM subsidy_rules WHERE seed_key=?", (rule_key,)
    ).fetchone()
    if not rule:
        cursor = conn.execute(
            """INSERT INTO subsidy_rules(
                   program_name,source_reference,crop_name,district,season,area_unit,
                   rule_type,basis,rate,cap,minimum_area,starts_on,ends_on,is_active,
                   created_by,seed_key
               ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,?)""",
            (
                "Balibima Demo Subsidy Assumption (Unverified)",
                "Balibima prototype assumption only; not an official Nepal government rate.",
                "Rice / Paddy", "*", "*", "Ropani", "percentage", "premium",
                80.0, None, 0.0, date.today().isoformat(), None, 1, rule_key,
            ),
        )
        rule_id = cursor.lastrowid
    else:
        rule_id = rule["id"]

    conn.execute(
        """INSERT INTO insurance_products(
               provider_id,name,crop_name,premium_type,rate,area_unit,cap,
               subsidy_rule_id,starts_on,ends_on,is_active,created_by,seed_key
           ) VALUES(1,?,?,?,?,?,?,?,?,?,?,NULL,?)""",
        (
            "Paddy Crop Insurance - Demo", "Rice / Paddy", "percentage", 5.0,
            "Ropani", None, rule_id, date.today().isoformat(), None, 1, product_key,
        ),
    )


def init_db():
    with get_connection(enforce_foreign_keys=False) as conn:

        # 1. Farmers table
        conn.execute("""
            CREATE TABLE IF NOT EXISTS farmers (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                full_name TEXT NOT NULL,
                phone TEXT NOT NULL UNIQUE,
                email TEXT,
                address TEXT NOT NULL,
                password_hash TEXT,
                role TEXT NOT NULL DEFAULT 'farmer',
                is_active INTEGER NOT NULL DEFAULT 1,
                verification_status TEXT NOT NULL DEFAULT 'pending',
                verification_reason TEXT,
                verified_at TEXT,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
        """)

        # Add password_hash to farmers tables created before login existed
        farmer_cols = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(farmers)").fetchall()
        }
        if "password_hash" not in farmer_cols:
            conn.execute("ALTER TABLE farmers ADD COLUMN password_hash TEXT")

        farmer_migrations = {
            "role": "TEXT NOT NULL DEFAULT 'farmer'",
            "is_active": "INTEGER NOT NULL DEFAULT 1",
            "verification_status": "TEXT NOT NULL DEFAULT 'pending'",
            "verification_reason": "TEXT",
            "verified_at": "TEXT",
            "created_at": "TEXT",
        }
        for column_name, column_type in farmer_migrations.items():
            if column_name not in farmer_cols:
                conn.execute(
                    f"ALTER TABLE farmers "
                    f"ADD COLUMN {column_name} {column_type}"
                )
        conn.execute("""
            UPDATE farmers
            SET created_at = CURRENT_TIMESTAMP
            WHERE created_at IS NULL
        """)

        # Server-side bearer sessions support logout and immediate revocation.
        conn.execute("""
            CREATE TABLE IF NOT EXISTS auth_sessions (
                token_id TEXT PRIMARY KEY,
                farmer_id INTEGER NOT NULL REFERENCES farmers(id) ON DELETE CASCADE,
                expires_at INTEGER NOT NULL,
                revoked_at INTEGER,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
        """)
        conn.execute("CREATE INDEX IF NOT EXISTS ix_auth_sessions_farmer ON auth_sessions(farmer_id)")

        # 2. Applications table for new databases
        conn.execute("""
            CREATE TABLE IF NOT EXISTS applications (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                farmer_id INTEGER NOT NULL,
                farmer_name TEXT,
                crop_name TEXT NOT NULL,
                land_area REAL NOT NULL CHECK (land_area > 0),
                address TEXT NOT NULL,
                planting_date TEXT,
                status TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'under_review', 'approved', 'rejected')),
                requested_coverage REAL,
                coverage_limit REAL,
                deductible REAL,
                compensation_method TEXT,
                policy_start_date TEXT,
                policy_end_date TEXT,
                premium_amount REAL,
                internal_notes TEXT,
                review_reason TEXT,
                information_requested TEXT,
                reviewed_by INTEGER,
                reviewed_at TEXT,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (farmer_id) REFERENCES farmers(id)
            )
        """)

        # 3. Check existing applications columns
        columns = {
            row["name"]
            for row in conn.execute(
                "PRAGMA table_info(applications)"
            ).fetchall()
        }

        # 4. Add missing columns to an existing table
        migrations = {
            "farmer_id": "INTEGER",
            "farmer_name": "TEXT",
            "crop_name": "TEXT",
            "land_area": "REAL",
            "address": "TEXT",
            "planting_date": "TEXT",
            "status": "TEXT NOT NULL DEFAULT 'pending'",
            "created_at": "TEXT",
            "area_unit": "TEXT",
            "harvest_date": "TEXT",
            "crop_value": "REAL",
            "notes": "TEXT",
            "requested_coverage": "REAL",
            "coverage_limit": "REAL",
            "deductible": "REAL",
            "compensation_method": "TEXT",
            "policy_start_date": "TEXT",
            "policy_end_date": "TEXT",
            "premium_amount": "REAL",
            "internal_notes": "TEXT",
            "review_reason": "TEXT",
            "information_requested": "TEXT",
            "reviewed_by": "INTEGER",
            "reviewed_at": "TEXT",
        }

        for column_name, column_type in migrations.items():
            if column_name not in columns:
                conn.execute(
                    f"ALTER TABLE applications "
                    f"ADD COLUMN {column_name} {column_type}"
                )

        application_table = conn.execute(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'applications'"
        ).fetchone()
        if application_table and "under_review" not in (application_table["sql"] or ""):
            conn.execute("""
                CREATE TABLE applications_migrated (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    farmer_id INTEGER,
                    farmer_name TEXT,
                    crop_name TEXT,
                    land_area REAL,
                    address TEXT,
                    planting_date TEXT,
                    status TEXT NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending', 'under_review',
                                          'approved', 'rejected')),
                    created_at TEXT,
                    area_unit TEXT,
                    harvest_date TEXT,
                    crop_value REAL,
                    notes TEXT,
                    requested_coverage REAL,
                    coverage_limit REAL,
                    deductible REAL,
                    compensation_method TEXT,
                    policy_start_date TEXT,
                    policy_end_date TEXT,
                    premium_amount REAL,
                    internal_notes TEXT,
                    review_reason TEXT,
                    information_requested TEXT,
                    reviewed_by INTEGER,
                    reviewed_at TEXT,
                    FOREIGN KEY (farmer_id) REFERENCES farmers(id)
                )
            """)
            conn.execute("""
                INSERT INTO applications_migrated
                    (id, farmer_id, farmer_name, crop_name, land_area, address,
                     planting_date, status, created_at, area_unit, harvest_date,
                     crop_value, notes, requested_coverage, coverage_limit,
                     deductible, compensation_method, policy_start_date,
                     policy_end_date, premium_amount, internal_notes,
                     review_reason, information_requested, reviewed_by, reviewed_at)
                SELECT id, farmer_id, farmer_name, crop_name, land_area, address,
                       planting_date, status, created_at, area_unit, harvest_date,
                       crop_value, notes, requested_coverage, coverage_limit,
                       deductible, compensation_method, policy_start_date,
                       policy_end_date, premium_amount, internal_notes,
                       review_reason, information_requested, reviewed_by, reviewed_at
                FROM applications
            """)
            conn.execute("DROP TABLE applications")
            conn.execute(
                "ALTER TABLE applications_migrated RENAME TO applications"
            )

        # Fill created_at for existing records
        conn.execute("""
            UPDATE applications
            SET created_at = CURRENT_TIMESTAMP
            WHERE created_at IS NULL
        """)

        # 5. Claims table
        conn.execute("""
            CREATE TABLE IF NOT EXISTS claims (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                application_id INTEGER NOT NULL,
                description TEXT,
                damage_reason TEXT NOT NULL,
                damage_date TEXT,
                photo_url TEXT,
                status TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'under_review', 'approved',
                                      'resolved', 'rejected', 'inspection_required')),
                requested_amount REAL,
                affected_area REAL,
                reported_damage_percent REAL,
                verified_damage_percent REAL,
                verified_affected_area REAL,
                inspection_findings TEXT,
                verified_damage_amount REAL,
                proposed_compensation REAL,
                compensation_status TEXT NOT NULL DEFAULT 'not_assessed',
                payment_status TEXT NOT NULL DEFAULT 'not_paid',
                rejection_reason TEXT,
                payment_reference TEXT,
                paid_at TEXT,
                reviewed_by INTEGER,
                reviewed_at TEXT,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (application_id)
                    REFERENCES applications(id)
            )
        """)

        claim_table = conn.execute(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'claims'"
        ).fetchone()
        if claim_table and "inspection_required" not in (claim_table["sql"] or ""):
            conn.execute("""
                CREATE TABLE claims_migrated (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    application_id INTEGER NOT NULL,
                    description TEXT,
                    damage_reason TEXT NOT NULL,
                    damage_date TEXT,
                    photo_url TEXT,
                    status TEXT NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending', 'under_review', 'approved',
                                          'resolved', 'rejected', 'inspection_required')),
                    requested_amount REAL,
                    affected_area REAL,
                    reported_damage_percent REAL,
                    verified_damage_percent REAL,
                    verified_affected_area REAL,
                    inspection_findings TEXT,
                    verified_damage_amount REAL,
                    proposed_compensation REAL,
                    compensation_status TEXT NOT NULL DEFAULT 'not_assessed',
                    payment_status TEXT NOT NULL DEFAULT 'not_paid',
                    rejection_reason TEXT,
                    payment_reference TEXT,
                    paid_at TEXT,
                    reviewed_by INTEGER,
                    reviewed_at TEXT,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    FOREIGN KEY (application_id) REFERENCES applications(id)
                )
            """)
            conn.execute("""
                INSERT INTO claims_migrated
                    (id, application_id, description, damage_reason, damage_date,
                     photo_url, status, created_at)
                SELECT id, application_id, description, damage_reason, damage_date,
                       photo_url, status, created_at
                FROM claims
            """)
            conn.execute("DROP TABLE claims")
            conn.execute("ALTER TABLE claims_migrated RENAME TO claims")

        claim_columns = {
            row["name"] for row in conn.execute("PRAGMA table_info(claims)").fetchall()
        }
        claim_migrations = {
            "requested_amount": "REAL",
            "affected_area": "REAL",
            "reported_damage_percent": "REAL",
            "verified_damage_percent": "REAL",
            "verified_affected_area": "REAL",
            "inspection_findings": "TEXT",
            "verified_damage_amount": "REAL",
            "proposed_compensation": "REAL",
            "compensation_status": "TEXT NOT NULL DEFAULT 'not_assessed'",
            "payment_status": "TEXT NOT NULL DEFAULT 'not_paid'",
            "rejection_reason": "TEXT",
            "payment_reference": "TEXT",
            "paid_at": "TEXT",
            "reviewed_by": "INTEGER",
            "reviewed_at": "TEXT",
        }
        for column_name, column_type in claim_migrations.items():
            if column_name not in claim_columns:
                conn.execute(
                    f"ALTER TABLE claims ADD COLUMN {column_name} {column_type}"
                )

        conn.execute("""
            CREATE TABLE IF NOT EXISTS insurance_audit_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                entity_type TEXT NOT NULL
                    CHECK (entity_type IN ('application', 'claim', 'farmer')),
                entity_id INTEGER NOT NULL,
                action TEXT NOT NULL,
                previous_status TEXT,
                new_status TEXT,
                reason TEXT,
                details TEXT,
                actor_id INTEGER NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (actor_id) REFERENCES farmers(id)
            )
        """)

        # Additional agricultural verification and inspection workflows.
        conn.executescript("""
            CREATE TABLE IF NOT EXISTS private_documents (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                farmer_id INTEGER NOT NULL REFERENCES farmers(id),
                application_id INTEGER REFERENCES applications(id),
                claim_id INTEGER REFERENCES claims(id),
                kind TEXT NOT NULL CHECK (kind IN ('land', 'seed_bill', 'inspection')),
                original_name TEXT NOT NULL,
                stored_name TEXT NOT NULL UNIQUE,
                media_type TEXT NOT NULL,
                sha256 TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS inspection_availability (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                inspector_id INTEGER NOT NULL REFERENCES farmers(id),
                starts_at TEXT NOT NULL,
                ends_at TEXT NOT NULL,
                is_available INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                UNIQUE(inspector_id, starts_at, ends_at),
                CHECK (ends_at > starts_at)
            );
            CREATE TABLE IF NOT EXISTS inspections (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                application_id INTEGER NOT NULL REFERENCES applications(id),
                farmer_id INTEGER NOT NULL REFERENCES farmers(id),
                inspector_id INTEGER REFERENCES farmers(id),
                starts_at TEXT NOT NULL,
                ends_at TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'pending_inspector'
                    CHECK (status IN ('pending_inspector','pending_farmer','confirmed',
                                      'reschedule_requested','cancelled','completed')),
                farmer_agreed INTEGER NOT NULL DEFAULT 0,
                inspector_agreed INTEGER NOT NULL DEFAULT 0,
                gps_lat REAL,
                gps_lng REAL,
                crop_condition TEXT,
                affected_area REAL,
                observations TEXT,
                recommendations TEXT,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                CHECK (ends_at > starts_at)
            );
            CREATE UNIQUE INDEX IF NOT EXISTS uq_inspector_confirmed_slot
                ON inspections(inspector_id, starts_at) WHERE status = 'confirmed';
            CREATE TABLE IF NOT EXISTS inspection_photos (
                inspection_id INTEGER NOT NULL REFERENCES inspections(id),
                document_id INTEGER NOT NULL REFERENCES private_documents(id),
                PRIMARY KEY(inspection_id, document_id)
            );
            CREATE TABLE IF NOT EXISTS subsidy_rules (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                program_name TEXT NOT NULL,
                source_reference TEXT NOT NULL,
                crop_name TEXT NOT NULL DEFAULT '*',
                district TEXT NOT NULL DEFAULT '*',
                season TEXT NOT NULL DEFAULT '*',
                area_unit TEXT NOT NULL DEFAULT 'Ropani',
                rule_type TEXT NOT NULL CHECK (rule_type IN ('per_area','percentage','fixed')),
                rate REAL NOT NULL CHECK (rate >= 0),
                cap REAL CHECK (cap IS NULL OR cap >= 0),
                minimum_area REAL NOT NULL DEFAULT 0 CHECK (minimum_area >= 0),
                starts_on TEXT NOT NULL,
                ends_on TEXT,
                is_active INTEGER NOT NULL DEFAULT 1,
                created_by INTEGER REFERENCES farmers(id),
                basis TEXT NOT NULL DEFAULT 'insured_value'
                    CHECK (basis IN ('insured_value','premium')),
                seed_key TEXT UNIQUE,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                CHECK (ends_on IS NULL OR ends_on >= starts_on)
            );
            CREATE TABLE IF NOT EXISTS seed_bills (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                farmer_id INTEGER NOT NULL REFERENCES farmers(id),
                application_id INTEGER NOT NULL REFERENCES applications(id),
                claim_id INTEGER REFERENCES claims(id),
                inspection_id INTEGER REFERENCES inspections(id),
                document_id INTEGER NOT NULL REFERENCES private_documents(id),
                supplier TEXT,
                invoice_number TEXT,
                purchase_date TEXT,
                seed_variety TEXT,
                quantity REAL CHECK(quantity IS NULL OR quantity >= 0),
                unit_price REAL CHECK(unit_price IS NULL OR unit_price >= 0),
                price REAL CHECK(price IS NULL OR price >= 0),
                batch_number TEXT,
                ocr_text TEXT,
                status TEXT NOT NULL DEFAULT 'review_required'
                    CHECK(status IN ('processing','review_required','verified_against_available_records',
                                     'suspicious','unable_to_verify')),
                review_reason TEXT,
                reviewed_by INTEGER REFERENCES farmers(id),
                reviewed_at TEXT,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                UNIQUE(supplier, invoice_number)
            );
            CREATE TABLE IF NOT EXISTS agriculture_audit_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                entity_type TEXT NOT NULL,
                entity_id INTEGER NOT NULL,
                action TEXT NOT NULL,
                reason TEXT,
                actor_id INTEGER NOT NULL REFERENCES farmers(id),
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS user_notifications (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL REFERENCES farmers(id),
                kind TEXT NOT NULL,
                entity_id INTEGER NOT NULL,
                title TEXT NOT NULL,
                body TEXT NOT NULL,
                read_at TEXT,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                UNIQUE(user_id,kind,entity_id)
            );
        """)

        bill_cols = {row["name"] for row in conn.execute("PRAGMA table_info(seed_bills)")}
        if "unit_price" not in bill_cols:
            conn.execute("ALTER TABLE seed_bills ADD COLUMN unit_price REAL")
        if "inspection_id" not in bill_cols:
            conn.execute("ALTER TABLE seed_bills ADD COLUMN inspection_id INTEGER REFERENCES inspections(id)")
        rule_cols = {row["name"] for row in conn.execute("PRAGMA table_info(subsidy_rules)")}
        if "area_unit" not in rule_cols:
            conn.execute("ALTER TABLE subsidy_rules ADD COLUMN area_unit TEXT NOT NULL DEFAULT 'Ropani'")
        if "basis" not in rule_cols:
            conn.execute("ALTER TABLE subsidy_rules ADD COLUMN basis TEXT NOT NULL DEFAULT 'insured_value'")
        if "seed_key" not in rule_cols:
            conn.execute("ALTER TABLE subsidy_rules ADD COLUMN seed_key TEXT")
        rule_info = {row["name"]: row for row in conn.execute("PRAGMA table_info(subsidy_rules)")}
        if rule_info["created_by"]["notnull"]:
            conn.execute("""CREATE TABLE subsidy_rules__new (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                program_name TEXT NOT NULL,
                source_reference TEXT NOT NULL,
                crop_name TEXT NOT NULL DEFAULT '*',
                district TEXT NOT NULL DEFAULT '*',
                season TEXT NOT NULL DEFAULT '*',
                area_unit TEXT NOT NULL DEFAULT 'Ropani',
                rule_type TEXT NOT NULL CHECK (rule_type IN ('per_area','percentage','fixed')),
                rate REAL NOT NULL CHECK (rate >= 0),
                cap REAL CHECK (cap IS NULL OR cap >= 0),
                minimum_area REAL NOT NULL DEFAULT 0 CHECK (minimum_area >= 0),
                starts_on TEXT NOT NULL,
                ends_on TEXT,
                is_active INTEGER NOT NULL DEFAULT 1,
                created_by INTEGER REFERENCES farmers(id),
                basis TEXT NOT NULL DEFAULT 'insured_value'
                    CHECK (basis IN ('insured_value','premium')),
                seed_key TEXT UNIQUE,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                CHECK (ends_on IS NULL OR ends_on >= starts_on)
            )""")
            conn.execute("""INSERT INTO subsidy_rules__new(
                id,program_name,source_reference,crop_name,district,season,area_unit,
                rule_type,rate,cap,minimum_area,starts_on,ends_on,is_active,
                created_by,basis,seed_key,created_at
            ) SELECT id,program_name,source_reference,crop_name,district,season,area_unit,
                rule_type,rate,cap,minimum_area,starts_on,ends_on,is_active,
                created_by,basis,seed_key,created_at FROM subsidy_rules""")
            conn.execute("DROP TABLE subsidy_rules")
            conn.execute("ALTER TABLE subsidy_rules__new RENAME TO subsidy_rules")

        # Applications hold parcel particulars separately from the free-text address.
        app_cols = {row["name"] for row in conn.execute("PRAGMA table_info(applications)")}
        for col, typ in {
            "district": "TEXT", "municipality": "TEXT", "ward": "TEXT",
            "kitta_number": "TEXT", "ownership_type": "TEXT",
            "land_verification_status": "TEXT NOT NULL DEFAULT 'pending'",
            "land_verification_reason": "TEXT", "season": "TEXT",
            "application_ref": "TEXT", "workflow_status": "TEXT NOT NULL DEFAULT 'SUBMITTED'",
            "updated_at": "TEXT", "insurance_product_id": "INTEGER",
            "estimated_premium": "REAL", "estimated_subsidy": "REAL",
            "estimated_farmer_contribution": "REAL", "quote_breakdown_json": "TEXT",
            "land_geometry_json": "TEXT",
            "province": "TEXT", "crop_variety": "TEXT", "farming_type": "TEXT",
            "approved_premium": "REAL", "approved_subsidy": "REAL",
            "approved_farmer_contribution": "REAL", "approved_quote_json": "TEXT",
            "approved_quote_at": "TEXT", "approved_quote_by": "INTEGER REFERENCES farmers(id)",
        }.items():
            if col not in app_cols:
                conn.execute(f"ALTER TABLE applications ADD COLUMN {col} {typ}")

        conn.execute("UPDATE applications SET updated_at=COALESCE(updated_at,created_at,CURRENT_TIMESTAMP)")
        conn.execute("UPDATE applications SET application_ref='BALI-' || printf('%08d',id) WHERE application_ref IS NULL")
        conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_applications_reference ON applications(application_ref)")

        conn.executescript("""
            CREATE TABLE IF NOT EXISTS application_drafts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                farmer_id INTEGER NOT NULL REFERENCES farmers(id),
                draft_ref TEXT NOT NULL UNIQUE,
                payload_json TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'DRAFT' CHECK(status IN ('DRAFT','SUBMITTED')),
                application_id INTEGER REFERENCES applications(id),
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                submitted_at TEXT
            );
            CREATE INDEX IF NOT EXISTS ix_application_drafts_owner
                ON application_drafts(farmer_id,status,updated_at);
            CREATE TABLE IF NOT EXISTS insurance_providers (
                id INTEGER PRIMARY KEY CHECK(id=1),
                name TEXT NOT NULL,
                is_fictional INTEGER NOT NULL DEFAULT 1 CHECK(is_fictional=1),
                description TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS insurance_products (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                provider_id INTEGER NOT NULL DEFAULT 1 REFERENCES insurance_providers(id),
                name TEXT NOT NULL,
                crop_name TEXT NOT NULL,
                premium_type TEXT NOT NULL CHECK(premium_type IN ('percentage','per_area','fixed')),
                rate REAL NOT NULL CHECK(rate>=0),
                area_unit TEXT NOT NULL DEFAULT 'Ropani',
                cap REAL CHECK(cap IS NULL OR cap>=0),
                subsidy_rule_id INTEGER REFERENCES subsidy_rules(id),
                starts_on TEXT NOT NULL,
                ends_on TEXT,
                is_active INTEGER NOT NULL DEFAULT 1,
                created_by INTEGER REFERENCES farmers(id),
                seed_key TEXT UNIQUE,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                CHECK(ends_on IS NULL OR ends_on>=starts_on)
            );
            CREATE INDEX IF NOT EXISTS ix_insurance_products_current
                ON insurance_products(is_active,crop_name,starts_on,ends_on);
            CREATE TABLE IF NOT EXISTS application_status_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                application_id INTEGER NOT NULL REFERENCES applications(id),
                previous_status TEXT,
                new_status TEXT NOT NULL,
                actor_id INTEGER NOT NULL REFERENCES farmers(id),
                reason TEXT,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE INDEX IF NOT EXISTS ix_application_status_history_app
                ON application_status_history(application_id,id);
        """)
        conn.execute(
            "INSERT OR IGNORE INTO insurance_providers(id,name,is_fictional,description) VALUES(1,?,?,?)",
            ("Balibima Demo Insurance Partner", 1,
             "Fictional demonstration provider for the Balibima hackathon; not a licensed insurer."),
        )

        product_info = {row["name"]: row for row in conn.execute("PRAGMA table_info(insurance_products)")}
        if "seed_key" not in product_info:
            conn.execute("ALTER TABLE insurance_products ADD COLUMN seed_key TEXT")
        product_info = {row["name"]: row for row in conn.execute("PRAGMA table_info(insurance_products)")}
        if product_info["created_by"]["notnull"]:
            conn.execute("""CREATE TABLE insurance_products__new (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                provider_id INTEGER NOT NULL DEFAULT 1 REFERENCES insurance_providers(id),
                name TEXT NOT NULL,
                crop_name TEXT NOT NULL,
                premium_type TEXT NOT NULL CHECK(premium_type IN ('percentage','per_area','fixed')),
                rate REAL NOT NULL CHECK(rate>=0),
                area_unit TEXT NOT NULL DEFAULT 'Ropani',
                cap REAL CHECK(cap IS NULL OR cap>=0),
                subsidy_rule_id INTEGER REFERENCES subsidy_rules(id),
                starts_on TEXT NOT NULL,
                ends_on TEXT,
                is_active INTEGER NOT NULL DEFAULT 1,
                created_by INTEGER REFERENCES farmers(id),
                seed_key TEXT UNIQUE,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                CHECK(ends_on IS NULL OR ends_on>=starts_on)
            )""")
            conn.execute("""INSERT INTO insurance_products__new(
                id,provider_id,name,crop_name,premium_type,rate,area_unit,cap,
                subsidy_rule_id,starts_on,ends_on,is_active,created_by,seed_key,created_at
            ) SELECT id,provider_id,name,crop_name,premium_type,rate,area_unit,cap,
                subsidy_rule_id,starts_on,ends_on,is_active,created_by,seed_key,created_at
                FROM insurance_products""")
            conn.execute("DROP TABLE insurance_products")
            conn.execute("ALTER TABLE insurance_products__new RENAME TO insurance_products")
            conn.execute("CREATE INDEX IF NOT EXISTS ix_insurance_products_current ON insurance_products(is_active,crop_name,starts_on,ends_on)")

        _seed_demo_insurance_product(conn)

        # Every checkout record here is a nonfinancial demonstration attempt.
        conn.executescript("""
            CREATE TABLE IF NOT EXISTS demo_payment_records (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                payment_reference TEXT NOT NULL UNIQUE,
                receipt_reference TEXT UNIQUE,
                attempt_id TEXT NOT NULL UNIQUE,
                application_id INTEGER NOT NULL REFERENCES applications(id),
                farmer_id INTEGER NOT NULL REFERENCES farmers(id),
                amount REAL NOT NULL CHECK(amount >= 0),
                currency TEXT NOT NULL DEFAULT 'NPR',
                payment_mode TEXT NOT NULL DEFAULT 'DEMO_SIMULATION'
                    CHECK(payment_mode = 'DEMO_SIMULATION'),
                status TEXT NOT NULL CHECK(status IN ('SUCCESS','FAILED','CANCELLED')),
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                confirmed_at TEXT
            );
            CREATE INDEX IF NOT EXISTS ix_demo_payments_app
                ON demo_payment_records(application_id, id);
            CREATE UNIQUE INDEX IF NOT EXISTS uq_demo_payment_success_app
                ON demo_payment_records(application_id) WHERE status='SUCCESS';
            CREATE TABLE IF NOT EXISTS demo_payment_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                payment_id INTEGER NOT NULL REFERENCES demo_payment_records(id),
                event_type TEXT NOT NULL,
                details TEXT,
                actor_id INTEGER NOT NULL REFERENCES farmers(id),
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE INDEX IF NOT EXISTS ix_demo_payment_events_payment
                ON demo_payment_events(payment_id, id);
        """)

        conn.executescript("""
            CREATE TABLE IF NOT EXISTS demo_policies (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                policy_reference TEXT NOT NULL UNIQUE,
                application_id INTEGER NOT NULL UNIQUE REFERENCES applications(id),
                application_reference TEXT NOT NULL,
                farmer_id INTEGER NOT NULL REFERENCES farmers(id),
                farmer_name TEXT NOT NULL,
                farmer_phone TEXT,
                farmer_address TEXT,
                provider_name TEXT NOT NULL,
                crop_name TEXT NOT NULL,
                crop_variety TEXT,
                province TEXT,
                district TEXT,
                municipality TEXT,
                ward TEXT,
                location TEXT,
                land_area REAL NOT NULL,
                area_unit TEXT NOT NULL,
                insured_value REAL NOT NULL,
                premium REAL NOT NULL,
                subsidy REAL NOT NULL,
                farmer_contribution REAL NOT NULL,
                premium_details_json TEXT NOT NULL,
                payment_reference TEXT NOT NULL UNIQUE,
                payment_amount REAL NOT NULL,
                payment_confirmed_at TEXT NOT NULL,
                coverage_start_date TEXT NOT NULL,
                coverage_end_date TEXT NOT NULL,
                policy_status TEXT NOT NULL DEFAULT 'ACTIVE_DEMO'
                    CHECK(policy_status IN ('ACTIVE_DEMO','EXPIRED_DEMO','CANCELLED_DEMO')),
                conditions_summary TEXT NOT NULL,
                issued_by INTEGER NOT NULL REFERENCES farmers(id),
                issued_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                cancelled_at TEXT,
                cancellation_reason TEXT,
                CHECK(coverage_end_date >= coverage_start_date)
            );
            CREATE INDEX IF NOT EXISTS ix_demo_policies_farmer
                ON demo_policies(farmer_id,policy_status,issued_at);
            CREATE TABLE IF NOT EXISTS demo_policy_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                policy_id INTEGER NOT NULL REFERENCES demo_policies(id),
                event_type TEXT NOT NULL,
                details TEXT,
                actor_id INTEGER NOT NULL REFERENCES farmers(id),
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE INDEX IF NOT EXISTS ix_demo_policy_events_policy
                ON demo_policy_events(policy_id,id);
        """)

        document_cols = {row["name"] for row in conn.execute("PRAGMA table_info(private_documents)")}
        if "category" not in document_cols:
            conn.execute("ALTER TABLE private_documents ADD COLUMN category TEXT")
        if "draft_id" not in document_cols:
            conn.execute("ALTER TABLE private_documents ADD COLUMN draft_id INTEGER REFERENCES application_drafts(id)")

        # Backfill legacy status into the new state machine without rewriting old status values.
        conn.execute("""
            UPDATE applications SET workflow_status = CASE status
                WHEN 'under_review' THEN 'UNDER_REVIEW'
                WHEN 'approved' THEN 'APPROVED_AWAITING_PAYMENT'
                WHEN 'rejected' THEN 'REJECTED'
                ELSE 'SUBMITTED' END
            WHERE workflow_status = 'SUBMITTED' AND status != 'pending'
        """)
        conn.execute("""
            INSERT INTO application_status_history(application_id,previous_status,new_status,actor_id,reason,created_at)
            SELECT a.id,NULL,a.workflow_status,a.farmer_id,'Migrated from legacy application status',COALESCE(a.created_at,CURRENT_TIMESTAMP)
            FROM applications a
            WHERE NOT EXISTS (SELECT 1 FROM application_status_history h WHERE h.application_id=a.id)
        """)

        foreign_key_issues = conn.execute("PRAGMA foreign_key_check").fetchall()
        if foreign_key_issues:
            raise sqlite3.IntegrityError(
                "Database migration found invalid foreign-key references: "
                f"{[tuple(row) for row in foreign_key_issues[:5]]}"
            )
