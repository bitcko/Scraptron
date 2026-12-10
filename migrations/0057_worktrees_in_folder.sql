-- Chats of a project whose repository is a folder on its owner's machine may get their worktrees in that
-- folder (`<folder>/.claude/worktrees/`, branches straight in its repository) instead of in a clone of
-- Scraptron's. Off by default: agents then share that repository's git data.
ALTER TABLE projects ADD COLUMN worktrees_in_folder BOOLEAN NOT NULL DEFAULT false;
