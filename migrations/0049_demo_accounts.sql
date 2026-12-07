-- Demo server (SCRAPTRON_DEMO_DAYS): accounts that close on their own. When `expires_at` passes, the
-- account can no longer sign in, and the scheduler deletes it with everything it made.
ALTER TABLE users ADD COLUMN expires_at TIMESTAMPTZ;
-- When the "your demo ends tomorrow" email went out (sent once).
ALTER TABLE users ADD COLUMN expiry_warned_at TIMESTAMPTZ;
CREATE INDEX users_expires_idx ON users (expires_at) WHERE expires_at IS NOT NULL;
