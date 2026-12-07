-- Notifications on people's own machines: which kinds each person wants there, and whether a machine shows them.
ALTER TABLE users ADD COLUMN device_kinds TEXT[] NOT NULL DEFAULT '{question,task_done,task_failed,plan,task_overdue,cap_reached}';
ALTER TABLE workers ADD COLUMN notify BOOLEAN NOT NULL DEFAULT true;
-- A card past its due date is told once; moving the date tells again.
ALTER TABLE tasks ADD COLUMN overdue_told_at TIMESTAMPTZ;
