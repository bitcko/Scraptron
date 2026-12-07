-- Agents that run on a model server on the worker (Ollama, LM Studio) instead of the tool's own account.
-- `model` then names the local model.
ALTER TABLE agents ADD COLUMN local_server TEXT NOT NULL DEFAULT '' CHECK (local_server IN ('', 'ollama', 'lmstudio'));
