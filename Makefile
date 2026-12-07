# Scraptron: local development.
# Your own settings first (an older install keeps its database there).
-include .env
export DATABASE_URL ?= postgres://scraptron:scraptron@127.0.0.1:5445/scraptron

.PHONY: db dev api web build release serve test check landing worker-binaries linux-worker hosted-test one-step-test docs-shots docs-videos

db:            ## start Postgres (Docker, 127.0.0.1:5445)
	docker compose up -d --wait

dev: db        ## API on :4780 + Vite on :5173 (open http://localhost:5173)
	@trap 'kill 0' EXIT INT TERM; cargo run -q -- serve --dev & (cd web && npm run dev)

api: db        ## API only
	cargo run -- serve --dev

web:           ## web dev server only (needs the API running)
	cd web && npm run dev

build:         ## production web build + release binary
	cd web && npm run build
	cargo build --release

release:       ## one file with the web app inside (what people download): target/release/scraptron
	cd web && npm ci && npx vite build
	SCRAPTRON_EMBED_WEB=1 cargo build --release --locked

serve: db build  ## one process: API + built UI on http://localhost:4780
	./target/release/scraptron serve

test: db       ## Rust unit + API tests (on Postgres), web tests
	cargo test -- --test-threads=3
	cd web && npm test
	cd landing && npm test

check:         ## clippy (no warnings), web typecheck and lint (no warnings)
	cargo clippy --all-targets -- -D warnings
	cd web && npm run typecheck && npm run lint

landing:       ## the landing page (Next.js, rendered on the server) on http://localhost:3000
	cd landing && npm run dev

worker-binaries: ## scraptron for workers into dist/workers/: Macs, Linux (needs Docker), Windows (needs mingw-w64)
	mkdir -p dist/workers
	cargo build --release
	cp target/release/scraptron dist/workers/scraptron-$$(uname -s)-$$(uname -m)
	@if rustup target list --installed 2>/dev/null | grep -q x86_64-apple-darwin; then \
	  cargo build --release --target x86_64-apple-darwin && cp target/x86_64-apple-darwin/release/scraptron dist/workers/scraptron-Darwin-x86_64; \
	else echo "(for Intel Macs too: rustup target add x86_64-apple-darwin, then run this again)"; fi
	@if docker info >/dev/null 2>&1; then \
	  for arch in $(LINUX_ARCHS); do $(MAKE) --no-print-directory linux-worker ARCH=$$arch || exit 1; done; \
	else echo "(for Linux workers: start Docker, then run this again)"; fi
	@if rustup target list --installed 2>/dev/null | grep -q x86_64-pc-windows-gnu && command -v x86_64-w64-mingw32-gcc >/dev/null; then \
	  cargo build --release --target x86_64-pc-windows-gnu && cp target/x86_64-pc-windows-gnu/release/scraptron.exe dist/workers/scraptron-Windows-x86_64.exe; \
	else echo "(for Windows workers: rustup target add x86_64-pc-windows-gnu; brew install mingw-w64)"; fi
	ls -l dist/workers

# Linux builds are static (musl), so one file runs on any distribution. x86_64 is emulated on Apple silicon (slower).
LINUX_ARCHS ?= aarch64 x86_64

linux-worker: ## one Linux worker build in Docker: make linux-worker ARCH=aarch64 (or x86_64)
	docker run --rm --platform linux/$(if $(filter aarch64,$(ARCH)),arm64,amd64) \
	  -v "$(CURDIR)":/src -v scraptron-cargo-$(ARCH):/usr/local/cargo/registry \
	  -e CARGO_TARGET_DIR=/src/target/linux-$(ARCH) -w /src rust:1-alpine \
	  sh -c 'apk add -q musl-dev && cargo build --release --locked'
	mkdir -p dist/workers
	cp target/linux-$(ARCH)/release/scraptron dist/workers/scraptron-Linux-$(ARCH)

one-step-test: ## the one-step install in a clean container (needs Docker and a Linux build with the web app inside)
	docker run --rm --platform linux/arm64 -v "$(CURDIR)":/src -v scraptron-cargo-aarch64:/usr/local/cargo/registry \
	  -e CARGO_TARGET_DIR=/src/target/linux-aarch64 -e SCRAPTRON_EMBED_WEB=1 -w /src rust:1-alpine \
	  sh -c 'apk add -q musl-dev && cargo build --release --locked'
	scripts/one-step-test.sh

hosted-test: db ## hosted mode on this Mac, for a test: http://127.0.0.1:4795, no local worker
	SCRAPTRON_PUBLIC_URL=http://127.0.0.1:4795 SCRAPTRON_PORT=4795 cargo run -- serve

DOCS ?= docs
DOCS_PORT ?= 4797
docs-shots: ## the docs' screenshots from a seeded throwaway server (see scripts/docs-media/README.md)
	node scripts/docs-media/shots.mjs $(DOCS) $(DOCS_PORT)

docs-videos: ## the docs' demo videos, with real agents (see scripts/docs-media/README.md)
	node scripts/docs-media/record.mjs $(DOCS) $(DOCS_PORT) hero
	node scripts/docs-media/record.mjs $(DOCS) $(DOCS_PORT) sprint-flow
	node scripts/docs-media/record.mjs $(DOCS) $(DOCS_PORT) board --width 1680 --height 946
	node scripts/docs-media/record.mjs $(DOCS) $(DOCS_PORT) second-machine
