-- Two-factor sign-in, password resets, people in teams, agents' roles in teams.

-- TOTP (authenticator app). The secret is stored encrypted (see src/secret.rs); recovery codes as SHA-256.
ALTER TABLE users ADD COLUMN totp_secret TEXT;
ALTER TABLE users ADD COLUMN totp_enabled_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN recovery_codes TEXT[] NOT NULL DEFAULT '{}';
-- The last 30-second step a code was accepted for (a code works once).
ALTER TABLE users ADD COLUMN totp_last_step BIGINT NOT NULL DEFAULT 0;

-- "Forgot password" requests (shown to admins) and reset links (a hash of the secret only).
CREATE TABLE password_resets (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- NULL: requested by the person, waiting for an admin to make the link.
    token_hash  TEXT UNIQUE,
    created_by  UUID REFERENCES users (id) ON DELETE SET NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at  TIMESTAMPTZ,
    used_at     TIMESTAMPTZ
);
CREATE INDEX password_resets_user_idx ON password_resets (user_id);

-- People in a team. A team on a project gives its people their team role there.
CREATE TABLE team_people (
    team_id    UUID NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
    user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    role       TEXT NOT NULL DEFAULT 'editor' CHECK (role IN ('viewer', 'editor', 'manager')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (team_id, user_id)
);
CREATE INDEX team_people_user_idx ON team_people (user_id);

-- What an agent does in a team (e.g. "Lead", "Reviewer"); free text, empty by default.
ALTER TABLE team_members ADD COLUMN role TEXT NOT NULL DEFAULT '';
