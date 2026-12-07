/**
 * What the landing page's demo shows for each task the manager can propose: the agent's log in Work and its
 * diff in Review. Written into the page; nothing comes from a server.
 */

export interface Task {
  title: string
  agent: string
}

/** One line of a diff: ' ' kept, '+' added, '-' removed. */
export type DiffLine = readonly [' ' | '+' | '-', string]

export interface TaskWork {
  log: readonly string[]
  file: string
  lines: readonly DiffLine[]
  /** What a reviewer might ask for, filled into Send back. */
  note: string
}

export const PLANS: Record<'github' | 'tests' | 'dark', Task[]> = {
  github: [
    { title: 'Sign in with GitHub button', agent: 'Ada' },
    { title: 'OAuth callback route', agent: 'Bolt' },
    { title: 'Session cookie tests', agent: 'Kip' },
    { title: 'Users table migration', agent: 'Ion' },
  ],
  tests: [
    { title: 'Find the flaky checkout tests', agent: 'Rue' },
    { title: 'Stub the payment provider', agent: 'Bolt' },
    { title: 'Wait for the cart, not a timer', agent: 'Ada' },
    { title: 'Run them 50 times in CI', agent: 'Vex' },
  ],
  dark: [
    { title: 'Dark theme tokens', agent: 'Kip' },
    { title: 'Theme switch in settings', agent: 'Ada' },
    { title: 'Contrast check, both themes', agent: 'Nova' },
    { title: 'Remember the choice per person', agent: 'Bolt' },
  ],
}

/** The plan for a goal: one of the three above by its words, else a general one that names the goal. */
export function planFor(goal: string): Task[] {
  const g = goal.toLowerCase()
  if (g.includes('test')) return PLANS.tests
  if (g.includes('dark') || g.includes('theme')) return PLANS.dark
  if (g.includes('github') || g.includes('sign')) return PLANS.github
  const short = goal.trim().length > 38 ? `${goal.trim().slice(0, 36).trim()}…` : goal.trim()
  return [
    { title: `Spec: ${short}`, agent: 'Kip' },
    { title: 'Build the change', agent: 'Ada' },
    { title: 'Server side and data', agent: 'Bolt' },
    { title: 'Tests and a security pass', agent: 'Pix' },
  ]
}

const WORK: Record<string, TaskWork> = {
  'Sign in with GitHub button': {
    log: ['Reading web/src/features/auth', 'Adding a GitHub button to the sign-in card', 'npx vitest run src/features/auth  ✓ 14 passed'],
    file: 'web/src/features/auth/sign-in.tsx',
    lines: [[' ', "<Field label={t('email')} {...register('email')} />"], [' ', "<Button type=\"submit\">{t('signIn')}</Button>"], ['+', "<Divider>{t('or')}</Divider>"], ['+', '<Button variant="ghost" onClick={vm.github}>'], ['+', "  <GitHubIcon /> {t('withGithub')}"], ['+', '</Button>']],
    note: 'Show a spinner while GitHub answers.',
  },
  'OAuth callback route': {
    log: ['Reading src/routes/auth.rs', 'Adding GET /api/auth/github/callback', 'cargo test --test api github  ✓ 6 passed'],
    file: 'src/routes/auth.rs',
    lines: [[' ', '.route("/api/auth/login", post(login))'], ['+', '.route("/api/auth/github/callback", get(github_callback))'], [' ', '.route("/api/auth/logout", post(logout))'], ['+', ''], ['+', 'async fn github_callback(Query(q): Query<Callback>) -> Result<Response> {'], ['+', '    let state = verify_state(&q.state)?;']],
    note: 'Answer 404 for an unknown state, not 400.',
  },
  'Session cookie tests': {
    log: ['Reading tests/api.rs', 'Session cookie must be Secure when hosted', 'cargo test session  ✓ 9 passed'],
    file: 'tests/api.rs',
    lines: [['+', '#[sqlx::test(migrator = "scraptron::MIGRATOR")]'], ['+', 'async fn github_sign_in_sets_a_secure_cookie(pool: PgPool) {'], ['+', '    let res = hosted(pool).github_callback("code", "state").await;'], ['+', '    assert!(res.cookie("scraptron_session").secure());'], ['+', '}']],
    note: 'Also check that the cookie is HttpOnly.',
  },
  'Users table migration': {
    log: ['Writing migrations/0042_github_users.sql', 'Adding a unique index on github_id', 'cargo test --lib  ✓ 212 passed'],
    file: 'migrations/0042_github_users.sql',
    lines: [['+', 'ALTER TABLE users ADD COLUMN github_id BIGINT;'], ['+', 'CREATE UNIQUE INDEX users_github_id ON users (github_id)'], ['+', '  WHERE github_id IS NOT NULL;']],
    note: 'Name the index users_github_id_key, like the others.',
  },
  'Find the flaky checkout tests': {
    log: ['Running the checkout tests 50 times', '3 of 50 failed: "pays for the cart"', 'It waits 500 ms instead of waiting for the cart'],
    file: 'web/src/features/checkout/__tests__/checkout.test.tsx',
    lines: [[' ', "describe('checkout', () => {"], ['-', "  it('pays for the cart', async () => {"], ['+', '  // Failed 3 of 50 runs: it waits 500 ms for the cart to load.'], ['+', "  it('pays for the cart', async () => {"]],
    note: 'Link the failing CI runs in the comment.',
  },
  'Stub the payment provider': {
    log: ['Reading web/src/features/checkout', 'Replacing real payment calls in tests', 'npx vitest run checkout  ✓ 22 passed'],
    file: 'web/src/test/payments.ts',
    lines: [['+', 'export const fakePayments = {'], ['+', "  charge: vi.fn(async () => ({ id: 'ch_test', status: 'paid' as const })),"], ['+', '}']],
    note: 'Also fake a declined card.',
  },
  'Wait for the cart, not a timer': {
    log: ['Reading the failing test', 'Waiting for the cart list to appear', 'npx vitest run checkout  ✓ 50 of 50 passed'],
    file: 'web/src/features/checkout/__tests__/checkout.test.tsx',
    lines: [[' ', '  renderApp(<Checkout />)'], ['-', '  await new Promise((r) => setTimeout(r, 500))'], ['+', "  await screen.findByRole('list', { name: 'Cart' })"], [' ', "  await user.click(screen.getByRole('button', { name: 'Pay now' }))"]],
    note: 'Do the same in the refund test.',
  },
  'Run them 50 times in CI': {
    log: ['Reading .github/workflows/ci.yml', 'Adding a nightly job that runs checkout 50 times', 'gh workflow view ci  ✓ valid'],
    file: '.github/workflows/ci.yml',
    lines: [['+', '  flaky-check:'], ['+', '    runs-on: ubuntu-latest'], ['+', '    steps:'], ['+', '      - run: for i in $(seq 50); do npx vitest run checkout || exit 1; done']],
    note: 'Run it nightly, not on every push.',
  },
  'Dark theme tokens': {
    log: ['Reading web/src/index.css', 'Adding the dark tokens', 'npx vitest run theme  ✓ 4 passed'],
    file: 'web/src/index.css',
    lines: [[' ', '.dark {'], ['+', '  --bg: #171a2b;'], ['+', '  --surface: #1e2238;'], ['+', '  --fg: #f1f2fa;'], ['+', '  --accent: #a89aff;'], [' ', '}']],
    note: 'The muted text is too faint on surface-2.',
  },
  'Theme switch in settings': {
    log: ['Reading web/src/features/settings', 'Adding a theme select to Appearance', 'npx vitest run settings  ✓ 11 passed'],
    file: 'web/src/features/settings/appearance.tsx',
    lines: [['+', "<Select label={t('theme')} value={vm.theme} onChange={vm.setTheme}>"], ['+', "  <option value=\"system\">{t('system')}</option>"], ['+', "  <option value=\"light\">{t('light')}</option>"], ['+', "  <option value=\"dark\">{t('dark')}</option>"], ['+', '</Select>']],
    note: 'Put System first and make it the default.',
  },
  'Contrast check, both themes': {
    log: ['Reading web/src/ui/__tests__/theme.test.ts', 'Checking every text colour on every surface', 'npx vitest run theme  ✓ 8 passed'],
    file: 'web/src/ui/__tests__/theme.test.ts',
    lines: [['+', "for (const theme of ['light', 'dark'] as const) {"], ['+', '  it(`text reaches 4.5:1 in ${theme}`, () => {'], ['+', '    expect(contrast(tokens[theme].fg, tokens[theme].bg)).toBeGreaterThanOrEqual(4.5)'], ['+', '  })'], ['+', '}']],
    note: 'Check muted text on surface-2 too.',
  },
  'Remember the choice per person': {
    log: ['Writing migrations/0043_theme.sql', 'Adding PATCH /api/me/theme', 'cargo test --test api theme  ✓ 3 passed'],
    file: 'migrations/0043_theme.sql',
    lines: [['+', "ALTER TABLE users ADD COLUMN theme TEXT NOT NULL DEFAULT 'system'"], ['+', "  CHECK (theme IN ('system', 'light', 'dark'));"]],
    note: 'Send the theme with /api/me so the page loads in it.',
  },
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'task'

/** The log and diff for a task: its own, or a general one for a goal the demo doesn't know. */
export function workFor(t: Task): TaskWork {
  return WORK[t.title] ?? {
    log: [`Reading the task: ${t.title}`, 'Making the change in its worktree', 'Running the tests  ✓ passed'],
    file: `docs/${slug(t.title)}.md`,
    lines: [['+', `# ${t.title}`], ['+', ''], ['+', 'Done when:'], ['+', '- the change works end to end'], ['+', '- the tests pass']],
    note: 'Add a test for the empty case.',
  }
}
