-- Git access on a shared worker: only where its owner allows it. Pre-approved git can start other
-- programs, so it is more than the share's permission mode says.
ALTER TABLE worker_shares ADD COLUMN allow_git BOOLEAN NOT NULL DEFAULT false;
