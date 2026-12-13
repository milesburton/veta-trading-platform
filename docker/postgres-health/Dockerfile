FROM python:3.12-alpine@sha256:bc21b0346f531d55bcf3759f1f03df668fa0f0ba6bb1f5fa50f395f9dd680ea7
RUN apk add --no-cache postgresql-client
COPY scripts/postgres-health.py /scripts/postgres-health.py
