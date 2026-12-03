"""Create Cloudflare Pages secret input locally without echoing any secrets."""
import base64
import hashlib
import hmac
import json
import re
import secrets
import unicodedata
from getpass import getpass
from pathlib import Path

FILE = Path(__file__).resolve().parents[1] / ".secrets.local.json"

def tag(key, purpose, text):
    return hmac.new(key, (purpose + "|" + text).encode(), hashlib.sha256).hexdigest()

def main():
    previous = json.loads(FILE.read_text()) if FILE.exists() else {}
    key = base64.b64decode(previous["ROSTER_KEY"]) if previous else secrets.token_bytes(32)
    program = getpass("Amion program key (Enter to reuse existing): ").strip() or previous.get("AMION_PROGRAM_KEY")
    if not program:
        raise SystemExit("A program key is required.")
    roster = json.loads(previous.get("RESIDENT_HASHES", "{}"))
    while True:
        username = getpass("E*Value username (Enter to finish): ").strip().lower()
        if not username:
            break
        account = tag(key, "login", username)
        name = getpass("Amion roster name (Enter to remove this account): ").strip()
        if name:
            normalized = re.sub("[^a-zA-Z0-9]", "", unicodedata.normalize("NFKD", name)).lower()
            if not normalized:
                raise SystemExit("An Amion name with letters or digits is required.")
            roster[account] = tag(key, "amion", normalized)
        else:
            roster.pop(account, None)
    output = dict(AMION_PROGRAM_KEY=program, ROSTER_KEY=base64.b64encode(key).decode(),
                  RESIDENT_HASHES=json.dumps(roster, separators=(",", ":")))
    FILE.write_text(json.dumps(output,indent=2)+"\n",encoding="utf-8")
    print(f"Prepared private Pages secrets for {len(roster)} residents in {FILE.name}.")

if __name__ == "__main__":
    main()
