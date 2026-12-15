"""Interactively create the first administrator account."""
from getpass import getpass
import sqlite3

from .auth.security import hash_password, normalize_phone
from .database import get_connection, init_db


def main() -> None:
    init_db()
    account_type = input("Create (1) administrator, (2) insurance officer, or (3) field inspector? ").strip()
    roles = {"1": "admin", "2": "insurance_officer", "3": "inspector"}
    if account_type not in roles:
        raise SystemExit("Choose 1, 2, or 3.")
    role = roles[account_type]
    name = input("Account holder name: ").strip()
    phone = normalize_phone(input("Account holder phone number: "))
    if len(phone) < 7 or len(phone) > 15:
        raise SystemExit("Enter a valid phone number (7 to 15 digits).")
    password = getpass("Account password (at least 12 characters): ")
    confirmation = getpass("Confirm password: ")
    if len(password) < 12:
        raise SystemExit("Use a password with at least 12 characters.")
    if password != confirmation:
        raise SystemExit("Passwords do not match.")
    if len(name) < 2:
        raise SystemExit("Enter an administrator name.")

    try:
        with get_connection() as conn:
            existing = conn.execute(
                "SELECT COUNT(*) FROM farmers WHERE role = 'admin'"
            ).fetchone()[0]
            if role == "admin" and existing:
                raise SystemExit(
                    "An administrator already exists. Ask an existing admin "
                    "to manage authorized accounts."
                )
            conn.execute(
                """
                INSERT INTO farmers
                    (full_name, phone, address, password_hash, role,
                     is_active, verification_status)
                VALUES (?, ?, 'Insurance Administration', ?, ?, 1, 'verified')
                """,
                (name, phone, hash_password(password), role),
            )
    except sqlite3.IntegrityError as error:
        raise SystemExit("That phone number is already registered.") from error

    print(f"{role.replace('_', ' ').title()} account created.")
    print("Sign in using the phone number provided.")


if __name__ == "__main__":
    main()
