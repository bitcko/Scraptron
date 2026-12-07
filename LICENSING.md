# Licensing

Scraptron uses two open source licences, chosen so that the code running on people's own machines is as open as possible, and nobody can offer the server as a closed hosted service. The reasons are in [docs/APPROACH.md](docs/APPROACH.md).

| Part | Licence | Files |
| --- | --- | --- |
| **Server and web app** | [AGPL-3.0-only](LICENSE) | Everything not listed below, including `src/` (except the files below), `web/`, `migrations/` and `deploy/` |
| **Worker, agent tools, protocol, installers** | [Apache-2.0](LICENSE-APACHE) | `src/worker/`, `src/mcp.rs`, `src/protocol.rs`, `src/install.sh`, `src/install.ps1`, `scripts/install.sh`, `scripts/install.ps1` |
| **Landing page** | [Apache-2.0](LICENSE-APACHE) | `landing/` |

Files under Apache-2.0 carry the line `SPDX-License-Identifier: Apache-2.0` at the top (except in `landing/`, which is Apache-2.0 as a whole). The `scraptron` binary is built from both, so the binary as a whole is under AGPL-3.0-only; Apache-2.0 code may be included in an AGPL work.

## What this means for you

- **Using it** as it is, on your own machines or your company's: allowed, with no obligations beyond keeping the notices.
- **Changing it** for your own use: allowed.
- **Letting others use a changed version over a network** (colleagues on your server, or a hosted Scraptron for anyone): allowed, but under AGPL-3.0 you must offer those users the source code of your changed server and web app.
- **The worker, the agent tools and the installers** can be used, changed and included in other software, closed or open, under Apache-2.0.

## A commercial licence

Organizations that can't accept the AGPL's terms can ask for the server and web app under a commercial licence: use the landing page's Contact form with the reason "Plan a private install" (`/contact?reason=install`).

## Contributions

Selling a commercial licence needs the right to relicense contributions, so outside contributions will need a Contributor Licence Agreement (CLA). The CLA is not set up yet: until it is, outside pull requests can't be merged.

## Names and logos

The licences cover the code, not the name "Scraptron" or its logo. A changed version that others use should have a different name.

## Third-party code

Dependencies keep their own licences (Rust crates, npm packages); none of them conflict with AGPL-3.0 or Apache-2.0 (checked 2026-12-06, see [docs/research/open-source-enterprise-plan.md](docs/research/open-source-enterprise-plan.md), A2).
