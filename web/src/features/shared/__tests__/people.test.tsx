import { useState } from 'react'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { GatedApp } from '@/app/app'
import { LocalAgentRepository, LocalDb, LocalProjectRepository, LocalTaskRepository, LocalTeamRepository, type LocalWorkerRepository } from '@/data/repositories/scraptron-repositories.local'
import { LocalPeople, LocalPeopleRepository } from '@/data/repositories/people-repository.local'
import { SecurityScreen } from '@/features/people/security-screen'
import { TeamsScreen } from '@/features/teams/components/teams-screen'
import { usableWorkers, workerTools } from '@/domain/services'
import { AssignWizard } from '@/features/tasks/components/assign-wizard'
import { AgentMessageCard, CopyButton, QuestionCard, TodosCard, ToolStep } from '@/features/chat/components/rich-messages'
import { AgentTasks } from '@/features/office/components/agent-tasks'
import { Markdown } from '@/ui/markdown'
import { ProjectScreen } from '@/features/projects/components/project-screen'
import { ProjectsScreen } from '@/features/projects/components/projects-screen'
import { WorkersScreen } from '@/features/workers/workers-screen'
import { renderApp } from '@/test/render-app'
import { Route, Routes } from 'react-router-dom'
import { choose } from '@/test/choose'

describe('Signing in', () => {
  it('asks the first person to create the owner account, then opens the app', async () => {
    const user = userEvent.setup()
    renderApp(<GatedApp />, { people: LocalPeople.empty() })
    expect(await screen.findByRole('heading', { name: 'Create the owner account' })).toBeInTheDocument()
    await user.type(screen.getByLabelText('Email'), 'ceo@example.com')
    await user.type(screen.getByLabelText('Your name'), 'Baqer')
    await user.type(screen.getByLabelText('Password'), 'short')
    await user.type(screen.getByLabelText('Password again'), 'short')
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    expect(await screen.findByText('Use at least 10 characters.')).toBeInTheDocument()

    await user.clear(screen.getByLabelText('Password'))
    await user.type(screen.getByLabelText('Password'), 'a long password')
    await user.clear(screen.getByLabelText('Password again'))
    await user.type(screen.getByLabelText('Password again'), 'a long password')
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    expect(await screen.findByRole('button', { name: 'Account menu for Baqer' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /People/ })).toBeInTheDocument()
  })

  it('signs in, shows a wrong password, and signs out', async () => {
    const user = userEvent.setup()
    const people = new LocalPeople()
    people.me = null
    renderApp(<GatedApp />, { people })
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument()
    await user.type(screen.getByLabelText('Email'), 'ceo@example.com')
    await user.type(screen.getByLabelText('Password'), 'nope nope nope')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Wrong email or password.')

    await user.clear(screen.getByLabelText('Password'))
    await user.type(screen.getByLabelText('Password'), 'a long password')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await user.click(await screen.findByRole('button', { name: 'Account menu for Baqer' }))
    await user.click(screen.getByRole('menuitem', { name: 'Sign out' }))
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument()
  })

  it('accepts an invite by making an account', async () => {
    const user = userEvent.setup()
    const people = new LocalPeople()
    const { path } = people.invite('project', 'p1', 'bob@example.com', 'editor')
    people.me = null
    renderApp(<GatedApp />, { people, route: path })
    expect(await screen.findByText('Baqer invited you to the project p1 as Editor.')).toBeInTheDocument()
    expect(screen.getByLabelText('Email')).toHaveValue('bob@example.com')
    await user.type(screen.getByLabelText('Your name'), 'Bob')
    await user.type(screen.getByLabelText('Password'), 'bob long password')
    await user.type(screen.getByLabelText('Password again'), 'bob long password')
    await user.click(screen.getByRole('button', { name: 'Create account and accept' }))
    await waitFor(() => expect(people.users.find((u) => u.email === 'bob@example.com')?.name).toBe('Bob'))
    expect(people.me).not.toBeNull()
  })

  it('on a demo server, asks for an account by email and shows when it closes', async () => {
    const user = userEvent.setup()
    const people = new LocalPeople()
    people.demoDays = 7
    people.me = null
    renderApp(<GatedApp />, { people })
    await user.click(await screen.findByRole('link', { name: 'Try it free for 7 days' }))
    expect(await screen.findByRole('heading', { name: 'Try Scraptron' })).toBeInTheDocument()
    await user.type(screen.getByLabelText('Email'), 'Visitor@Example.com')
    await user.click(screen.getByRole('button', { name: 'Send me the link' }))
    expect(await screen.findByText('Check your email: the link to finish your account is on its way.')).toBeInTheDocument()
    expect(people.signups).toEqual(['visitor@example.com'])
  })

  it('shows a demo account when it closes', async () => {
    const people = new LocalPeople()
    people.users[0]!.expires_at = '2026-12-14T12:00:00Z'
    renderApp(<GatedApp />, { people })
    expect(await screen.findByText(/Demo account: it closes on/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Install Scraptron to keep your work' })).toHaveAttribute('href', 'https://scraptron.com/install')
  })

  it('says the reset link comes by email when the server sends email', async () => {
    const user = userEvent.setup()
    const people = new LocalPeople()
    people.demoDays = 7
    people.me = null
    renderApp(<GatedApp />, { people, route: '/forgot' })
    expect(await screen.findByText("Enter your account's email and we'll send you a link to choose a new password.")).toBeInTheDocument()
    await user.type(screen.getByLabelText('Email'), 'ceo@example.com')
    await user.click(screen.getByRole('button', { name: 'Ask for a reset link' }))
    expect(await screen.findByText(/Check your spam folder/)).toBeInTheDocument()
  })
})

describe('Sharing', () => {
  it('invites a project member and shows the link once', async () => {
    const user = userEvent.setup()
    const db = new LocalDb()
    const p = await new LocalProjectRepository(db).create({ name: 'MyApp' })
    if (!p.ok) throw new Error('setup')
    renderApp(
      <Routes>
        <Route path="/projects/:id" element={<ProjectScreen />} />
      </Routes>,
      { db, route: `/projects/${p.value.id}` },
    )
    expect(await screen.findByText('Only the owner so far.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^Invite$/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Invite someone to MyApp' })
    // A wrong address is caught in the form, before anything is sent.
    await user.type(within(dialog).getByLabelText('Email'), 'sara')
    await user.click(within(dialog).getByRole('button', { name: 'Make invite link' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Enter an email address like sara@example.com.')
    expect(within(dialog).getByLabelText('Email')).toHaveAttribute('aria-invalid', 'true')
    await user.type(within(dialog).getByLabelText('Email'), '@example.com')
    await choose(user, within(dialog).getByLabelText('Role'), 'viewer')
    expect(within(dialog).getByText('Sees the office, tasks and chats.')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Make invite link' }))
    expect(await within(dialog).findByText(/\/invite\/tok\d+$/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Done' }))
    expect(await screen.findByText('sara@example.com invited as Viewer')).toBeInTheDocument()
  })

  it('shares a worker with limits', async () => {
    const user = userEvent.setup()
    renderApp(<WorkersScreen />)
    await user.click(await screen.findByRole('button', { name: 'Share This Mac' }))
    const dialog = await screen.findByRole('dialog', { name: 'Share This Mac' })
    expect(within(dialog).getByText('Not shared with anyone.')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Share with someone' }))
    const git = within(dialog).getByRole('checkbox', { name: /Git and GitHub/ })
    expect(git).not.toBeChecked()
    await user.click(git)
    expect(git).toBeChecked()
    await user.type(within(dialog).getByLabelText('Email'), 'sara@example.com')
    await user.click(within(dialog).getByLabelText('Claude Code'))
    await user.click(within(dialog).getByLabelText('Codex'))
    await user.click(within(dialog).getByRole('button', { name: 'Make invite link' }))
    expect(await within(dialog).findByText('Pick at least one tool.')).toBeInTheDocument()
    await user.click(within(dialog).getByLabelText('Codex'))
    await choose(user, within(dialog).getByLabelText('Most allowed'), 'plan')
    await user.click(within(dialog).getByRole('button', { name: 'Make invite link' }))
    expect(await within(dialog).findByText(/\/invite\/tok\d+$/)).toBeInTheDocument()
  })
})

describe('Security', () => {
  it('turns on two-factor sign-in, then asks for a code at sign-in', async () => {
    const user = userEvent.setup()
    const people = new LocalPeople()
    renderApp(<SecurityScreen />, { people })
    await user.click(await screen.findByRole('button', { name: 'Turn on' }))
    let dialog = await screen.findByRole('dialog', { name: 'Turn on two-factor sign-in' })
    await user.type(within(dialog).getByLabelText('Password'), 'a long password')
    await user.click(within(dialog).getByRole('button', { name: 'Continue' }))
    expect(await within(dialog).findByRole('img', { name: 'QR code for your authenticator app' })).toBeInTheDocument()
    expect(within(dialog).getByText('JBSW Y3DP EHPK 3PXP')).toBeInTheDocument()
    await user.type(within(dialog).getByLabelText('Code from your app'), '12x3456')
    expect(within(dialog).getByLabelText('Code from your app')).toHaveValue('123456')
    await user.click(within(dialog).getByRole('button', { name: 'Turn on' }))
    dialog = await screen.findByRole('dialog', { name: 'Your recovery codes' })
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(10)
    await user.click(within(dialog).getByRole('button', { name: "I've saved them" }))
    expect(await screen.findByText('10 recovery codes left.')).toBeInTheDocument()
    expect(people.users[0]!.two_factor).toBe(true)
  })

  it('signs in with a code, or a recovery code', async () => {
    const user = userEvent.setup()
    const people = new LocalPeople()
    people.users[0]!.two_factor = true
    people.recovery.u1 = ['abcd-0000']
    people.me = null
    renderApp(<GatedApp />, { people })
    await user.type(await screen.findByLabelText('Email'), 'ceo@example.com')
    await user.type(screen.getByLabelText('Password'), 'a long password')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('heading', { name: 'Enter your code' })).toBeInTheDocument()
    await user.type(screen.getByLabelText('Code from your app'), '999999')
    await user.click(screen.getByRole('button', { name: 'Verify' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('That code is not right')
    await user.click(screen.getByRole('button', { name: 'Use a recovery code' }))
    await user.type(screen.getByLabelText('Recovery code'), 'abcd-0000')
    await user.click(screen.getByRole('button', { name: 'Verify' }))
    expect(await screen.findByRole('button', { name: 'Account menu for Baqer' })).toBeInTheDocument()
  })

  it('asks for a reset, and an admin link sets a new password', async () => {
    const user = userEvent.setup()
    const people = new LocalPeople()
    people.me = null
    renderApp(<GatedApp />, { people, route: '/forgot' })
    await user.type(await screen.findByLabelText('Email'), 'ceo@example.com')
    await user.click(screen.getByRole('button', { name: 'Ask for a reset link' }))
    expect(await screen.findByText(/your admins see the request/)).toBeInTheDocument()
    expect(people.resets).toHaveLength(1)
  })

  it('sets a new password from a reset link', async () => {
    const user = userEvent.setup()
    const people = new LocalPeople()
    people.me = null
    const { path } = (await new LocalPeopleRepository(people).makeResetLink('u1')).ok ? { path: people.resets[0]!.token! } : { path: '' }
    renderApp(<GatedApp />, { people, route: `/reset/${path}` })
    expect(await screen.findByText('For ceo@example.com.')).toBeInTheDocument()
    await user.type(screen.getByLabelText('New password'), 'a new long password')
    await user.type(screen.getByLabelText('Password again'), 'a new long password')
    await user.click(screen.getByRole('button', { name: 'Change password' }))
    expect(await screen.findByRole('heading', { name: 'Password changed' })).toBeInTheDocument()
    expect(people.users[0]!.password).toBe('a new long password')
  })
})

describe('Team roles', () => {
  it('adds a person with a role and gives an agent a role in the team', async () => {
    const user = userEvent.setup()
    const db = new LocalDb()
    const people = new LocalPeople()
    people.users.push({ id: 'u2', email: 'sara@example.com', name: 'Sara', role: 'member', created_at: '', two_factor: false, password: 'x' })
    const agent = await new LocalAgentRepository(db).create({ name: 'ios-dev' })
    const team = await new LocalTeamRepository(db).create({ name: 'Mobile' })
    if (!agent.ok || !team.ok) throw new Error('setup')
    await new LocalTeamRepository(db).setMember(team.value.id, agent.value.id, true)
    renderApp(<TeamsScreen />, { db, people })
    await user.click(await screen.findByRole('button', { name: 'People and roles in Mobile' }))
    const dialog = await screen.findByRole('dialog', { name: 'People and roles in Mobile' })
    expect(within(dialog).getByText('No people in this team yet.')).toBeInTheDocument()
    await user.type(within(dialog).getByLabelText('Email'), 'sara@example.com')
    await choose(user, within(dialog).getByLabelText('Role'), 'manager')
    await user.click(within(dialog).getByRole('button', { name: /Add/ }))
    expect(await within(dialog).findByText('Sara')).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Role of Sara')).toHaveAttribute('data-value', 'manager')
    const role = within(dialog).getByLabelText("ios-dev's role in the team")
    await user.type(role, 'Lead{Enter}')
    await waitFor(() => expect(db.teamRoles[`${team.value.id}:${agent.value.id}`]).toBe('Lead'))
  })
})

describe('Assign work', () => {
  it('goes project → worker → tool → agent → task and starts it', async () => {
    const user = userEvent.setup()
    const db = new LocalDb()
    const p = await new LocalProjectRepository(db).create({ name: 'MyApp' })
    await new LocalAgentRepository(db).create({ name: 'ios-dev', display_name: 'Lina', provider: 'claude' })
    await new LocalAgentRepository(db).create({ name: 'kai', provider: 'codex' })
    if (!p.ok) throw new Error('setup')
    renderApp(<AssignWizard projectId={p.value.id} onClose={() => {}} />, { db })
    const dialog = await screen.findByRole('dialog', { name: 'Assign work' })
    // Step 2: the machine (This Mac has Claude Code only).
    await user.click(await within(dialog).findByRole('option', { name: /This Mac/ }))
    // Step 3: the tool. Codex isn't on This Mac.
    expect(within(dialog).getByRole('option', { name: /Codex/ })).toBeDisabled()
    await user.click(within(dialog).getByRole('option', { name: /Claude Code/ }))
    // Step 4: only Claude Code agents.
    expect(within(dialog).queryByRole('option', { name: /kai/ })).not.toBeInTheDocument()
    await user.click(within(dialog).getByRole('option', { name: /Lina/ }))
    // Step 5: the task.
    expect(within(dialog).getByText('Lina works on it with Claude Code, on This Mac, in MyApp.')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Assign and start' }))
    expect(await within(dialog).findByText('Give the task a title.')).toBeInTheDocument()
    await user.type(within(dialog).getByLabelText('Title'), 'Login screen')
    await user.click(within(dialog).getByRole('button', { name: 'Assign and start' }))
    await waitFor(() => expect(db.tasks[0]?.status).toBe('running'))
    expect(db.tasks[0]!.worker_id).toBe('w1')
    expect(db.agents.find((a) => a.id === db.tasks[0]!.assignee_id)?.name).toBe('ios-dev')
  })
})

describe('Assign an existing task', () => {
  it('lists the project tasks and moves one to another agent', async () => {
    const user = userEvent.setup()
    const db = new LocalDb()
    const p = await new LocalProjectRepository(db).create({ name: 'MyApp' })
    const lina = await new LocalAgentRepository(db).create({ name: 'ios-dev', display_name: 'Lina' })
    const omar = await new LocalAgentRepository(db).create({ name: 'android-dev', display_name: 'Omar' })
    if (!p.ok || !lina.ok || !omar.ok) throw new Error('setup')
    const tasks = new LocalTaskRepository(db)
    await tasks.create({ project_id: p.value.id, title: 'Push notifications', assignee_id: lina.value.id })
    await tasks.create({ project_id: p.value.id, title: 'Privacy policy' })
    renderApp(<AssignWizard projectId={p.value.id} agentId={omar.value.id} onClose={() => {}} />, { db })
    const dialog = await screen.findByRole('dialog', { name: 'Assign work' })
    await user.click(await within(dialog).findByRole('option', { name: /This Mac/ }))
    await user.click(within(dialog).getByRole('option', { name: /Claude Code/ }))
    await user.click(within(dialog).getByRole('option', { name: /Omar/ }))
    // Unassigned first, then others' tasks with who has them now.
    const options = within(dialog).getAllByRole('option').map((o) => o.textContent)
    expect(options[1]).toMatch(/Privacy policy.*No agent yet/)
    expect(options[2]).toMatch(/Push notifications.*Now with Lina/)
    await user.click(within(dialog).getByRole('option', { name: /Push notifications/ }))
    expect(within(dialog).getByText('This moves the task from Lina to Omar.')).toBeInTheDocument()
    await user.click(within(dialog).getByLabelText(/starts now/))
    await user.click(within(dialog).getByRole('button', { name: 'Assign' }))
    await waitFor(() => expect(db.tasks.find((x) => x.title === 'Push notifications')?.assignee_id).toBe(omar.value.id))
  })
})

describe('Assign a backlog task', () => {
  it('offers the backlog to the project manager and starts it, but never a story with subtasks', async () => {
    const user = userEvent.setup()
    const db = new LocalDb()
    const p = await new LocalProjectRepository(db).create({ name: 'MyApp' })
    const lina = await new LocalAgentRepository(db).create({ name: 'ios-dev', display_name: 'Lina' })
    if (!p.ok || !lina.ok) throw new Error('setup')
    const tasks = new LocalTaskRepository(db)
    await tasks.create({ project_id: p.value.id, title: 'Sticky navbar', status: 'backlog' })
    const story = await tasks.create({ project_id: p.value.id, title: 'Loyalty card', status: 'backlog', kind: 'story' })
    if (!story.ok) throw new Error('setup')
    const sub = await tasks.create({ project_id: p.value.id, title: 'Stamp slots', status: 'backlog', kind: 'subtask', parent_id: story.value.id })
    if (!sub.ok) throw new Error(JSON.stringify(sub))
    renderApp(<AssignWizard projectId={p.value.id} agentId={lina.value.id} onClose={() => {}} />, { db })
    const dialog = await screen.findByRole('dialog', { name: 'Assign work' })
    await user.click(await within(dialog).findByRole('option', { name: /This Mac/ }))
    await user.click(within(dialog).getByRole('option', { name: /Claude Code/ }))
    await user.click(within(dialog).getByRole('option', { name: /Lina/ }))
    expect(within(dialog).queryByRole('option', { name: /^Loyalty card/ })).not.toBeInTheDocument()
    await user.click(within(dialog).getByRole('option', { name: /Sticky navbar/ }))
    await user.click(within(dialog).getByRole('button', { name: 'Assign and start' }))
    await waitFor(() => expect(db.tasks.find((x) => x.title === 'Sticky navbar')?.status).toBe('running'))
  })
})

describe('Project repository check', () => {
  it('warns when the repository is not on the worker, and shows a local-only repo', async () => {
    const user = userEvent.setup()
    renderApp(<ProjectsScreen />)
    await user.click((await screen.findAllByRole('button', { name: /New project/ }))[0]!)
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByPlaceholderText('MyApp'), 'App')
    await user.type(within(dialog).getByLabelText('Repository'), '~/missing/app')
    await user.tab()
    expect(await within(dialog).findByText(/Not found on This Mac\./)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Create' }))
    const warn = await screen.findByRole('dialog', { name: 'Repository not found on the worker' })
    await user.click(within(warn).getByRole('button', { name: 'Fix it' }))
    await user.clear(within(dialog).getByLabelText('Repository'))
    await user.type(within(dialog).getByLabelText('Repository'), '~/local/app')
    await user.click(within(dialog).getByRole('button', { name: 'Check' }))
    expect(await within(dialog).findByText(/Local only: not linked to a remote/)).toBeInTheDocument()
    await user.clear(within(dialog).getByLabelText('Repository'))
    await user.type(within(dialog).getByLabelText('Repository'), '~/Documents/projects/app')
    await user.click(within(dialog).getByRole('button', { name: 'Check' }))
    expect(await within(dialog).findByText(/Linked to GitHub \(me\/app\)/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })
})

describe('Local repository', () => {
  it('shows a local-only folder without offering to link it (agents use gh themselves for now)', async () => {
    const db = new LocalDb()
    const p = await new LocalProjectRepository(db).create({ name: 'Notes', repo_url: '~/local/notes' })
    if (!p.ok) throw new Error('setup')
    renderApp(
      <Routes>
        <Route path="/projects/:id" element={<ProjectScreen />} />
      </Routes>,
      { db, route: `/projects/${p.value.id}` },
    )
    expect(await screen.findByText(/Local only: not linked to a remote/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Link to GitHub' })).not.toBeInTheDocument()
  })
})

describe('Rich chat', () => {
  it('shows tool steps, the latest to-do list, and sends answers from questions and checklists', async () => {
    const user = userEvent.setup()
    const sent: string[] = []
    renderApp(
      <div>
        <ToolStep text="Bash · run the tests" data={{ name: 'Bash', input: { command: 'cargo test', description: 'run the tests' } }} />
        <TodosCard latest data={[{ content: 'Write the API', status: 'completed' }, { content: 'Add tests', activeForm: 'Adding tests', status: 'in_progress' }, { content: 'Open a PR', status: 'pending' }]} />
        <QuestionCard disabled={false} onAnswer={(r) => sent.push(r)} data={[{ question: 'Which database?', header: 'DB', options: [{ label: 'Postgres', description: 'Already running' }, { label: 'SQLite' }] }]} />
        <Markdown text={'Pick what to do next:\n- [ ] Login screen\n- [ ] Settings page'} onAnswer={(r) => sent.push(r)} />
      </div>,
    )
    await user.click(screen.getByRole('button', { name: /Bash · run the tests/ }))
    expect(screen.getByText('$ cargo test')).toBeInTheDocument()
    expect(screen.getByText('1 of 3 done')).toBeInTheDocument()
    expect(screen.getByText('Adding tests')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Send answers/ })).toBeDisabled()
    await user.click(screen.getByRole('radio', { name: /Postgres/ }))
    await user.click(screen.getByRole('button', { name: /Send answers/ }))
    expect(sent[0]).toBe('Which database?\n→ Postgres')
    await user.click(screen.getByRole('checkbox', { name: 'Settings page' }))
    await user.click(screen.getByRole('button', { name: /Send my choices/ }))
    expect(sent[1]).toBe('My answer:\n- [x] Settings page\n- [ ] Login screen')
  })

  it('asks with checkboxes, radios and your own words, and locks a card already answered', async () => {
    const user = userEvent.setup()
    const sent: string[] = []
    renderApp(
      <QuestionCard
        disabled={false}
        onAnswer={(r) => sent.push(r)}
        data={[
          { question: 'Which platforms?', multiSelect: true, options: [{ label: 'Web' }, { label: 'iOS' }, { label: 'Android' }] },
          { question: 'When?', options: [{ label: 'This sprint' }, { label: 'Next sprint' }] },
        ]}
      />,
    )
    await user.click(screen.getByRole('checkbox', { name: 'Web' }))
    await user.click(screen.getByRole('checkbox', { name: 'Android' }))
    const own = screen.getAllByRole('textbox', { name: 'Or write your own answer' })
    await user.type(own[0]!, 'Desktop')
    await user.click(screen.getByRole('radio', { name: 'This sprint' }))
    // A single choice: your own words replace the option you picked.
    await user.type(own[1]!, 'In January')
    expect(screen.getByRole('radio', { name: 'This sprint' })).not.toBeChecked()
    await user.click(screen.getByRole('button', { name: /Send answers/ }))
    expect(sent[0]).toBe('Which platforms?\n→ Web, Android, Desktop\n\nWhen?\n→ In January')
    expect(screen.getByText('Answer sent.')).toBeInTheDocument()
  })

  it('shows an answered question as sent, and copies an answer', async () => {
    const user = userEvent.setup()
    renderApp(
      <div>
        <QuestionCard disabled={false} answered onAnswer={() => {}} data={[{ question: 'Which database?', options: [{ label: 'Postgres' }] }]} />
        <CopyButton text={'## Done\n- tests pass'} />
      </div>,
    )
    expect(screen.getByRole('radio', { name: 'Postgres' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: /Send answers/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Copy answer' }))
    expect(await navigator.clipboard.readText()).toBe('## Done\n- tests pass')
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument()
  })

  it('renders tables, code with copy, links, and asks before loading web images', async () => {
    const user = userEvent.setup()
    renderApp(<Markdown text={'## Plan\n| Step | Who |\n| --- | --- |\n| API | Sara |\n\n```ts\nconst x = 1\n```\nSee [the docs](https://example.com) ![chart](https://example.com/c.png)'} />)
    expect(screen.getByRole('table')).toBeInTheDocument()
    expect(screen.getByRole('cell', { name: 'Sara' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy code' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'the docs' })).toHaveAttribute('rel', 'noopener noreferrer')
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Show image: chart \(from example.com\)/ }))
    expect(screen.getByRole('img', { name: 'chart' })).toHaveAttribute('referrerpolicy', 'no-referrer')
  })
})

describe('Agent tasks panel', () => {
  it('unassigns and deletes tasks', async () => {
    const user = userEvent.setup()
    const db = new LocalDb()
    const p = await new LocalProjectRepository(db).create({ name: 'MyApp' })
    const a = await new LocalAgentRepository(db).create({ name: 'ios-dev' })
    if (!p.ok || !a.ok) throw new Error('setup')
    const repo = new LocalTaskRepository(db)
    const t1 = await repo.create({ project_id: p.value.id, title: 'Dark mode', assignee_id: a.value.id })
    const t2 = await repo.create({ project_id: p.value.id, title: 'Old idea', assignee_id: a.value.id })
    if (!t1.ok || !t2.ok) throw new Error('setup')
    renderApp(<AgentTasks tasks={[t1.value, t2.value]} showProject />, { db })
    await user.click(screen.getByRole('button', { name: 'Unassign Dark mode' }))
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Unassign' }))
    await waitFor(() => expect(db.tasks.find((x) => x.title === 'Dark mode')?.assignee_id).toBeNull())
    await user.click(screen.getByRole('button', { name: 'Delete Old idea' }))
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(db.tasks.find((x) => x.title === 'Old idea')).toBeUndefined())
    await user.click(screen.getByRole('button', { name: 'Edit Dark mode' }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })
})

describe('Teammate messages', () => {
  it('shows sent messages, received ones and replies', () => {
    renderApp(
      <div>
        <AgentMessageCard text="Which framework?" data={{ to: 'Kai (codex-dev)', direction: 'out' }} />
        <AgentMessageCard text="Which framework?" data={{ from: 'Sara (backend-dev)', direction: 'in' }} />
        <AgentMessageCard text="Rust with **Axum**." data={{ from: 'Kai (codex-dev)', direction: 'in', reply: true }} />
      </div>,
    )
    expect(screen.getByText('To Kai (codex-dev)')).toBeInTheDocument()
    expect(screen.getByText('From Sara (backend-dev)')).toBeInTheDocument()
    expect(screen.getByText('Reply from Kai (codex-dev)')).toBeInTheDocument()
    expect(screen.getByText('Axum').tagName).toBe('STRONG')
  })
})

describe('Whose machine', () => {
  it("offers an admin someone else's worker only as far as it is shared with them", () => {
    const base = { id: 'w', name: 'Bob PC', hostname: '', os: '', version: '', is_local: false, tools: { claude: '2', codex: '1' }, max_sessions: 4, idle_minutes: 30, notify: true, last_seen: null, online: true, running: 0, mine: true, own: false }
    const share = { access: 'run' as const, providers: ['codex'], max_permission_mode: 'plan', project_ids: null, max_sessions: 1, allow_git: false, allow_mcp: false, cap_turns: null, cap_hours: null }
    expect(usableWorkers([base], 'p1')).toEqual([])
    expect(usableWorkers([{ ...base, share }], 'p1')).toHaveLength(1)
    expect(workerTools({ ...base, share })).toEqual(['codex'])
    expect(workerTools({ ...base, own: true })).toEqual(['claude', 'codex'])
  })

  it("shows an admin whose machine it is, and no Share on someone else's", async () => {
    const user = userEvent.setup()
    function Later() {
      const [on, setOn] = useState(false)
      return on ? <WorkersScreen /> : <button onClick={() => setOn(true)}>Open workers</button>
    }
    const { container } = renderApp(<Later />)
    const ws = container.workers as LocalWorkerRepository
    ws.workers = [...ws.workers, { ...ws.workers[0]!, id: 'w2', name: 'Bob PC', is_local: false, owner_name: 'Bob', mine: true, own: false }]
    await user.click(screen.getByRole('button', { name: 'Open workers' }))
    expect(await screen.findByText('Belongs to Bob')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Share Bob PC' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Edit Bob PC' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Share This Mac' })).toBeInTheDocument()
  })
})
