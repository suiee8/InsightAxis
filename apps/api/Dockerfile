# syntax=docker/dockerfile:1.7
# InsightAxis API. Build context: repository root.
FROM cgr.dev/chainguard/wolfi-base@sha256:0832f44406b8c9adac5783a829e2cae1daa7a7f32f56e61135f13151995385fc AS base
RUN apk add --no-cache python-3.13 libstdc++ libgomp
FROM base AS build
COPY --from=ghcr.io/astral-sh/uv@sha256:96f40d3904aad8d0bd010539001d36c8e2188b981e1334471a90c4a1d93bb490 /uv /uvx /bin/
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    PYTHONUNBUFFERED=1 \
    UV_HTTP_TIMEOUT=300
WORKDIR /app

# Dependencies first (cached layer), then the project itself.
COPY apps/api/pyproject.toml apps/api/uv.lock apps/api/README.md apps/api/.python-version ./
RUN uv sync --frozen --no-dev --no-install-project
COPY apps/api/src ./src
RUN uv sync --frozen --no-dev --no-editable

FROM base AS runtime
WORKDIR /app
COPY --from=build /app/.venv /app/.venv
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
ENV HOME=/tmp
RUN mkdir -p /data /secrets && chown 10001:10001 /data /secrets
USER 10001:10001
ENV PATH="/app/.venv/bin:$PATH" \
    IA_ENV=docker
EXPOSE 8000
HEALTHCHECK --interval=10s --timeout=4s --start-period=10s --retries=6 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=3).status == 200 else 1)"
CMD ["uvicorn", "insightaxis_api.main:app", "--no-access-log", "--no-proxy-headers", "--ws-max-size", "4096", "--ws-max-queue", "16", "--host", "0.0.0.0", "--port", "8000"]
