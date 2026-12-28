/**
 * The detail pages behind the header's links (Security, Install, Self-hosted, Enterprise): one simple layout, filled
 * from this data. The board and your tools are parts of How it works (`HOW_PARTS`), in the same shape. Every line is taken from the README and checked against the code.
 */

export interface DetailItem {
  title: string
  text: string
  /** A command or address to show (and copy) under the text. */
  code?: string
}

export interface DetailSection {
  title: string
  intro?: string
  items: readonly DetailItem[]
}

export interface DetailPage {
  path: string
  eyebrow: string
  title: string
  lead: string
  /** The `<title>` and the share card's description. */
  metaTitle: string
  metaDescription: string
  sections: readonly DetailSection[]
  /** The question at the end of the page, when it isn't the usual "want to see it running?". */
  closing?: { title: string; text: string; actions?: readonly { href: string; label: string }[] }
}

const BOARD: DetailPage = {
  path: '/how-it-works#board',
  eyebrow: 'Board and planning',
  title: 'Plan like a real team.',
  lead: 'A backlog of stories, a Kanban board that starts and reviews work as you move cards, and three assistants that help you plan: the CEO Manager, the Product Owner and the Scrum Master.',
  metaTitle: 'Board and planning: Kanban, stories and sprints in Scraptron',
  metaDescription: 'A Kanban board that starts and reviews agents’ work, a backlog of stories, sprints and retrospectives, and assistants on the tool you pick.',
  sections: [
    {
      title: 'The board',
      items: [
        { title: 'Moves do what the column means', text: 'Onto Running starts the task, or queues it when no machine has room. Review to Done accepts it. Review to Running asks what should change and sends it back.' },
        { title: 'Limits keep the crew focused', text: 'Set the most cards in Running and Review. A full column shows its count in red and refuses more; tasks wait in the queue meanwhile.' },
        { title: 'Drag any way you like', text: 'With a mouse, a finger, or the keyboard. On a phone the board shows one column at a time, and you swipe between them.' },
        { title: 'Rows, filters and a list', text: 'Group by story, agent or priority. Filters stay in the address, so a filtered board can be bookmarked. Board or List shows the same cards.' },
      ],
    },
    {
      title: 'Backlog and stories',
      items: [
        { title: 'Epics, stories, tasks and subtasks', text: 'Give work "done when" criteria and points. A story is done once everything under it is finished.' },
        { title: 'Order', text: 'A task can wait for others: it shows what it waits for, and starts on its own when they finish.' },
        { title: 'GitHub issues', text: 'Import issues with your own gh sign-in, as they are or refined into stories. Finished work can comment on its issue and close it.' },
        { title: 'Schedules', text: 'Queue a task every day, weekday or week, or get a stand-up summary of what was done, what runs and what is blocked.' },
      ],
    },
    {
      title: 'Three assistants',
      intro: 'Each runs on the tool you pick (Claude Code, Codex or Gemini CLI) with a model from a list, and has Scraptron’s tools only: no files, no shell. Nothing they propose starts until you approve it.',
      items: [
        { title: 'CEO Manager', text: 'Plans a goal as tasks, each with an agent, follows the work, and reports back in its chat.' },
        { title: 'Product Owner', text: 'Turns an idea or GitHub issues into user stories with "done when" criteria, points and subtasks.' },
        { title: 'Scrum Master', text: 'Proposes sprints from the backlog and your machines’ room, and runs a retrospective with the agents when a sprint closes.' },
      ],
    },
  ],
}

const TOOLS: DetailPage = {
  path: '/how-it-works#tools',
  eyebrow: 'Your tools',
  title: 'Bring your tools, and take Scraptron into your apps.',
  lead: 'Give agents your MCP servers and skills, use Scraptron from the agent apps you already have, and talk to agents instead of typing.',
  metaTitle: 'Your tools: MCP servers, skills and your own agent apps with Scraptron',
  metaDescription: 'Keep MCP servers and skills once and give them to agents; connect Claude Code, Codex, Gemini CLI, Claude Desktop, Cursor or VS Code to Scraptron.',
  sections: [
    {
      title: 'MCP servers and skills',
      items: [
        { title: 'Keep them once', text: 'Add an MCP server (a program or an https:// address) or a skill, and give it to agents, teams or projects. It goes with your own chats on Claude Code, Codex or Gemini CLI.' },
        { title: 'Keys stay sealed', text: 'Environment variables and headers are kept encrypted and shown by name only, never again in full.' },
        { title: 'Only yours', text: 'Teammates’ chats on the same project use their own. On a machine someone shared with you, they run only when its owner allows it.' },
        { title: 'Skills with versions', text: 'Write a skill or bring in a SKILL.md. Each save is a new version, and a change reaches an agent at its next message.' },
      ],
    },
    {
      title: 'Scraptron in your own agent apps',
      intro: 'Your own app can see your projects, board and agents, add and move tasks, start or read chats, and ask the CEO Manager, as you.',
      items: [
        { title: 'Make an access token', text: 'In Settings → Security, under Access tokens for your apps. Read only can look; Read and write can also add and move work. It is shown once, and you can revoke it any time.' },
        { title: 'Connect the app', text: 'Works with Claude Code, Codex, Gemini CLI, Claude Desktop, Cursor and VS Code. It keeps the token in one file only you can read; the app’s settings name the file, never the token.', code: 'scraptron connect claude' },
        { title: 'Apps that connect to an address', text: 'Use this address with the header Authorization: Bearer and your token.', code: 'http://127.0.0.1:4780/api/mcp' },
      ],
    },
    {
      title: 'In every chat',
      items: [
        { title: 'Talk instead of typing', text: 'Speech to text runs on one of your own machines when it has whisper.cpp or Whisper; otherwise your browser’s speech service, and the chat says which.' },
        { title: 'Hear replies', text: 'Turn on Read replies aloud, and your browser reads each new reply.' },
        { title: 'Send files', text: 'Attach files and pictures to a message to an agent: up to 20 MB each and 10 at a time.' },
        { title: 'Agents work together', text: 'They ask teammates for help, keep notes between chats, and you can queue messages while they work.' },
      ],
    },
  ],
}

const SECURITY: DetailPage = {
  path: '/security',
  eyebrow: 'Security',
  title: 'Your code and keys stay on your machines.',
  lead: 'Agents get only what they need, secrets never touch a command line, and every person sees only what they were let into.',
  metaTitle: 'Security in Scraptron: agents, secrets, roles and sharing',
  metaDescription: 'How Scraptron keeps agents to what they need, keeps tokens and passwords off command lines, and lets you share people and machines with roles and limits.',
  sections: [
    {
      title: 'Agents',
      items: [
        { title: 'Only what they need', text: 'Agents never inherit the server’s environment, and on macOS a sandbox keeps them from its secrets, program, settings and database.' },
        { title: 'Output is untrusted', text: 'Replies render as text, never as HTML, and pictures from the web load only after you click.' },
        { title: 'Permission modes', text: 'Ask, Plan only, Accept edits or Auto. The mode that runs nothing unchecked is never offered.' },
        { title: 'Good to know', text: 'Linux and Windows workers have no sandbox yet: run the worker as a user of its own there.' },
      ],
    },
    {
      title: 'Secrets and sign-in',
      items: [
        { title: 'Never on a command line', text: 'Tokens and passwords never go on a command line, in a URL or in a log. Only hashes are stored: SHA-256 for tokens, Argon2id for passwords.' },
        { title: 'Two-factor sign-in', text: 'Standard authenticator codes, with ten recovery codes for a lost phone.' },
        { title: 'A database that listens only here', text: 'Scraptron’s own Postgres answers on 127.0.0.1 with a password only you can read, and agents can’t reach it.' },
      ],
    },
    {
      title: 'People and machines',
      items: [
        { title: 'Roles per project', text: 'Viewer sees, editor also chats and adds tasks, manager also approves plans and invites people. Or invite someone into your whole workspace with one role.' },
        { title: 'Admins manage accounts, not contents', text: 'They don’t see anyone’s projects, chats or agents unless they are invited, like anyone else.' },
        { title: 'Share a machine with limits', text: 'Pick the tools, the most an agent may do, the projects, how many sessions at once, and turns or hours a month. Git and the person’s own MCP servers stay off unless you allow them.' },
        { title: 'Take it back any time', text: 'Revoking a share, or taking something away from it, stops their sessions on that machine.' },
      ],
    },
  ],
}

const INSTALL: DetailPage = {
  path: '/install',
  eyebrow: 'Install',
  title: 'Start in one line.',
  lead: 'The installer downloads one file (the server, the web app and this machine’s worker), installs Postgres if the machine has none, and starts it. Then open localhost:4780 and create the owner account.',
  metaTitle: 'Install Scraptron in one line on macOS, Linux or Windows',
  metaDescription: 'One line installs Scraptron with its own database and starts it. Add more machines as workers, see what each one needs, and back it all up to one file.',
  sections: [
    {
      title: 'Install',
      items: [
        { title: 'macOS and Linux', text: 'In Terminal.', code: 'curl -fsSL https://github.com/bitcko/Scraptron/releases/latest/download/install.sh | sh' },
        { title: 'Windows', text: 'In PowerShell.', code: 'irm https://github.com/bitcko/Scraptron/releases/latest/download/install.ps1 | iex' },
        { title: 'From the source', text: 'Needs Docker, Rust and Node 22. Then open localhost:5173.', code: 'cp .env.example .env && (cd web && npm ci) && make dev' },
      ],
    },
    {
      title: 'What agents need',
      intro: 'Each machine that runs agents needs git and at least one of these, signed in. Settings → Workers shows what is missing, with the command for that machine.',
      items: [
        { title: 'Codex', text: 'Then sign in with codex login.', code: 'npm i -g @openai/codex' },
        { title: 'Gemini CLI', text: 'Then run gemini once to sign in.', code: 'npm i -g @google/gemini-cli' },
        { title: 'Claude Code', text: 'Install it with its own installer, and sign in.' },
        { title: 'A local model', text: 'Ollama or LM Studio on the machine, with a model that can use tools.', code: 'ollama pull qwen3:8b' },
      ],
    },
    {
      title: 'More machines, and your data',
      items: [
        { title: 'Add a machine', text: 'Settings → Workers: turn on Other machines, then Add a machine. You get a token, shown once, and an install line to paste on the other machine.' },
        { title: 'Back up', text: 'Turn on daily backups in the app, or write everything to one file yourself.', code: 'scraptron backup --out scraptron.backup' },
        { title: 'Restore', text: 'Stop the server first. Without --replace it refuses a database that already has accounts.', code: 'scraptron restore scraptron.backup --replace' },
      ],
    },
  ],
}

/**
 * The direction chosen on 2026-12-06 (docs/APPROACH.md): an open core anyone can run, and paid private installs,
 * support and custom work for organizations. The licences are in the repository (LICENSING.md); the rest is a plan.
 */
const SELF_HOSTED: DetailPage = {
  path: '/self-hosted',
  eyebrow: 'Self-hosted',
  title: 'Run it inside your own network.',
  lead: 'Scraptron is meant to run where your code already lives: on your own machines and servers, with your own logins, for a team of people who review the work before it lands. The plan is an open core anyone can run, and paid private installs, support and custom work for organizations.',
  metaTitle: 'Self-hosted Scraptron: open core, private installs for teams',
  metaDescription: 'Run AI coding agents inside your own network: many machines, many people, review before merge. An open core, with private installs and support for teams.',
  sections: [
    {
      title: 'Why self-hosted',
      items: [
        { title: 'Your server, your data, your machines', text: 'The server, the database and every agent run on machines you own, with the logins already on them. Code goes only to the model provider you pick, or nowhere with a local model.' },
        { title: 'Many machines, many people', text: 'Add your Macs, Linux boxes and Windows PCs as workers. Invite people with roles, and share machines within limits.' },
        { title: 'A person stays in the loop', text: 'Plans wait for your approval, and finished work goes to review by you or a reviewer agent before it merges.' },
        { title: 'Works where cloud tools can’t', text: 'On a private network, behind a firewall, or with local models in Ollama or LM Studio when no code may go out.' },
      ],
    },
    {
      title: 'The plan',
      intro: 'The licences are in the repository. The rest is the direction, not a promise yet: the project is in early access, and outside contributions wait for a contributor agreement.',
      items: [
        { title: 'An open core', text: 'The worker, the tools agents use and the installers under Apache-2.0. The server and web app under AGPL-3.0, with a commercial licence for those who need one.' },
        { title: 'One version for everyone', text: 'No private forks per customer. Custom work goes back into Scraptron, or into a module for organizations.' },
        { title: 'Free to run yourself', text: 'Install it in one line on your own machine, or on one server for a team.' },
      ],
    },
    {
      title: 'For organizations',
      intro: 'The Enterprise page has the details: what exists today, the services, and what is planned.',
      items: [
        { title: 'Private install', text: 'Set up on your servers or in your cloud account, on a private network, or with no internet at all using local models.' },
        { title: 'Support', text: 'Help with updates, backups, workers and agents, from the people who build it.' },
        { title: 'Custom work', text: 'Connect your git host, sign-in, ticket system or models, and shape the workflow around your team.' },
        { title: 'Commercial licence', text: 'The server and web app for organizations that can’t accept the AGPL’s terms.' },
      ],
    },
  ],
  closing: { title: 'Thinking of running it for your team?', text: 'Tell us about your machines, your network and your people. We’ll show it running and say plainly what would work today.' },
}

/**
 * For organizations (docs/APPROACH.md): what exists today, the services, and the
 * enterprise features that are planned. Planned items stay under "On the roadmap" until they are built.
 */
const ENTERPRISE: DetailPage = {
  path: '/enterprise',
  eyebrow: 'Enterprise',
  title: 'AI coding agents inside your own network.',
  lead: 'Run Claude Code, Codex, Gemini CLI or local models across the machines your organization owns, for many people with roles, and nothing merges without a review. We install it with you, support it, and shape it around your team.',
  metaTitle: 'Scraptron for organizations: private installs and support',
  metaDescription: 'Self-hosted AI coding agents for organizations: private and air-gapped installs, roles, review before merge, local models, support and custom work.',
  sections: [
    {
      title: 'What you get today',
      items: [
        { title: 'Your servers, your machines', text: 'One server on your network or cloud account, and workers on your Macs, Linux machines and Windows PCs. Workers connect out to the server, over wss:// when it is hosted: no open ports, no VPN.' },
        { title: 'People and roles', text: 'Viewer, editor or manager per project, or for a whole workspace. Machines are shared with limits on tools, permission modes, projects and monthly hours.' },
        { title: 'Review before merge', text: 'Plans wait for approval. Finished work goes to a person or a reviewer agent, then merges or opens a pull request.' },
        { title: 'Local models', text: 'Agents can run on Ollama or LM Studio on your own hardware, so no code leaves the network.' },
        { title: 'Security built in', text: 'Two-factor sign-in, tokens stored only as hashes, agents that never inherit the server’s secrets, and a sandbox for agents on macOS.' },
        { title: 'Backups', text: 'Daily backups, and everything in one file you can restore on another server.' },
      ],
    },
    {
      title: 'Services',
      items: [
        { title: 'Private install', text: 'Set up with you on your servers or cloud account, on a private network, or air-gapped with local models.' },
        { title: 'Support', text: 'Updates, backups, workers and agents, with response times agreed in the contract.' },
        { title: 'Custom adapters', text: 'Your git host (GitLab, Gitea or an internal one), your ticket system, your model gateway.' },
        { title: 'Training', text: 'For the people who will plan with agents and review their work.' },
      ],
    },
    {
      title: 'On the roadmap',
      intro: 'Built as organizations ask for them. Tell us which you need first.',
      items: [
        { title: 'Single sign-on', text: 'OIDC first (Entra ID, Okta, Google Workspace, Keycloak), SAML and SCIM later.' },
        { title: 'Audit log export', text: 'Every tool call, approval, merge and sign-in, append-only, as JSON or syslog.' },
        { title: 'Policies on the worker', text: 'Allowed tools, modes, commands, repositories and models, enforced by the machine itself.' },
        { title: 'An air-gapped bundle', text: 'Binaries, the database and a local-model guide in one package, with no outbound calls.' },
        { title: 'Long-term support releases', text: 'A supported version with an upgrade policy, and a support bundle of logs and versions without secrets.' },
      ],
    },
    {
      title: 'Licences and accounts',
      items: [
        { title: 'Open source', text: 'The server and web app under AGPL-3.0, the worker, agent tools and installers under Apache-2.0.' },
        { title: 'Commercial licence', text: 'The server and web app under ordinary commercial terms, for organizations that can’t accept the AGPL.' },
        { title: 'One version for everyone', text: 'Custom work goes back into Scraptron or its enterprise module, never into a private fork.' },
        { title: 'Your model accounts', text: 'Agents use your organization’s API keys or Team and Enterprise plans, not one person’s subscription shared around.' },
      ],
    },
  ],
  closing: {
    title: 'Talk to us about your organization.',
    text: 'Tell us about your machines, your network and your people. There’s no price list: every install is scoped with you.',
    actions: [
      { href: '/contact?reason=install', label: 'Plan a private install' },
      { href: '/contact?reason=demo', label: 'Ask for a demo' },
    ],
  },
}

export const DETAIL_PAGES: readonly DetailPage[] = [SECURITY, INSTALL, SELF_HOSTED, ENTERPRISE]

/** The board and your tools: sections of How it works, after the flow (their paths are its anchors). */
export const HOW_PARTS: readonly DetailPage[] = [BOARD, TOOLS]

export const detailPage = (path: string): DetailPage => {
  const p = DETAIL_PAGES.find((d) => d.path === path)
  if (!p) throw new Error(`No detail page at ${path}`)
  return p
}
