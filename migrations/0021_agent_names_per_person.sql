-- Agent names are unique per person, not on the whole server: friends may each have a "backend-dev".
-- Tools that take a name prefer the person's own agent, and accept the agent's id when names collide.
ALTER TABLE agents DROP CONSTRAINT agents_name_key;
CREATE UNIQUE INDEX agents_name_per_owner ON agents (owner_id, name) NULLS NOT DISTINCT;
