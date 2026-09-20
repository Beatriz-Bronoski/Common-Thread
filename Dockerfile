FROM node:22-bookworm-slim AS relay
WORKDIR /app/a2
COPY a2/package*.json ./
RUN npm ci --omit=dev
COPY a2/src ./src
FROM python:3.12-slim-bookworm
COPY --from=relay /usr/local/bin/node /usr/local/bin/node
COPY --from=relay /app/a2 /app/a2
WORKDIR /app/backend
COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY backend .
ENV PORT=8000
EXPOSE 8000
CMD ["python", "-m", "engine"]
