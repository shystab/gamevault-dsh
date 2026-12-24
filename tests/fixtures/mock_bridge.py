"""Synthetic stdio bridge for tests; never reads GameVault data or credentials."""
import json
import os
import sys

request = json.load(sys.stdin)
tool = request.get("tool")
arguments = request.get("arguments")
if tool != "vault_doctor" or arguments != {}:
    json.dump({"ok": False, "error": "mock bridge only accepts vault_doctor {}"}, sys.stdout)
    raise SystemExit(2)
if any(key.upper().endswith(("API_KEY", "TOKEN", "SECRET")) for key in os.environ):
    json.dump({"ok": False, "error": "sensitive environment reached mock bridge"}, sys.stdout)
    raise SystemExit(3)
json.dump({
    "ok": True,
    "result": {
        "status": "mock-ok",
        "root": os.environ.get("GAMEVAULT_ROOT"),
        "request": request,
        "credentialEnvironment": "absent",
    },
}, sys.stdout, ensure_ascii=False)
