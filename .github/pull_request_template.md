## What and why

<!-- What this changes, and the problem it solves. Link the issue: "Closes #…". -->

## How it was checked

<!-- The tests you added, and what you tried by hand (a throwaway server, a real agent, screenshots for UI changes). -->

## Checklist

- [ ] Title in Conventional Commits form (`feat: …`, `fix: …`).
- [ ] Tests for what it adds or fixes.
- [ ] `cargo clippy --all-targets -- -D warnings`, `cargo test`, and in `web/`: `npx tsc -b --noEmit`, `npm run lint`, `npx vitest run` pass.
- [ ] README (what people can do) and HANDOFF (what was built, how it was checked) updated, if it changes behaviour.
- [ ] No secrets, tokens or personal data in the code, tests or screenshots.
