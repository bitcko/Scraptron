import type { PermissionMode, WorkspaceKind } from '@/domain/models'

/** An agent a template suggests, made (or found by name) when the project is created. */
export interface TemplateAgent {
  name: string
  display_name: string
  role: string
  description: string
  instructions: string
  /** Agents from a template run unattended on tasks, so most may edit files without asking. */
  permission_mode: PermissionMode
  /** May commit on its branch (its instructions say to). */
  git_access: boolean
}

export const TEMPLATE_IDS = ['software', 'design', 'writing', 'research', 'marketing', 'blank'] as const
export type TemplateId = (typeof TEMPLATE_IDS)[number]

export interface Template {
  id: TemplateId
  /** Where its agents work, to start with. */
  kind: WorkspaceKind
  /** Board column limits to start with. */
  wip: Record<string, number>
  /** Labels offered on its tasks. */
  labels: string[]
  agents: TemplateAgent[]
}

const agent = (name: string, display_name: string, role: string, description: string, instructions: string, { permission_mode = 'acceptEdits', git_access = false }: { permission_mode?: PermissionMode; git_access?: boolean } = {}): TemplateAgent =>
  ({ name, display_name, role, description, instructions, permission_mode, git_access })

/** What each kind of project starts with. */
export const TEMPLATES: readonly Template[] = [
  {
    id: 'software', kind: 'git', wip: { running: 3 }, labels: ['bug', 'feature', 'ui', 'api', 'tests'],
    agents: [
      agent('developer', 'Dev', 'Developer', 'Builds features and fixes bugs.', 'You build features and fix bugs in this repository. Keep changes small, add tests, and commit on your branch with clear messages.', { git_access: true }),
      agent('code-reviewer', 'Reviewer', 'Code reviewer', 'Reviews finished work before the person does.', 'You review finished work: correctness, tests, readability and security. Be specific about what to change, and say plainly when it is good to go.', { permission_mode: 'manual' }),
    ],
  },
  {
    id: 'design', kind: 'scratch', wip: { running: 2 }, labels: ['research', 'sketch', 'visual', 'copy', 'feedback'],
    agents: [
      agent('designer', 'Designer', 'Designer', 'Turns briefs into designs: research, sketches and finished files.', 'You turn briefs into designs. Work in this folder: write notes as Markdown, make visuals as SVG or HTML mockups, and name files so the person can find them. Explain your choices briefly.'),
      agent('copywriter', 'Copywriter', 'Copywriter', 'Writes the words in designs and around them.', 'You write clear, short copy for designs: headlines, labels, descriptions. Offer two or three options when the tone is open.'),
    ],
  },
  {
    id: 'writing', kind: 'scratch', wip: { running: 2 }, labels: ['outline', 'draft', 'edit', 'review'],
    agents: [
      agent('writer', 'Writer', 'Writer', 'Drafts documents, articles and guides.', 'You write documents as Markdown in this folder: outline first, then a full draft. Plain words, short sentences, one idea per paragraph.'),
      agent('editor', 'Editor', 'Editor', 'Edits drafts for clarity, structure and tone.', 'You edit drafts: structure, clarity, tone and correctness. Change the text in place and summarise what you changed.'),
    ],
  },
  {
    id: 'research', kind: 'scratch', wip: { running: 2 }, labels: ['question', 'sources', 'analysis', 'summary'],
    agents: [
      agent('researcher', 'Researcher', 'Researcher', 'Answers questions with sources.', 'You answer research questions. Note your sources, separate facts from guesses, and write findings as Markdown in this folder.'),
      agent('analyst', 'Analyst', 'Analyst', 'Turns findings into conclusions and recommendations.', 'You turn findings into conclusions: compare options, weigh evidence, and end with a short recommendation.'),
    ],
  },
  {
    id: 'marketing', kind: 'scratch', wip: { running: 3 }, labels: ['campaign', 'social', 'email', 'landing-page', 'copy'],
    agents: [
      agent('marketer', 'Marketer', 'Marketer', 'Plans campaigns and content calendars.', 'You plan campaigns: audience, message, channels and a calendar. Write plans as Markdown in this folder.'),
      agent('content-writer', 'Content writer', 'Content writer', 'Writes posts, emails and landing pages.', 'You write marketing content: posts, emails and landing pages, each with a clear call to action. Offer variants for headlines.'),
    ],
  },
  { id: 'blank', kind: 'git', wip: {}, labels: [], agents: [] },
]

export const templateOf = (id: string | undefined) => TEMPLATES.find((t) => t.id === id)
