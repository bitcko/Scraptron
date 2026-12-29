import { z } from 'zod'

// ----- people, roles and sharing (step 7) -----

/** A person's role on a project. */
export const PROJECT_ROLES = ['viewer', 'editor', 'manager'] as const
export type ProjectRole = (typeof PROJECT_ROLES)[number]

export const MeSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  role: z.enum(['admin', 'member']).catch('member'),
  two_factor: z.boolean().default(false),
  /** A demo account: when it closes and is deleted. */
  expires_at: z.string().nullish(),
})
export type Me = z.infer<typeof MeSchema>

export const AuthStatusSchema = z.object({
  /** No account yet: the owner creates theirs (on the Mac that runs Scraptron). */
  setup_needed: z.boolean(),
  user: MeSchema.nullable().default(null),
  /** Opened from another computer through the network listener. */
  via_network: z.boolean().default(false),
  /** Hosted server: the owner's sign-up needs the one-time code from the server log. */
  setup_code_needed: z.boolean().default(false),
  /** The server sends email: reset links come by email instead of through an admin. */
  email: z.boolean().default(false),
  /** Demo accounts are on: admins make them from contact requests, and they last this many days. */
  demo_days: z.number().nullish(),
})
export type AuthStatus = z.infer<typeof AuthStatusSchema>

export const UserSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  role: z.enum(['admin', 'member']).catch('member'),
  created_at: z.string(),
  two_factor: z.boolean().default(false),
})
export type User = z.infer<typeof UserSchema>

/** What someone may do on a worker shared with them. */
export const ShareSchema = z.object({
  access: z.enum(['view', 'run']).catch('view'),
  providers: z.array(z.string()).default([]),
  max_permission_mode: z.string().default('manual'),
  /** null: any project. */
  project_ids: z.array(z.string()).nullable().default(null),
  max_sessions: z.number().default(1),
  /** Agents with git access may use it there. */
  allow_git: z.boolean().default(false),
  /** Their own MCP servers may run here. */
  allow_mcp: z.boolean().default(false),
  /** Their agents may run commands and apps, a browser and phones here. */
  allow_machine: z.boolean().default(false),
  /** The most turns and hours of agent time a month (null: no cap). */
  cap_turns: z.number().nullable().default(null),
  cap_hours: z.number().nullable().default(null),
})
export type Share = z.infer<typeof ShareSchema>

export const InviteSchema = z.object({
  id: z.string(),
  kind: z.enum(['account', 'project', 'worker', 'workspace']).catch('account'),
  email: z.string(),
  role: z.string().default(''),
  created_at: z.string(),
  expires_at: z.string(),
})
export type Invite = z.infer<typeof InviteSchema>

/** A new invite: `path` (/invite/<secret>) is shown only now. */
export const NewInviteSchema = z.object({ invite: InviteSchema, path: z.string() })
export type NewInvite = z.infer<typeof NewInviteSchema>

export const InvitePreviewSchema = z.object({
  kind: z.enum(['account', 'project', 'worker', 'workspace']).catch('account'),
  email: z.string(),
  role: z.string().default(''),
  share: ShareSchema.partial().default({}),
  target: z.string().default(''),
  from: z.string().default(''),
  expires_at: z.string(),
  account_exists: z.boolean().default(false),
})
export type InvitePreview = z.infer<typeof InvitePreviewSchema>

export const MemberSchema = z.object({
  user_id: z.string(),
  name: z.string(),
  email: z.string(),
  role: z.enum(PROJECT_ROLES).catch('viewer'),
})
export type Member = z.infer<typeof MemberSchema>

export const MembersSchema = z.object({
  owner: MemberSchema.nullable().default(null),
  members: z.array(MemberSchema).default([]),
  invites: z.array(InviteSchema).default([]),
})
export type Members = z.infer<typeof MembersSchema>

/** A workspace you were let into, with your role on all its owner's projects. */
export const MembershipSchema = z.object({
  owner_id: z.string(),
  owner_name: z.string(),
  role: z.enum(PROJECT_ROLES).catch('viewer'),
})
export type Membership = z.infer<typeof MembershipSchema>

/** Your workspace's people (one role over all your projects), open invites, and the workspaces you are in. */
export const WorkspaceSchema = z.object({
  members: z.array(MemberSchema).default([]),
  invites: z.array(InviteSchema).default([]),
  member_of: z.array(MembershipSchema).default([]),
})
export type Workspace = z.infer<typeof WorkspaceSchema>

export const ShareRowSchema = ShareSchema.extend({
  user_id: z.string(),
  name: z.string(),
  email: z.string(),
  running: z.number().default(0),
  /** What they used there this calendar month. */
  turns_used: z.number().default(0),
  hours_used: z.number().default(0),
})
export type ShareRow = z.infer<typeof ShareRowSchema>

export const SharesSchema = z.object({
  shares: z.array(ShareRowSchema).default([]),
  invites: z.array(InviteSchema).default([]),
})
export type Shares = z.infer<typeof SharesSchema>

export interface SetupInput {
  email: string
  name: string
  password: string
  setup_code?: string
}

export interface AccountInput {
  name?: string
  password?: string
  current_password?: string
}

export interface ShareInput {
  access: 'view' | 'run'
  providers: string[]
  max_permission_mode: string
  project_ids: string[] | null
  max_sessions: number
  allow_git: boolean
  allow_mcp?: boolean
  allow_machine?: boolean
  cap_turns?: number | null
  cap_hours?: number | null
}

/** Signing in: done, or the password was right and a two-factor code is needed. */
export type LoginResult = { kind: 'signed_in'; me: Me } | { kind: 'two_factor'; ticket: string }

export const TwoFactorStatusSchema = z.object({ enabled: z.boolean(), recovery_left: z.number().default(0) })
export type TwoFactorStatus = z.infer<typeof TwoFactorStatusSchema>

export const TwoFactorSetupSchema = z.object({ secret: z.string(), uri: z.string(), qr_svg: z.string().default('') })
export type TwoFactorSetup = z.infer<typeof TwoFactorSetupSchema>

export const RecoveryCodesSchema = z.object({ recovery_codes: z.array(z.string()) })

export const ResetRequestSchema = z.object({ user_id: z.string(), name: z.string(), email: z.string(), created_at: z.string() })
export type ResetRequest = z.infer<typeof ResetRequestSchema>

/** What a visitor wrote in the website's contact form, for the admins' Demo requests page. */
export const DemoRequestSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  organization: z.string().default(''),
  reason: z.string(),
  reason_label: z.string(),
  message: z.string(),
  /** An account was made from it (`approved`), it was turned down (`declined`), or nobody looked yet. */
  status: z.enum(['new', 'approved', 'declined']).catch('new'),
  handled_at: z.string().nullable().default(null),
  handled_by: z.string().nullable().default(null),
  /** When the demo account made from it closes. */
  account_ends: z.string().nullable().default(null),
  /** That account still exists: it is deleted when it closes. */
  account_open: z.boolean().default(false),
  created_at: z.string(),
})
export type DemoRequest = z.infer<typeof DemoRequestSchema>

/** A demo account just made from a request. `emailed`: the visitor was sent a link to choose their password; its first password is shown once, for the admin to send if that email doesn't arrive. */
export const NewDemoAccountSchema = z.object({ request: DemoRequestSchema, email: z.string(), password: z.string(), sign_in: z.string(), emailed: z.boolean().default(false) })
export type NewDemoAccount = z.infer<typeof NewDemoAccountSchema>

export const ResetLinkSchema = z.object({ path: z.string(), expires_at: z.string() })
export type ResetLink = z.infer<typeof ResetLinkSchema>

export const TeamPersonSchema = z.object({ user_id: z.string(), name: z.string(), email: z.string(), role: z.enum(PROJECT_ROLES).catch('viewer') })
export type TeamPerson = z.infer<typeof TeamPersonSchema>

export interface AcceptInput {
  name?: string
  password?: string
}

/** A personal access token: lets your own agent apps use Scraptron as you (`scraptron connect`). */
export const ACCESS_SCOPES = ['read', 'write'] as const
export const AccessTokenSchema = z.object({
  id: z.string(),
  name: z.string(),
  scope: z.enum(ACCESS_SCOPES).catch('read'),
  created_at: z.string(),
  last_used_at: z.string().nullable().default(null),
})
export type AccessToken = z.infer<typeof AccessTokenSchema>
/** A token just made: its secret is shown this once. */
export const NewAccessTokenSchema = AccessTokenSchema.extend({ secret: z.string() })
export type NewAccessToken = z.infer<typeof NewAccessTokenSchema>

/** The daily backup's setting and the backups in its folder (admins only). */
export const BackupsSchema = z.object({
  setting: z.object({
    enabled: z.boolean(),
    folder: z.string().default(''),
    keep: z.number().default(7),
    last_at: z.string().nullable().default(null),
    last_error: z.string().default(''),
  }),
  files: z.array(z.object({ name: z.string(), bytes: z.number(), at: z.string() })).default([]),
})
export type Backups = z.infer<typeof BackupsSchema>

/** The server's health, for admins: its version, the database, its workers and its latest errors. */
export const HealthSchema = z.object({
  version: z.string().default(''),
  database: z.boolean().default(true),
  workers: z.array(z.object({ name: z.string(), online: z.boolean().default(false), last_seen: z.string().nullable().default(null) })).default([]),
  errors: z.array(z.object({ id: z.number(), at: z.string(), method: z.string(), path: z.string(), status: z.number(), message: z.string() })).default([]),
  errors_today: z.number().default(0),
})
export type Health = z.infer<typeof HealthSchema>
