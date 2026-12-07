-- The Kanban board: a card's place in its column (a rank, so moving one card never rewrites the others),
-- labels and a due date on tasks, and per-project limits on how many cards a column may hold.
ALTER TABLE tasks ADD COLUMN position DOUBLE PRECISION NOT NULL DEFAULT 0;
UPDATE tasks t SET position = o.n * 1000
FROM (SELECT id, row_number() OVER (PARTITION BY project_id, status
        ORDER BY CASE priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END, created_at DESC) AS n FROM tasks) o
WHERE o.id = t.id;
CREATE INDEX tasks_board_idx ON tasks (project_id, status, position);
ALTER TABLE tasks ADD COLUMN labels TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE tasks ADD COLUMN due_at TIMESTAMPTZ;
-- {"running": 3, "review": 5}: a full column refuses new cards, and the scheduler waits.
ALTER TABLE projects ADD COLUMN wip_limits JSONB NOT NULL DEFAULT '{}';
