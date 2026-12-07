-- Every person gets their own CEO Manager (an agent with kind = 'manager', owned by them),
-- instead of one manager for the whole server whose settings only admins changed.
DROP INDEX agents_one_manager;

-- The one manager each person has. Ownerless managers (before the owner account exists) are left alone.
CREATE UNIQUE INDEX agents_manager_per_person ON agents (owner_id) WHERE kind = 'manager';

-- The existing manager stays with the person who owns it (the owner account adopted it at setup).
-- Everyone else gets a copy of it, with the same name shown, model and extra instructions.
INSERT INTO agents (name, display_name, kind, role, description, instructions, custom_instructions, model, color, avatar, permission_mode, owner_id)
SELECT 'manager-' || replace(u.id::text, '-', ''), m.display_name, 'manager', m.role, m.description, m.instructions,
       m.custom_instructions, m.model, m.color, m.avatar, m.permission_mode, u.id
FROM users u
CROSS JOIN (SELECT * FROM agents WHERE kind = 'manager' ORDER BY created_at LIMIT 1) m
WHERE NOT EXISTS (SELECT 1 FROM agents a WHERE a.kind = 'manager' AND a.owner_id = u.id);

-- Each person's manager chats and the manager's notes about them move to their own manager.
UPDATE sessions s SET agent_id = mine.id
FROM agents old, agents mine
WHERE s.agent_id = old.id AND old.kind = 'manager'
  AND mine.kind = 'manager' AND mine.owner_id = s.user_id AND mine.id <> old.id;

UPDATE memories n SET agent_id = mine.id
FROM agents old, agents mine
WHERE n.agent_id = old.id AND old.kind = 'manager'
  AND mine.kind = 'manager' AND mine.owner_id = n.user_id AND mine.id <> old.id;

-- Messages between the manager and agents follow the chat they came from or went to.
UPDATE agent_messages m SET from_agent = s.agent_id
FROM sessions s, agents old
WHERE m.from_session = s.id AND m.from_agent = old.id AND old.kind = 'manager' AND m.from_agent <> s.agent_id;

UPDATE agent_messages m SET to_agent = s.agent_id
FROM sessions s, agents old
WHERE m.to_session = s.id AND m.to_agent = old.id AND old.kind = 'manager' AND m.to_agent <> s.agent_id;

UPDATE notifications n SET agent_id = mine.id
FROM agents old, agents mine
WHERE n.agent_id = old.id AND old.kind = 'manager'
  AND mine.kind = 'manager' AND mine.owner_id = n.user_id AND mine.id <> old.id;
