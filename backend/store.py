"""Organization-scoped document transactions with staged writes on both adapters."""

import json
import sqlite3
from contextlib import closing
from pathlib import Path

TABLES = (
    "organizations",
    "users",
    "customers",
    "products",
    "inventory",
    "order_drafts",
    "approvals",
    "orders",
    "operation_requests",
    "audit_events",
)


class Unit:
    def __init__(self, read, scan):
        self.read, self.scan = read, scan
        self.writes = {}

    def get(self, table, key):
        if (table, key) in self.writes:
            return self.writes[table, key]
        return self.read(table, key)

    def all(self, table):
        rows = {r["id"]: r for r in self.scan(table)}
        rows.update({k: v for (t, k), v in self.writes.items() if t == table})
        return list(rows.values())

    def put(self, table, row):
        self.writes[table, row["id"]] = row
        return row


class SQLite:
    def __init__(self, path):
        self.path = str(path)
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(self.path)) as db:
            db.execute("PRAGMA journal_mode=WAL")
            for table in TABLES:
                db.execute(
                    f"CREATE TABLE IF NOT EXISTS {table} (org TEXT,id TEXT,data TEXT, PRIMARY KEY(org,id))"
                )
            db.commit()

    def run(self, org, work):
        with closing(sqlite3.connect(self.path, timeout=10)) as db, db:
            db.execute("BEGIN IMMEDIATE")

            def read(table, key):
                row = db.execute(
                    f"SELECT data FROM {table} WHERE org=? AND id=?", (org, key)
                ).fetchone()
                return json.loads(row[0]) if row else None

            def scan(table):
                return [
                    json.loads(r[0])
                    for r in db.execute(f"SELECT data FROM {table} WHERE org=?", (org,))
                ]

            unit = Unit(read, scan)
            result = work(unit)
            for (table, key), row in unit.writes.items():
                db.execute(
                    f"INSERT OR REPLACE INTO {table} VALUES (?,?,?)",
                    (org, key, json.dumps(row)),
                )
            return result


class Firestore:
    def __init__(self, project):
        from google.cloud import firestore

        self.db = firestore.Client(project=project)
        self.transactional = firestore.transactional

    def run(self, org, work):
        root = self.db.collection("distributors").document(org)

        @self.transactional
        def run_transaction(tx):
            def read(table, key):
                return (
                    root.collection(table).document(key).get(transaction=tx).to_dict()
                )

            def scan(table):
                return [
                    r.to_dict() for r in root.collection(table).stream(transaction=tx)
                ]

            unit = Unit(read, scan)
            result = work(unit)
            for (table, key), row in unit.writes.items():
                tx.set(root.collection(table).document(key), row)
            return result

        return run_transaction(self.db.transaction())
