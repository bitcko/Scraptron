# Scraptron server image (hosted mode). Workers are not in here: agents run on people's own machines.
# Build: docker build -t scraptron .

FROM node:22-bookworm-slim AS web
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM rust:1-bookworm AS server
WORKDIR /src
COPY Cargo.toml Cargo.lock build.rs ./
COPY src ./src
COPY migrations ./migrations
COPY tests ./tests
RUN cargo build --release --locked

FROM debian:bookworm-slim
# ca-certificates: TLS to the outside (none is needed today, but keeps the image usable for it).
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && apt-get clean \
 && useradd --system --home /data --uid 10001 scraptron && mkdir -p /data && chown scraptron /data
COPY --from=server /src/target/release/scraptron /usr/local/bin/scraptron
COPY --from=web /src/web/dist /app/web
USER scraptron
ENV SCRAPTRON_HOME=/data SCRAPTRON_WEB_DIR=/app/web SCRAPTRON_BIND=0.0.0.0 SCRAPTRON_PORT=4780 SCRAPTRON_WORKER_BINARIES=/data/worker-binaries
EXPOSE 4780
ENTRYPOINT ["/usr/local/bin/scraptron", "serve"]
