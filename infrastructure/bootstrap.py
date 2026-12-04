"""Explicit operator command to provision only a dedicated hackathon organization."""

import argparse
import re
from backend.store import Firestore
from backend.seed import seed


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--project", required=True)
    p.add_argument("--org", required=True)
    p.add_argument("--clerk-uid", required=True)
    p.add_argument("--manager-uid", required=True)
    p.add_argument("--apply", required=True, action="store_true")
    a = p.parse_args()
    if (
        not re.fullmatch(r"hackathon-[a-z0-9-]{1,50}", a.org)
        or a.clerk_uid == a.manager_uid
    ):
        p.error("Use a dedicated hackathon-* org and two distinct test accounts.")
    import firebase_admin
    from firebase_admin import auth

    firebase_admin.initialize_app(options={"projectId": a.project})
    assignments = []
    for uid, role in [(a.clerk_uid, "clerk"), (a.manager_uid, "manager")]:
        claims = auth.get_user(uid).custom_claims or {}
        if claims.get("org", a.org) != a.org or claims.get("role", role) != role:
            raise ValueError(
                "Existing account belongs to a different organization or role."
            )
        assignments.append((uid, {**claims, "role": role, "org": a.org}))
    db = Firestore(a.project)
    db.run(a.org, seed)
    for uid, claims in assignments:
        auth.set_custom_user_claims(uid, claims)
        db.run(a.org, lambda t: t.put("users", dict(id=uid, role=claims["role"])))
    print(
        "Fictional catalog and role assignments ready. Sign in again to refresh claims."
    )


if __name__ == "__main__":
    main()
