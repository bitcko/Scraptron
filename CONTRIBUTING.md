# Contributing to Scraptron

Thanks for helping. This page says how a change gets in, what it needs, and what you agree to when you send one.

## How a change gets in

1. **Talk first for anything big.** Open an issue (bug or idea) before a large change, a new dependency or a new screen, so nobody builds something that won't be merged.
2. **Fork and branch.** You can't push to this repository: fork it, make a branch, and open a pull request against `main`.
3. **Sign the CLA once.** On your first pull request a bot asks you to sign the [Contributor License Agreement](CLA.md) with one comment. A pull request can't be merged before that.
4. **Run the checks yourself.** The repository has no CI: run the checks under "What a pull request needs" on your machine before you open the pull request, and say in it that they pass. A maintainer runs them again before merging.
5. **Review.** A maintainer reviews every pull request; only maintainers merge. Expect questions and requests: they are about the code, not about you.

## What a pull request needs

- **One change per pull request,** with a title in [Conventional Commits](https://www.conventionalcommits.org) form (`feat: …`, `fix: …`, `docs: …`) and a description that says what changed and why.
- **Tests** for what it adds or fixes: an API test in `tests/api.rs` for a server feature, a vitest test for a web feature, a unit test next to pure logic.
- **The checks pass on your machine:**

  ```bash
  make db
  ```

  ```bash
  cargo build && cargo clippy --all-targets -- -D warnings && cargo test -- --test-threads=3
  ```

  ```bash
  cd web && npx tsc -b --noEmit && npm run lint && npx vitest run && npx vite build
  ```

  When `landing/` changed, also `npm run typecheck`, `npm test` and `npm run build` there.
- **Docs:** `README.md` when people can do something new, and an entry in `HANDOFF.md` (what was built, where, how it was checked).
- **The project's rules.** [AGENTS.md](AGENTS.md) is the guide for people and coding agents alike: the security rules (access checks, no secrets on command lines, input validation), the layers, and the words used. [docs/CODEMAP.md](docs/CODEMAP.md) explains the main flows.

## Using coding agents

You may write your change with Claude Code, Codex or another agent; this repository is set up for that (`AGENTS.md`, `CLAUDE.md`, `.claude/skills/`). You are still the author: read what the agent wrote, run the checks, and answer for it in review.

## Security problems

Don't open a public issue for a vulnerability. See [SECURITY.md](SECURITY.md).

## Licences

The server and web app are under AGPL-3.0, the worker, `scraptron mcp`, the protocol, the installers and the landing page under Apache-2.0 ([LICENSING.md](LICENSING.md)). Your contribution is published under the licence of the files it changes. The CLA also lets the project offer Scraptron under a commercial licence to organizations that can't use AGPL; that is what pays for the work on the open core.

## Conduct

Be kind and specific. See the [Code of Conduct](CODE_OF_CONDUCT.md).
