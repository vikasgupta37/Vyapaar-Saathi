FROM node:22.18.0-alpine AS web
WORKDIR /build
COPY frontend/package*.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 APP_ENV=cloud DEV_AUTH=0 STORAGE=firestore PORT=8080
WORKDIR /app
COPY backend/*requirements.txt backend/
RUN pip install --no-cache-dir -r backend/cloud-requirements.txt
COPY backend/ backend/
COPY --from=web /build/dist frontend/dist
RUN useradd --system --uid 10001 saathi
USER saathi
CMD ["sh","-c","exec python -m uvicorn backend.main:app --host 0.0.0.0 --port \"$PORT\" --workers 1 --ws-max-size 16384 --ws-max-queue 16 --no-access-log"]

