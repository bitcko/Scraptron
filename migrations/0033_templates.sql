-- What kind of project it is, from the template it started from (software, design, writing, research,
-- marketing, blank, or '' for projects from before): the Product Owner writes its stories to fit.
ALTER TABLE projects ADD COLUMN template TEXT NOT NULL DEFAULT '' CHECK (template IN ('', 'software', 'design', 'writing', 'research', 'marketing', 'blank'));
