# Making the repository public

Status: prepared on branch `chore/public-release` (2026-12-06). Nothing on GitHub has changed yet: every step under "On GitHub" is the owner's to do.

## The idea

The private repository `bitcko/Scraptron` keeps its full history, which holds private notes (the business plan, pricing thoughts, a competitor review). Instead of rewriting that history, the public repository starts from **one commit**: the files of a reviewed commit, made by `scripts/public-snapshot.sh`. From then on the public repository is where work happens.

## Done on this branch

- **Removed from the tree:** `docs/research/open-source-enterprise-plan.md` and `docs/research/scraptron-vs-paperclip.md` (private), the open questions on prices and the company in `docs/APPROACH.md`, and skills that weren't this project's (`apple-design`, `break-ui`, `review-animations`, `flutter-clean-architecture`, `consistent-mobile-ui`). They are still in the private repository's history.
- **Personal details:** the AWS profile name in `deploy/terraform` became `AWS_PROFILE` (default `default`); `CLAUDE.md` speaks of "a Scraptron you use for real" rather than the owner's own server. The author's name stays where it belongs: `NOTICE`, `LICENSE` headers and the CLA.
- **For contributors:** [CONTRIBUTING.md](../CONTRIBUTING.md), [CLA.md](../CLA.md) (a draft: have a lawyer read it), [SECURITY.md](../SECURITY.md), [CODE_OF_CONDUCT.md](../CODE_OF_CONDUCT.md), `.github/CODEOWNERS`, a pull request template and issue forms (bug, idea; security goes to private reporting), and a "Contributing" section in the README.
- **Checks:** the tree has no secrets by `scripts/public-snapshot.sh`'s patterns (provider keys, private keys, GitHub, Slack, Google and Scraptron tokens). Every commit's author email is the GitHub no-reply address.

## Before publishing (the owner)

1. **Licence:** AGPL-3.0 + Apache-2.0 with a commercial licence beside them (decided in [APPROACH.md](APPROACH.md)). Once a version is public under AGPL it stays available under AGPL.
2. **CLA:** have [CLA.md](../CLA.md) read by a lawyer; it names you as the one who may license contributions commercially.
3. **Read the snapshot** once (README, docs, `HANDOFF.md`) for anything you'd rather not publish.

## Making the snapshot (local, nothing is pushed)

```bash
scripts/public-snapshot.sh ../scraptron-public
```

It stops if a private file or something that looks like a secret is in the tree.

## On GitHub (the owner, in this order)

1. **Rename the private repository** to `bitcko/Scraptron-internal` (Settings → General). The install lines and the landing page link to `bitcko/Scraptron`, so the public one takes that name.
2. **Create `bitcko/Scraptron`** as a public repository, empty (no README, no licence: they are in the snapshot).
3. **Push the snapshot:** in `../scraptron-public`, add the remote and push `main`.
4. **Settings → General:** allow only squash merging (one commit per pull request), and "Automatically delete head branches".
5. **Settings → Rules → Rulesets** for `main`: require a pull request with 1 approval and review from Code Owners, block force pushes and deletion. Only you bypass.
6. **Settings → Actions → General:** "Require approval for all outside collaborators" (at least first-time contributors); workflow permissions read-only by default. The repository has no workflows (removed 2026-12-07), so this only matters if one is added later.
7. **Settings → Code security:** turn on private vulnerability reporting (SECURITY.md points to it), Dependabot alerts and security updates, secret scanning and push protection.
8. **CLA bot:** install [CLA Assistant](https://cla-assistant.io) on the repository with the text of `CLA.md` (a gist). It comments on each first pull request and blocks merging until the contributor signs.
9. **First release:** build every platform's `scraptron` with `make release`, named as in the README ("Making the files"), and attach them with `scripts/install.sh` and `scripts/install.ps1` to a `v0.1.0` release (`gh release create`), so `curl -fsSL https://github.com/bitcko/Scraptron/releases/latest/download/install.sh | sh` works for anyone.
10. **Landing page:** set `SCRAPTRON_CONTACT_EMAIL`, and check the links to the repository.

## Afterwards

- Work in the public repository; keep private notes in `Scraptron-internal` (or another private repository) only.
- New private notes never go in the public tree: business plans, prices, customers.
