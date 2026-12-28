# Scraptron's approach: open core, private installs for organizations

Status: decided by the owner on 2026-12-06. The licences are in the repository ([LICENSING.md](../LICENSING.md)); the CLA, `CONTRIBUTING.md` and the steps to a public repository are in place, and the repository is public since 2026-12-07. The rest of section 5 is not done yet.

## 1. In one paragraph

Scraptron runs AI coding agents (Claude Code, Codex, Gemini CLI, Antigravity CLI, local models) on machines you own, for a team of people who plan, approve and review the work before it merges. The plan is an **open core** anyone can install and run, and **paid work for organizations**: private installs (on their servers, in their cloud account, on a private network or with no internet), support, custom work and a commercial licence. A public hosted service (SaaS) is **not** the first goal.

## 2. Why this direction

A strategy review found:

- **The single-machine layer is being absorbed.** Running one agent in a worktree on one laptop is now built into Claude Code Desktop, the Codex app and GitHub's agent features. Competing there means competing with the platforms.
- **What is left, and what Scraptron already does well:**
  - **Self-hosted:** the server, the database and the agents run on your machines, with your logins.
  - **Many machines:** workers dial out to the server over `wss://`; no open ports, no VPN. Macs, Linux and Windows.
  - **Many people:** roles per project or per workspace, sharing a machine within limits (tools, modes, projects, hours).
  - **A person in the loop:** plans wait for approval, permission modes default to Accept edits (files in the agent's own worktree), `bypassPermissions` is never offered, and work goes to review before it merges.
- **Who needs exactly that:** organizations that may not send their code to someone else's agent platform, or that want agents inside their own network: regulated industries, agencies with client code, companies with private git hosts, teams with on-prem GPUs or local models.

## 3. What is offered

| | Who it's for | What they get | Price model |
| --- | --- | --- | --- |
| **Open core** | Individuals, small teams, contributors | Everything needed to run Scraptron on your own machines or one server | Free |
| **Private install** | Organizations | We set it up on their servers or cloud account, private network or air-gapped (local models), with their sign-in and git host | Fixed-price project |
| **Support** | Organizations running it | Updates, backups, worker and agent help, a response time | Yearly contract |
| **Custom work** | Organizations with special needs | Integrations (git host, SSO, ticket system, model gateway), workflow changes | Time and materials, or fixed price |
| **Commercial licence** | Organizations that can't accept copyleft | The server and web app under ordinary commercial terms | Yearly fee |

## 4. Licensing plan (licences done, see [LICENSING.md](../LICENSING.md))

| Part | Planned licence | Why |
| --- | --- | --- |
| Worker, `scraptron mcp`, the worker protocol, installers | **Apache-2.0** | They run on people's own machines and in their agent apps; the most open licence builds trust. To license the worker apart for real, split it into its own crate (`crates/worker`, `crates/protocol`). |
| Server and web app (`scraptron serve`, `web/`) | **AGPL-3.0** | Nobody can host it closed: whoever offers it as a service shares their changes. Organizations that can't accept that buy the commercial licence. |
| Landing page (`landing/`) | **Apache-2.0** | A website; nothing to protect in the code. The name and logo are protected by trademark instead. |
| Enterprise module (`ee/`, later) | Proprietary, commercial licence | SSO, audit export, worker-enforced policies, licence key: what organizations pay for. |

**Rules that follow from this:**

- **Dual licensing needs a CLA.** To sell a commercial licence for code others contributed, contributors must sign a Contributor Licence Agreement. A DCO (sign-off line) is **not** enough to relicense.
- **No per-customer forks.** Customer work goes upstream into the open core, or into an enterprise module that ships to every paying customer. One version to maintain.
- **Trademark.** The name and logo stay the owner's, so forks must rename.

## 5. What has to happen before this is real

1. ~~**Licences in the repository**~~ (done 2026-12-06): `LICENSE` (AGPL-3.0-only), `LICENSE-APACHE`, `NOTICE`, [LICENSING.md](../LICENSING.md), SPDX headers on the Apache-2.0 files and `license` fields in `Cargo.toml` and both `package.json`. Still to do: split the worker into its own crate if it should ship apart.
2. **CLA:** pick one (e.g. a CLA assistant on GitHub), and add `CONTRIBUTING.md`.
3. **Public repository:** done on 2026-12-07. Before it went public: secret scan of the whole history, remove internal notes that shouldn't be public, check the README and docs.
4. **Public downloads:** release binaries hosted (GitHub Releases), so the one-line install works for strangers.
5. **A hosted demo:** one small server (see `deploy/terraform/`) to show it running; not a product.
6. **A way to be contacted:** `SCRAPTRON_CONTACT_EMAIL` set on the landing page; the contact form has a "Plan a private install" reason.
7. **The enterprise checklist,** what organizations will ask for first:
   - single sign-on (OIDC / SAML) and SCIM;
   - an audit log export;
   - backups and restore tested on their infrastructure (already: `scraptron backup` / `restore`);
   - a sandbox for agents on Linux and Windows (macOS has one);
   - a security document: what runs where, what leaves the network, how tokens are stored (most of it exists in `src/AGENTS.md`).
8. **Documentation site** with screenshots (it had demo videos until 2026-12-11; see [DOCS-SITE-PLAN.md](DOCS-SITE-PLAN.md)).

## 6. What the landing page says now

- A **Self-hosted** page (`/self-hosted`): why self-hosted, the plan (marked "not a promise yet"), and what organizations can ask for.
- The **Status** page says "Early access": open source under AGPL-3.0 and Apache-2.0, what works today and what hasn't been tried yet, and links to the self-hosted page. The header note and the footer say the same; "a personal project" is gone.
- The **Contact** form has a "Private install or support" reason (`/contact?reason=install`).
- The home page's install chapter points teams to the self-hosted page.

Nothing on the site claims a licence, a price or a support promise that doesn't exist yet.

## 7. How we would know it works

- At least one organization asks for a private install or a demo through the contact form.
- People outside the friends group install it from public downloads and keep a worker online for more than a week.
- Outside contributions arrive with a signed CLA.
