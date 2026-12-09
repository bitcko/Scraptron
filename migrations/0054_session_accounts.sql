-- The extra account a chat runs on (NULL: the tool's default login). Its history lives in that account's folder,
-- so a later turn goes on only while the project still picks the same one.
ALTER TABLE sessions ADD COLUMN account_id UUID REFERENCES worker_accounts (id) ON DELETE SET NULL;
