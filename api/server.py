"""Vercel ASGI entrypoint. Serve public configuration until cloud setup is complete."""
import os

from fastapi import FastAPI
from fastapi.responses import JSONResponse

if os.getenv("DEV_AUTH") == "1" or os.getenv("APP_ENV") == "local":
    raise RuntimeError("Local demo identities are restricted to the local launcher.")

def create_app():
    if all(os.getenv(key) for key in ("GOOGLE_CLOUD_PROJECT", "FIREBASE_WEB_KEY", "APP_ORIGINS")):
        from backend.main import app as configured
        return configured
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

    @app.get("/api/config")
    def config():
        return {"local": False, "voice": False, "firebaseKey": "", "setupRequired": True}

    @app.get("/health")
    def health():
        return {"status": "up"}

    @app.get("/ready")
    def ready():
        return JSONResponse({"ready": False, "reason": "cloud_configuration_required"}, 503)

    return app


app = create_app()
