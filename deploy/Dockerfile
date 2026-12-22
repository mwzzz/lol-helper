# Multi-stage Dockerfile for lol-helper (web + server with Node 24 built-in SQLite)
FROM node:24-alpine AS web-builder
WORKDIR /app

COPY shared ./shared
COPY web/package*.json ./web/
RUN npm --prefix web install

COPY web ./web
RUN npm --prefix web run build

FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV HOST=0.0.0.0

COPY shared ./shared
COPY server/package*.json ./server/
RUN npm --prefix server install --omit=dev

COPY server ./server
COPY --from=web-builder /app/web/dist ./web/dist

RUN mkdir -p /app/data
VOLUME ["/app/data"]

EXPOSE 3000
CMD ["node", "server/src/index.mjs"]
