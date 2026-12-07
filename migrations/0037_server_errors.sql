-- Server errors for admins: when, which request (method and path, tokens taken out), and what failed.
-- Never bodies, headers or query strings. The newest 500 are kept.
CREATE TABLE server_errors (
    id BIGSERIAL PRIMARY KEY,
    at TIMESTAMPTZ NOT NULL DEFAULT now(),
    method TEXT NOT NULL,
    path TEXT NOT NULL,
    status INT NOT NULL,
    message TEXT NOT NULL
);
