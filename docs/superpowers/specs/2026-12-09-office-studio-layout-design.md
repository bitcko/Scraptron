# Office as a studio app: design

Approved by the owner on 2026-12-09 (short design, small change).

## Why

The office's single top bar holds everything (title, project picker, five room buttons, search, "show everyone else",
a long hint, Sci-fi, Tasks, Assign work). It wraps, reads as clutter and makes the 3D scene feel secondary. The owner
wants it clearer and simpler, with the actions in a sidebar tool rail, the way a studio desktop app (Blender, Unity,
Figma) lays out its tools around a canvas.

## Goals

- A slim top bar: what you look at (title), which project, and Find.
- A vertical **tool rail** on the left with icon buttons and hover labels: Navigator, Tasks, Find, Assign work, then the
  view toggles Sci-fi and Show everyone else (the last only on a project).
- One **left panel** at a time, opened from the rail and docked (the scene shrinks beside it):
  - **Navigator**: places (Solar system, Command deck with the manager, each team room with its agents and their
    state dots, Lounge). Replaces the room buttons.
  - **Tasks**: the board that floated over the scene before.
- The **inspector** (agent's Tasks and Chat, or the manager's chat) docks on the right instead of covering the scene.
- A **status bar** at the bottom: working count, where the camera is, and the controls hint.

## Non-goals

- No change to the 3D scene, the server or the data.
- No new dependency (hover labels are CSS).

## Approaches

1. **Docked studio layout (picked):** rail, docked panels and inspector in the page's flow; the canvas resizes (the
   scene already follows its host with a ResizeObserver).
2. Floating panels over a full-screen canvas: keeps the scene large but panels keep covering it, which is what makes
   today's view feel busy.
3. Only tidy the top bar (group into menus): least work, but not the studio feel asked for.

## Left to the builder

- Which panel is open is remembered on the browser (`office.panel`); Navigator is open the first time.
- On phones the docked panels become overlays; the phone note stays.
- "Assign work" lives in the rail only (accent colored), not twice.
