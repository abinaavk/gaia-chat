"""Password setup is a terminal action, never a public web endpoint."""
import getpass
import os
import sqlite3
import sys
from pathlib import Path
from werkzeug.security import generate_password_hash


def data_dir():
    p = Path(os.environ.get("GAIA_DATA", Path(__file__).parent / "data"))
    p.mkdir(parents=True, exist_ok=True, mode=0o700)
    return p


def set_password():
    from app import create_app
    app = create_app()
    pw = getpass.getpass("New Gaia Chat password (12+ characters): ")
    if len(pw) < 12:
        raise SystemExit("Use at least 12 characters.")
    if pw != getpass.getpass("Confirm password: "):
        raise SystemExit("Passwords do not match.")
    with sqlite3.connect(app.config["DB"]) as db:
        db.execute("INSERT OR REPLACE INTO settings(key,value) VALUES('password',?)", (generate_password_hash(pw),))
        # Rotating this value invalidates every old signed session immediately.
        import secrets
        db.execute("INSERT OR REPLACE INTO settings(key,value) VALUES('auth_version',?)", (secrets.token_hex(16),))
    print("Password saved. Start with: python app.py")


if __name__ == "__main__":
    if sys.argv[1:] != ["set-password"]:
        raise SystemExit("Usage: python auth.py set-password")
    set_password()
