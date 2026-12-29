-- Agents may run commands and apps, a browser and phones on their worker (routes/machine.rs, worker/machine).
-- On by default on a person's own machine, off for everyone it is shared with until its owner says so.
ALTER TABLE workers ADD COLUMN allow_machine BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE worker_shares ADD COLUMN allow_machine BOOLEAN NOT NULL DEFAULT false;
-- An app in an iOS Simulator runs outside the guard that keeps agents from the person's files, so agents may
-- install their own there only when the machine's owner turns it on, and only for the owner's own chats.
ALTER TABLE workers ADD COLUMN allow_simulator_apps BOOLEAN NOT NULL DEFAULT false;

-- Pictures agents took of a page or a phone, shown in their chat and gone with it.
CREATE TABLE session_pictures (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    mime TEXT NOT NULL,
    data BYTEA NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX session_pictures_session_idx ON session_pictures (session_id, created_at);
