-- What visitors wrote in the website's contact form (`POST /api/contact`), kept for the admins to answer.
-- On a demo server an admin makes a demo account from one. Deleted 90 days after it came in.
CREATE TABLE contact_requests (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name         TEXT NOT NULL,
    email        TEXT NOT NULL,
    organization TEXT NOT NULL DEFAULT '',
    reason       TEXT NOT NULL,
    message      TEXT NOT NULL,
    status       TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'approved', 'declined')),
    handled_by   UUID REFERENCES users(id) ON DELETE SET NULL,
    handled_at   TIMESTAMPTZ,
    -- The demo account made from it; NULL again once that account closes and is deleted.
    user_id      UUID REFERENCES users(id) ON DELETE SET NULL,
    -- When that account closes (kept after it is deleted, so the list can say it ended).
    account_ends TIMESTAMPTZ,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX contact_requests_created_idx ON contact_requests (created_at DESC);
