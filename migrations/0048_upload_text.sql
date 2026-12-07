-- The text the server read out of an attached file (PDF, Word, …), kept after the first read so assistants
-- without file tools (CEO Manager, Product Owner, Scrum Master) can read it again cheaply with read_file.
ALTER TABLE chat_uploads ADD COLUMN text TEXT;
