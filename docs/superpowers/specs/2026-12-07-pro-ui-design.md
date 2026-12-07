# A calmer, more professional Scraptron UI

## Why

Scraptron should read as a precise engineering tool, like orca.dev, without losing its own identity. Today it reads more like a consumer app: 14px text, large radii, soft purple pills, saturated Tailwind badge colours, system font, and no glance view of what is running.

## Goals

- Keep the brand: purple accent, navy, teal "working", light and dark, the logo, the 3D office and the orbital scene. The contrast test keeps passing.
- One set of design tokens shared by the web app and the landing site.
- Denser, quieter chrome: Inter, 13–13.5px UI text, hairline borders, small radii, shadows only on floating things, colour only for status.
- Metadata (branch, model, cost, time, ids) in small dimmed monospace.
- A live tree in the sidebar: machine → project → chat, with status, task, model and elapsed time.
- Every page of the web app and the landing site restyled to match.

## Non-goals

- No new features beyond the tree (⌘K search is a later option).
- No new npm dependency: Inter ships as font files.
- No change to the brand colours themselves.

## Approaches

1. **Shared tokens file + restyle the UI kit first (chosen).** One `web/src/ui/tokens.css`, imported by the web app and the landing (which already imports from `web/` through `@office`). Restyling atoms, molecules and the page header carries most pages; then each page is checked and adjusted.
2. Restyle page by page with no shared file. Faster to start, but the two apps keep drifting and every page repeats choices.
3. Adopt a component library (shadcn/Radix themes). A new dependency and a rewrite of the UI kit for no gain over the kit we have.

## Phases

0. Shared tokens and the Inter font.
1. Shared web components: Button, Input, Badge, Card, menus, page header.
2. Sidebar density and the live tree.
3. Web app pages (work, company, setup, account, signed-out, shared states).
4. Landing site: flatter panels, smaller buttons, sticky slim nav, an app frame with feature tabs on the home page, docs, footer.
5. Before/after screenshots in both themes, tests, README and HANDOFF.

## Decisions

- Tree grouping: machine → project → chat (Claude's call; each chat is a worktree on one machine). Project → agent is the alternative if the owner prefers.
- Light theme values stay; dark theme values stay. Only borders move to a colour mix of the text colour.
