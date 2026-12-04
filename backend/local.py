"""Loopback-only local entry point. Run from the repository root."""

import argparse
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "action", choices=["serve", "seed", "reset"], nargs="?", default="serve"
    )
    parser.add_argument("--dev-auth", action="store_true", required=True)
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()
    env = ROOT / "backend" / ".env"
    if env.exists():
        for line in env.read_text(encoding="utf-8-sig").splitlines():
            if line.strip() and not line.lstrip().startswith("#"):
                key, value = line.strip().split("=", 1)
                os.environ.setdefault(key, value)
    if (
        os.getenv("K_SERVICE")
        or os.getenv("APP_ENV", "local") != "local"
        or os.getenv("STORAGE", "sqlite") != "sqlite"
    ):
        parser.error("Local commands require local SQLite development mode.")
    os.environ.update(APP_ENV="local", DEV_AUTH="1", STORAGE="sqlite")
    if args.action == "reset":
        path = ROOT / ".data" / "local.sqlite"
        if Path(os.environ.get("SQLITE_PATH", path)).resolve() != path.resolve():
            parser.error("Reset is limited to the default local development database.")
        import sqlite3
        from .store import TABLES

        if path.exists():
            with sqlite3.connect(path) as db:
                for table in TABLES:
                    db.execute(
                        f"DELETE FROM {table} WHERE org=?",
                        (os.getenv("APP_ORG", "demo"),),
                    )
    from .main import app

    if args.action == "serve":
        import uvicorn

        uvicorn.run(
            app,
            host="127.0.0.1",
            port=args.port,
            proxy_headers=False,
            ws_max_size=16384,
            ws_max_queue=16,
            access_log=False,
        )
    else:
        print("Local development data ready.")


if __name__ == "__main__":
    main()
