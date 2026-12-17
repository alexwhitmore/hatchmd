import { type Infer, type ObjectOf, type Schema, s } from './schema.ts'

/**
 * Every route of the Hatch server's API: what it takes and what it answers.
 * The server mounts its handlers through these (apps/server/src/api.ts), the
 * app calls them through `createApi`, and `toOpenApi` writes them as an
 * OpenAPI 3.1 document. Change one here and both sides fail typecheck until
 * they agree.
 */

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete'
type Shape = Record<string, Schema<unknown>>

export interface Route<P extends string = string, Q extends Shape = Shape, B extends Shape = Shape, O = unknown, G extends Guard | false = Guard | false> {
  id: string
  method: Method
  path: string
  /** One line for the docs */
  summary: string
  description?: string
  tag: string
  params: readonly P[]
  query: Q
  /** A JSON body. Each field may be left out: the handler says what's required */
  body: B | null
  /** A body that isn't JSON (a file's bytes) */
  raw?: 'bytes'
  /** The answer when it works */
  out: Schema<O>
  /** A file to download instead of JSON */
  download?: string
  status: number
  /** Who may call it */
  auth: 'session' | 'none' | 'signature'
  /**
   * What the server checks before the handler runs, and hands it: the
   * signed-in user, the site of `:id` they own, or the vault of `:vault` they
   * belong to. A caller who fails it gets 401 or the same 404 as a missing one.
   * It follows from the path unless the route says otherwise (see `guardOf`),
   * so a new route under a site or a vault can't leave the check out.
   */
  guard: G
  /**
   * A vault route about one file (or the file list): the vault guard lets in
   * anyone who can read some of the vault, guests and viewers included, and
   * the handler checks the path against the folder rules.
   */
  perPath?: true
}

export type Guard = 'user' | 'site' | 'vault'

/** Pulls `:name` segments out of a path */
type Params<T extends string> = T extends `${string}:${infer P}/${infer R}` ? P | Params<`/${R}`> : T extends `${string}:${infer P}` ? P : never

interface Def {
  summary: string
  description?: string
  tag: string
  query?: Shape
  body?: Shape
  raw?: 'bytes'
  out: Schema<unknown>
  download?: string
  status?: number
  auth?: Route['auth']
  /** Only when the path's check is wrong for it: false for a route that answers signed-out callers itself, 'user' for one that checks access its own way */
  guard?: Guard | false
  /** See `Route.perPath` */
  perPath?: true
}

/** The check a route gets from its path: a site's routes need its owner, a vault's need a member, the rest a signed-in user */
type GuardOf<Path extends string, D> = D extends { guard: infer G extends Guard | false }
  ? G
  : D extends { auth: 'none' | 'signature' }
    ? false
    : Path extends `/api/sites/:id${string}`
      ? 'site'
      : Path extends `/api/sync/vaults/:vault${string}`
        ? 'vault'
        : 'user'
function guardOf(path: string, def: Def): Guard | false {
  if (def.guard !== undefined) return def.guard
  if (def.auth === 'none' || def.auth === 'signature') return false
  if (path.startsWith('/api/sites/:id')) return 'site'
  if (path.startsWith('/api/sync/vaults/:vault')) return 'vault'
  return 'user'
}

type QueryShape<D> = D extends { query: infer Q extends Shape } ? Q : Record<never, never>
type BodyShape<D> = D extends { body: infer B extends Shape } ? B : Record<never, never>
type OutType<D> = D extends { out: Schema<infer O> } ? O : unknown

/** A route as the client sees it: which parts it takes, and whether it answers JSON or a file */
export type Defined<P extends string, D extends Def, G extends Guard | false = Guard | false> = Route<P, QueryShape<D>, BodyShape<D>, OutType<D>, G> & {
  body: D extends { body: Shape } ? BodyShape<D> : null
  raw: D['raw']
  download: D['download']
}

function route<const Path extends string, const D extends Def>(id: string, method: Method, path: Path, def: D): Defined<Params<Path>, D, GuardOf<Path, D>> {
  const params = [...path.matchAll(/:([A-Za-z]+)/g)].map((m) => m[1]) as Params<Path>[]
  return {
    id,
    method,
    path,
    params,
    query: (def.query ?? {}) as QueryShape<D>,
    body: (def.body ?? null) as Defined<Params<Path>, D, GuardOf<Path, D>>['body'],
    raw: def.raw,
    out: def.out as Schema<OutType<D>>,
    download: def.download,
    status: def.status ?? 200,
    summary: def.summary,
    description: def.description,
    tag: def.tag,
    auth: def.auth ?? 'session',
    guard: guardOf(path, def) as GuardOf<Path, D>,
    ...(def.perPath ? { perPath: true as const } : {}),
  }
}

// -- Shapes ---------------------------------------------------------------------

export const ApiError = s.named(
  'Error',
  s.object({
    message: s.text(2000, 'What went wrong, in words to show the person'),
    code: s.line(40, 'A stable name for errors a client handles, like taken-down, not-found or rate-limited'),
    retryable: s.bool('Whether the same request may work if sent again later'),
    requestId: s.optional(s.line(255, 'The request’s X-Request-Id, for support')),
  }),
)
const Ok = s.named('Ok', s.object({ ok: s.literal(true) }))

const Visibility = s.oneOf(['public', 'link', 'invite'])

const DomainState = s.named(
  'DomainState',
  s.object({
    domain: s.line(),
    verified: s.bool(),
    proof: s.nullable(s.bool('The TXT record is in place. Null until checked.')),
    pointing: s.nullable(s.bool("The domain's own records point at this server. Null until checked.")),
    checkedAt: s.nullable(s.number()),
    records: s.array(s.object({ type: s.oneOf(['CNAME', 'TXT']), name: s.line(), value: s.line() })),
    addresses: s.array(s.line(100)),
  }),
)

const SiteInfo = s.named(
  'Site',
  s.object({
    id: s.line(),
    slug: s.line(),
    title: s.line(),
    visibility: Visibility,
    invites: s.array(s.line()),
    key: s.line(100, 'The secret in a link-only site’s address'),
    bytes: s.number(),
    files: s.number(),
    updatedAt: s.nullable(s.number()),
    newsletter: s.bool('The site takes email sign-ups'),
    takenDown: s.nullable(s.object({ reason: s.text(), at: s.number() })),
    url: s.line(2000),
    domain: s.optional(s.nullable(DomainState)),
    webhook: s.optional(s.nullable(s.object({ url: s.line(500) }, 'Where new form responses are POSTed. The secret isn’t in the list.'))),
  }),
)

const SiteFeatures = s.named(
  'SiteFeatures',
  s.object(
    {
      private: s.bool(),
      invites: s.bool(),
      newsletter: s.bool(),
      careers: s.bool(),
      domains: s.bool(),
      analytics: s.bool(),
      notify: s.bool('Owners can get emails and webhooks when something arrives'),
    },
    'What this server can do for sites',
  ),
)

const Role = s.oneOf(['owner', 'manager', 'editor', 'viewer', 'guest'])
const ShareRole = s.oneOf(
  ['manager', 'editor', 'viewer', 'guest'],
  'manager: edits and manages editors and viewers. editor: reads and writes. viewer: reads only. guest: only the folders a rule opens to them (plain vaults).',
)
const WorkspaceSettings = s.named(
  'WorkspaceSettings',
  s.object({
    requireTwoStep: s.bool('Members need two-step sign-in to open its vaults'),
    insideOnly: s.bool('Vaults and the workspace can only be shared with its verified email domains'),
    activityDays: s.integer('Days its activity is kept'),
  }),
)
const WorkspaceDomain = s.named('WorkspaceDomain', s.object({ domain: s.line(), verified: s.bool(), record: s.optional(s.object({ type: s.literal('TXT'), name: s.line(), value: s.line() })) }))

const RemoteVault = s.named(
  'Vault',
  s.object({
    id: s.line(),
    name: s.line(),
    rev: s.number(),
    files: s.number(),
    bytes: s.number(),
    encryption: s.unknown('End-to-end encryption parameters (salt, KDF, a check value), or null. The server never sees keys.'),
    role: s.optional(Role),
    owner: s.optional(s.object({ name: s.line(), email: s.line() })),
    members: s.optional(s.number()),
  }),
)

const PendingInvite = s.named('PendingInvite', s.object({ id: s.line(), email: s.line(), role: ShareRole, createdAt: s.number(), expiresAt: s.number() }))
const NewInvite = s.named(
  'NewInvite',
  s.object({ id: s.line(), email: s.line(), role: ShareRole, createdAt: s.number(), expiresAt: s.number(), link: s.line(200, 'The invite link’s code, shown once') }),
)
const InviteProof = { code: s.optional(s.line(100, 'The code from the invite link, needed while the address isn’t confirmed')) }
const Answered = s.object({ ok: s.literal(true), vault: s.line() })
const Member = s.named('Member', s.object({ id: s.line(), name: s.line(), email: s.line(), role: Role, addedAt: s.number() }))
const InviteForMe = s.named(
  'InviteForMe',
  s.object({
    id: s.line(),
    vault: s.object({ id: s.line(), name: s.line(), encrypted: s.bool() }),
    from: s.object({ name: s.line(), email: s.line() }),
    createdAt: s.number(),
    expiresAt: s.number(),
  }),
)

const AuditEvent = s.named(
  'ActivityEvent',
  s.object({
    id: s.number(),
    at: s.number(),
    actor: s.nullable(s.object({ id: s.line(), email: s.line(), name: s.line() })),
    action: s.line(60),
    detail: s.text(),
  }),
)

const Plan = s.named('Plan', s.object({ id: s.line(), title: s.line(), price: s.number('Cents per month. 0 is free.'), blurb: s.line(), features: s.array(s.line()) }))
const Billing = s.named(
  'Billing',
  s.object({
    plan: s.line(),
    status: s.line(),
    renews: s.nullable(s.number()),
    ends: s.nullable(s.number()),
    manage: s.bool('There is something to manage in the billing portal'),
    plans: s.array(Plan),
  }),
)
const User = s.named(
  'User',
  s.object({ id: s.line(), email: s.line(), name: s.line(), image: s.optional(s.nullable(s.line(2000))), twoStep: s.optional(s.bool('Sign-in asks for a code from an authenticator app too')) }),
)

const Subscriber = s.named(
  'Subscriber',
  s.object({ id: s.line(), email: s.line(), status: s.oneOf(['pending', 'active', 'unsubscribed']), createdAt: s.number(), confirmedAt: s.nullable(s.number()) }),
)
const Issue = s.named(
  'Issue',
  s.object({
    id: s.line(),
    subject: s.line(),
    path: s.nullable(s.line(500)),
    url: s.nullable(s.line(2000)),
    sentAt: s.number(),
    recipients: s.number(),
    sent: s.number(),
    failed: s.number(),
    done: s.bool(),
  }),
)
const FormDef = s.named(
  'Form',
  s.object({
    id: s.line(),
    title: s.line(),
    folder: s.line(),
    fields: s.array(s.object({ name: s.line(), label: s.line(), type: s.oneOf(['text', 'long', 'email', 'checkbox', 'choice']), required: s.bool(), options: s.array(s.line()) })),
    thanks: s.text(),
  }),
)
const Submission = s.named('Submission', s.object({ id: s.line(), form: FormDef, values: s.record(s.text()), createdAt: s.number() }))
const Application = s.named(
  'Application',
  s.object({
    id: s.line(),
    jobId: s.line(),
    jobTitle: s.line(),
    name: s.line(),
    email: s.line(),
    phone: s.line(),
    links: s.text(),
    answers: s.array(s.object({ question: s.text(), answer: s.text() })),
    resume: s.nullable(s.object({ name: s.line(), type: s.line(), size: s.number() })),
    createdAt: s.number(),
  }),
)
const SiteStats = s.named(
  'SiteStats',
  s.object({
    days: s.array(s.object({ day: s.line(10), views: s.number(), visitors: s.number() })),
    totals: s.object({ views: s.number(), visitors: s.number() }),
    pages: s.array(s.object({ path: s.line(2000), views: s.number() })),
    referrers: s.array(s.object({ host: s.line(), views: s.number() })),
    forms: s.optional(
      s.array(s.object({ id: s.line(60), title: s.line(200), views: s.number(), responses: s.number() }, 'A form’s views (its page and embed) and responses. Only when the site has forms.')),
    ),
  }),
)
const Webhook = s.named('Webhook', s.object({ url: s.line(500), secret: s.line(200) }, 'Signs each delivery: X-Hatch-Signature is sha256=<HMAC-SHA256 of "<X-Hatch-Timestamp>.<body>">'))
const Notifications = s.named('Notifications', s.object({ email: s.bool('A digest email to the owner when form responses or applications arrive') }))
const Change = s.object({ path: s.line(1000), hash: s.line(64), size: s.number(), rev: s.number(), deleted: s.bool(), proof: s.optional(s.exact(4200, 'Encrypted vaults: a delete’s sealed proof')) })
const RuleRole = s.oneOf(['editor', 'viewer', 'none'], 'editor: reads and writes there. viewer: reads only. none: the folder is hidden.')
const FolderRule = s.named('FolderRule', s.object({ folder: s.line(1000), who: s.line(64, 'A person’s id, or * for everyone'), role: RuleRole, at: s.number(), by: s.nullable(s.line()) }))
const FileVersion = s.object({
  id: s.number(),
  hash: s.line(64),
  size: s.number(),
  rev: s.number(),
  at: s.number(),
  deleted: s.bool('This version is the file being deleted'),
  by: s.nullable(s.object({ id: s.line(), name: s.line() })), // Who saved it. Null when their account is gone, or for what a file held when history started
  agent: s.optional(s.line(80, 'The agent that saved this version for them, when one did')),
})
const Saved = s.object({ ok: s.literal(true), rev: s.number(), hash: s.line(64) })

/** The largest newsletter issue the server takes (its newsletter.issue limit) */
const ISSUE_MAX = 2 * 1024 * 1024

const PATH = { path: s.exact(1024, 'The file’s path in the vault') }
const BEFORE = { before: s.optional(s.integer('Only events older than this id, for the next page')) }
const ACTIVITY_FILTER = {
  kind: s.optional(s.oneOf(['people', 'signins', 'settings', 'vaults'], 'Only one kind: people (members, roles, invites), signins, settings (rules, domains, sign-in setup), vaults')),
  actor: s.optional(s.line(254, 'Only events by this email address')),
  since: s.optional(s.integer('From this time, in milliseconds')),
  until: s.optional(s.integer('Up to this time, in milliseconds')),
}
const ActivityStream = s.named(
  'ActivityStream',
  s.object({
    url: s.line(2000),
    createdAt: s.integer(),
    lastSentAt: s.nullable(s.integer('When an event last went through')),
    lastError: s.nullable(s.line(300, 'Why the last delivery failed, if it did')),
    paused: s.bool('Stopped after many failed deliveries in a row. A test that goes through, or a new address, starts it again.'),
  }),
)

// -- Routes ---------------------------------------------------------------------

export const routes = {
  me: route('account.me', 'get', '/api/me', { tag: 'Account', guard: false, summary: 'Who is signed in', out: s.object({ user: s.nullable(User), billing: s.optional(Billing) }) }),
  sessions: route('account.sessions', 'get', '/api/sessions', {
    tag: 'Account',
    summary: 'Where this account is signed in. Ids only: a session’s token never leaves the server.',
    out: s.object({ sessions: s.array(s.named('Session', s.object({ id: s.line(), agent: s.line(), createdAt: s.number(), lastSeen: s.number(), current: s.bool() }))) }),
  }),
  signOutSession: route('account.signOutSession', 'delete', '/api/sessions/:session', { tag: 'Account', summary: 'Sign out one of this account’s sessions', out: s.object({ ok: s.literal(true) }) }),
  confirmPassword: route('account.confirmPassword', 'post', '/api/sessions/confirm', {
    tag: 'Account',
    summary: 'Confirm the password before adding a passkey. Lasts 10 minutes for this session.',
    body: { password: s.line(200) },
    out: s.object({ ok: s.literal(true) }),
  }),
  aiKeys: route('account.aiKeys', 'get', '/api/ai-keys', {
    tag: 'Account',
    summary: 'Whether this account keeps AI keys (the person turns it on), and the keys. Sealed on the server; only this account’s own sessions get them.',
    out: s.object({ on: s.bool('The person chose to keep keys in the account'), keys: s.array(s.named('AiKey', s.object({ name: s.line(64), key: s.exact(4000) }))) }),
  }),
  keepAiKeys: route('account.keepAiKeys', 'put', '/api/ai-keys', {
    tag: 'Account',
    summary: 'Turn keeping AI keys in this account on or off. Off deletes the keys it kept.',
    body: { on: s.bool() },
    out: s.object({ ok: s.literal(true) }),
  }),
  setAiKey: route('account.setAiKey', 'put', '/api/ai-keys/:name', {
    tag: 'Account',
    summary: 'Keep an AI key (anthropic or openai) in this account, sealed at rest. Refused while keeping keys is off.',
    body: { key: s.exact(4000, 'The key, exactly as the service gave it') },
    out: s.object({ ok: s.literal(true) }),
  }),
  removeAiKey: route('account.removeAiKey', 'delete', '/api/ai-keys/:name', { tag: 'Account', summary: 'Take an AI key out of this account', out: s.object({ ok: s.literal(true) }) }),
  exportAccount: route('account.export', 'get', '/api/account/export', {
    tag: 'Account',
    summary: 'Download everything the server keeps about you',
    out: s.unknown('A JSON file with the account, its vaults, sites and activity'),
    download: 'hatch-account.json',
  }),

  billing: route('billing.get', 'get', '/api/billing', { tag: 'Billing', summary: 'Your plan, and the plans there are', out: Billing }),
  checkout: route('billing.checkout', 'post', '/api/billing/checkout', {
    tag: 'Billing',
    summary: 'Start paying for a plan',
    description: 'Answers the address of the payment page to send the person to.',
    body: { plan: s.line(40), returnTo: s.text(2000) },
    out: s.object({ url: s.line(2000) }),
  }),
  portal: route('billing.portal', 'post', '/api/billing/portal', { tag: 'Billing', summary: 'Open the billing portal', body: { returnTo: s.text(2000) }, out: s.object({ url: s.line(2000) }) }),

  sites: route('sites.list', 'get', '/api/sites', { tag: 'Sites', summary: 'Your sites, and what this server can do for them', out: s.object({ sites: s.array(SiteInfo), features: SiteFeatures }) }),
  createSite: route('sites.create', 'post', '/api/sites', { tag: 'Sites', summary: 'Make a site', body: { slug: s.line(100), title: s.line(120) }, out: s.object({ site: SiteInfo }), status: 201 }),
  updateSite: route('sites.update', 'patch', '/api/sites/:id', {
    tag: 'Sites',
    summary: 'Change a site’s title, who can see it, or its invites',
    body: { title: s.line(120), visibility: Visibility, invites: s.strings(2000, 320), newKey: s.bool(), newsletter: s.bool() },
    out: s.object({ site: SiteInfo }),
  }),
  deleteSite: route('sites.delete', 'delete', '/api/sites/:id', { tag: 'Sites', summary: 'Delete a site', out: Ok }),
  deploy: route('sites.deploy', 'put', '/api/sites/:id/deploy', {
    tag: 'Sites',
    summary: 'Publish a built site',
    description: 'The body is a zip of the built site. Answers the site and how many files changed.',
    raw: 'bytes',
    out: s.object({ site: SiteInfo, files: s.number() }),
  }),
  siteActivity: route('sites.activity', 'get', '/api/sites/:id/activity', {
    tag: 'Sites',
    summary: 'What happened to a site, newest first',
    query: BEFORE,
    out: s.object({ events: s.array(AuditEvent) }),
  }),
  siteVault: route('sites.vault', 'patch', '/api/sites/:id/vault', { tag: 'Sites', summary: 'Link a site to a synced vault, or unlink it', body: { vault: s.line(100) }, out: Ok }),
  stats: route('sites.stats', 'get', '/api/sites/:id/stats', {
    tag: 'Analytics',
    summary: 'Visits to a site',
    query: { days: s.optional(s.integer('7, 30 or 90. 30 when left out')) },
    out: SiteStats,
  }),
  votes: route('sites.votes', 'get', '/api/sites/:id/votes', { tag: 'Roadmap', summary: 'Votes for each roadmap item', out: s.object({ votes: s.record(s.number()) }) }),

  domain: route('domains.get', 'get', '/api/sites/:id/domain', {
    tag: 'Domains',
    summary: 'A site’s own domain and the DNS records it needs',
    out: s.object({ domain: s.nullable(DomainState), target: s.line() }),
  }),
  setDomain: route('domains.set', 'put', '/api/sites/:id/domain', {
    tag: 'Domains',
    summary: 'Give a site its own domain',
    body: { domain: s.line(300) },
    out: s.object({ domain: DomainState, target: s.line() }),
  }),
  checkDomain: route('domains.check', 'post', '/api/sites/:id/domain/check', {
    tag: 'Domains',
    summary: 'Check a domain’s DNS records again',
    out: s.object({ domain: DomainState, target: s.line() }),
  }),
  removeDomain: route('domains.remove', 'delete', '/api/sites/:id/domain', { tag: 'Domains', summary: 'Stop using a site’s own domain', out: Ok }),

  newsletter: route('newsletter.get', 'get', '/api/sites/:id/newsletter', {
    tag: 'Newsletter',
    summary: 'A site’s subscribers and the issues it sent',
    out: s.object({ counts: s.object({ active: s.number(), pending: s.number(), unsubscribed: s.number() }), subscribers: s.array(Subscriber), issues: s.array(Issue) }),
  }),
  removeSubscriber: route('newsletter.removeSubscriber', 'delete', '/api/sites/:id/subscribers/:sid', { tag: 'Newsletter', summary: 'Remove a subscriber', out: Ok }),
  sendIssue: route('newsletter.send', 'post', '/api/sites/:id/issues', {
    tag: 'Newsletter',
    summary: 'Email a page to subscribers, or a test to yourself',
    body: { subject: s.line(200), html: s.text(ISSUE_MAX), text: s.text(ISSUE_MAX), url: s.text(2000), path: s.text(500), test: s.bool(), again: s.bool() },
    out: s.union(s.object({ ok: s.literal(true), to: s.line() }), s.object({ issue: Issue })),
    status: 202,
  }),

  submissions: route('forms.list', 'get', '/api/sites/:id/submissions', { tag: 'Forms', summary: 'Responses to a site’s forms', out: s.object({ submissions: s.array(Submission) }) }),
  removeSubmission: route('forms.remove', 'delete', '/api/sites/:id/submissions/:sid', { tag: 'Forms', summary: 'Delete a form response', out: Ok }),
  webhook: route('forms.webhook', 'get', '/api/sites/:id/webhook', { tag: 'Forms', summary: 'A site’s form webhook, with its secret', out: s.object({ webhook: s.nullable(Webhook) }) }),
  setWebhook: route('forms.setWebhook', 'put', '/api/sites/:id/webhook', {
    tag: 'Forms',
    summary: 'Send new form responses to an address',
    body: { url: s.line(500) },
    out: s.object({ webhook: Webhook }),
  }),
  removeWebhook: route('forms.removeWebhook', 'delete', '/api/sites/:id/webhook', { tag: 'Forms', summary: 'Stop sending form responses', out: Ok }),
  testWebhook: route('forms.testWebhook', 'post', '/api/sites/:id/webhook/test', { tag: 'Forms', summary: 'Send a made-up response to the webhook now', out: Ok }),
  notifications: route('notify.get', 'get', '/api/sites/:id/notifications', { tag: 'Sites', summary: 'How the owner hears about new responses', out: Notifications }),
  setNotifications: route('notify.set', 'put', '/api/sites/:id/notifications', {
    tag: 'Sites',
    summary: 'Change how the owner hears about new responses',
    body: { email: s.bool() },
    out: Notifications,
  }),

  // The site's hiring team reaches these too, not only its owner, so the handler checks the site
  applications: route('careers.list', 'get', '/api/sites/:id/applications', {
    tag: 'Careers',
    guard: 'user',
    summary: 'Applications to a careers site',
    out: s.object({ applications: s.array(Application) }),
  }),
  resume: route('careers.resume', 'get', '/api/sites/:id/applications/:aid/resume', {
    tag: 'Careers',
    guard: 'user',
    summary: 'Download an applicant’s resume',
    out: s.unknown('The file'),
    download: 'resume',
  }),
  removeApplication: route('careers.remove', 'delete', '/api/sites/:id/applications/:aid', { tag: 'Careers', guard: 'user', summary: 'Delete an application', out: Ok }),
  vaultCareers: route('careers.forVault', 'get', '/api/sync/vaults/:vault/careers', {
    tag: 'Careers',
    summary: 'The careers site a vault is linked to',
    out: s.object({ site: s.nullable(s.object({ id: s.line(), slug: s.line(), title: s.line() })) }),
  }),

  vaults: route('vaults.list', 'get', '/api/sync/vaults', { tag: 'Sync', summary: 'Your synced vaults, and ones shared with you', out: s.object({ vaults: s.array(RemoteVault) }) }),
  createVault: route('vaults.create', 'post', '/api/sync/vaults', {
    tag: 'Sync',
    summary: 'Start syncing a vault',
    body: { name: s.line(120), encryption: s.json(2048) },
    out: s.object({ vault: RemoteVault }),
    status: 201,
  }),
  renameVault: route('vaults.rename', 'patch', '/api/sync/vaults/:vault/name', { tag: 'Sync', summary: 'Rename a vault', body: { name: s.line(120) }, out: Ok }),
  deleteVault: route('vaults.delete', 'delete', '/api/sync/vaults/:vault', { tag: 'Sync', summary: 'Delete a vault from the server, or leave one shared with you', out: Ok }),
  vaultActivity: route('vaults.activity', 'get', '/api/sync/vaults/:vault/activity', {
    tag: 'Sync',
    summary: 'What happened in a vault, newest first',
    query: BEFORE,
    out: s.object({ events: s.array(AuditEvent) }),
  }),
  changes: route('vaults.changes', 'get', '/api/sync/vaults/:vault/changes', {
    tag: 'Sync',
    summary: 'Files changed since a revision',
    description: 'Only files you can read are listed. When `epoch` differs from the last one you saw, what you can read changed: list again from 0.',
    query: {
      since: s.optional(s.integer('The last revision this device has. 0 for everything')),
      client: s.optional(s.integer('The sync protocol the client speaks. 2 and up understands folder rules')),
    },
    out: s.object({
      rev: s.number(),
      more: s.bool('There are more: ask again from rev'),
      changes: s.array(Change),
      epoch: s.optional(s.number('Changes whenever the vault’s folder rules do')),
    }),
    perPath: true,
  }),
  readFile: route('vaults.readFile', 'get', '/api/sync/vaults/:vault/file', { tag: 'Sync', summary: 'A file’s bytes', query: PATH, out: s.unknown('The file'), download: 'file', perPath: true }),
  writeFile: route('vaults.writeFile', 'put', '/api/sync/vaults/:vault/file', {
    tag: 'Sync',
    summary: 'Save a file',
    description: 'The body is the file’s bytes. `base` is the hash this device last saw, so a change made elsewhere since is a 409, never lost.',
    query: { ...PATH, base: s.optional(s.exact(64)), hash: s.optional(s.exact(64, 'For encrypted vaults: the hash of the plain file')), agent: s.optional(s.line(80, 'The agent that wrote it')) },
    raw: 'bytes',
    out: Saved,
    perPath: true,
  }),
  versions: route('vaults.versions', 'get', '/api/sync/vaults/:vault/versions', {
    tag: 'Sync',
    summary: 'A file’s history, newest first',
    description: 'Every saved version still kept, with who saved it. A burst of saves by one person is one version.',
    query: PATH,
    out: s.object({ versions: s.array(FileVersion) }),
    perPath: true,
  }),
  version: route('vaults.version', 'get', '/api/sync/vaults/:vault/version', {
    tag: 'Sync',
    summary: 'One older version’s bytes',
    query: { ...PATH, id: s.integer('The version’s id from the history') },
    out: s.unknown('The file as it was'),
    download: 'file',
    perPath: true,
  }),
  deleteFile: route('vaults.deleteFile', 'delete', '/api/sync/vaults/:vault/file', {
    tag: 'Sync',
    summary: 'Delete a file',
    query: { ...PATH, base: s.optional(s.exact(64)), proof: s.optional(s.exact(4200, 'Encrypted vaults: a sealed proof of the delete, base64, which other devices check')) },
    out: Saved,
    perPath: true,
  }),

  people: route('sharing.people', 'get', '/api/sync/vaults/:vault/people', {
    tag: 'Sharing',
    summary: 'Who a vault is shared with, and open invites',
    description: 'A guest gets only the owner and themselves.',
    out: s.object({ members: s.array(Member), invites: s.array(PendingInvite), you: s.optional(s.object({ id: s.line(), role: Role })) }),
    perPath: true,
  }),
  invite: route('sharing.invite', 'post', '/api/sync/vaults/:vault/invites', {
    tag: 'Sharing',
    summary: 'Invite someone to a vault by email',
    body: { email: s.line(300), role: s.optional(ShareRole) },
    out: s.object({ invite: NewInvite }),
    status: 201,
  }),
  setRole: route('sharing.setRole', 'put', '/api/sync/vaults/:vault/people/:user/role', {
    tag: 'Sharing',
    summary: 'Change what someone a vault is shared with may do',
    description: 'The owner sets any role. A manager sets editors and viewers.',
    body: { role: ShareRole },
    out: Ok,
  }),
  rules: route('sharing.rules', 'get', '/api/sync/vaults/:vault/rules', {
    tag: 'Sharing',
    summary: 'Folder rules: who may do what in which folder',
    description: 'The owner and managers get every rule. Anyone else gets the rules that open or narrow folders for them, never the ones that hide a folder.',
    out: s.object({ rules: s.array(FolderRule), epoch: s.number() }),
    perPath: true,
  }),
  setRule: route('sharing.setRule', 'put', '/api/sync/vaults/:vault/rules', {
    tag: 'Sharing',
    summary: 'Give someone, or everyone, a role in one folder',
    description:
      'The deepest rule that applies wins (in one folder, a rule naming the person beats the one for everyone), then their vault role. Rules for everyone (*) don’t apply to managers. A role of null (or none given) takes the rule away. Owners and managers, plain vaults only.',
    body: { folder: s.line(1000), who: s.line(64), role: s.nullable(RuleRole) },
    out: Ok,
  }),
  moveRules: route('sharing.moveRules', 'post', '/api/sync/vaults/:vault/rules/move', {
    tag: 'Sharing',
    summary: 'A folder was renamed or moved: its rules go with it',
    description: 'Send it before the renamed files sync, so they never show up unprotected.',
    body: { from: s.line(1000), to: s.line(1000) },
    out: s.object({ moved: s.number() }),
  }),
  cancelInvite: route('sharing.cancelInvite', 'delete', '/api/sync/vaults/:vault/invites/:invite', { tag: 'Sharing', summary: 'Cancel an invite', out: Ok }),
  removePerson: route('sharing.remove', 'delete', '/api/sync/vaults/:vault/people/:user', {
    tag: 'Sharing',
    // Signed in only: leaving is always allowed, even when the vault's workspace asks for two-step sign-in first
    guard: 'user',
    summary: 'Remove someone from a vault, or leave it',
    out: Ok,
  }),
  myInvites: route('sharing.myInvites', 'get', '/api/sync/invites', {
    tag: 'Sharing',
    summary: 'Invites waiting for you',
    out: s.object({ invites: s.array(InviteForMe), confirmed: s.bool('Your email is confirmed, so invites show'), canConfirm: s.bool('The server can send the confirmation email') }),
  }),
  acceptInvite: route('sharing.accept', 'post', '/api/sync/invites/:invite/accept', { tag: 'Sharing', summary: 'Join a vault you were invited to', body: InviteProof, out: Answered }),
  declineInvite: route('sharing.decline', 'post', '/api/sync/invites/:invite/decline', { tag: 'Sharing', summary: 'Turn an invite down', body: InviteProof, out: Answered }),

  workspaceInvites: route('workspaces.invites', 'get', '/api/workspace-invites', {
    tag: 'Workspaces',
    summary: 'Invites to workspaces waiting for this account. Shown once its address is confirmed, when the server can confirm addresses.',
    out: s.object({ invites: s.array(s.object({ id: s.line(), workspace: s.line(), role: s.oneOf(['owner', 'admin', 'member', 'viewer']) })), confirmed: s.bool() }),
  }),
  workspace: route('workspaces.get', 'get', '/api/workspaces/:workspace', {
    tag: 'Workspaces',
    summary: 'A workspace’s rules, email domains and vaults. Members only; admins also see the records to add.',
    out: s.object({
      workspace: s.named(
        'Workspace',
        s.object({
          id: s.line(),
          name: s.line(),
          role: s.oneOf(['owner', 'admin', 'member', 'viewer']),
          settings: WorkspaceSettings,
          domains: s.array(WorkspaceDomain),
          vaults: s.array(s.object({ id: s.line(), name: s.line(), owner: s.line() })),
        }),
      ),
    }),
  }),
  updateWorkspace: route('workspaces.update', 'patch', '/api/workspaces/:workspace', {
    tag: 'Workspaces',
    summary: 'Change a workspace’s rules. Owners and admins.',
    body: { requireTwoStep: s.optional(s.bool()), insideOnly: s.optional(s.bool()), activityDays: s.optional(s.integer()) },
    out: s.object({ settings: WorkspaceSettings }),
  }),
  addWorkspaceDomain: route('workspaces.domains.add', 'post', '/api/workspaces/:workspace/domains', {
    tag: 'Workspaces',
    summary: 'Start proving the workspace owns an email domain. Answers the TXT record to add.',
    body: { domain: s.line(253) },
    out: s.object({ domain: WorkspaceDomain }),
  }),
  verifyWorkspaceDomain: route('workspaces.domains.verify', 'post', '/api/workspaces/:workspace/domains/:domain/verify', {
    tag: 'Workspaces',
    summary: 'Check the domain’s TXT record',
    out: s.object({ domain: WorkspaceDomain }),
  }),
  removeWorkspaceDomain: route('workspaces.domains.remove', 'delete', '/api/workspaces/:workspace/domains/:domain', {
    tag: 'Workspaces',
    summary: 'Stop using an email domain',
    out: s.object({ ok: s.literal(true) }),
  }),
  workspaceSso: route('workspaces.sso.get', 'get', '/api/workspaces/:workspace/sso', {
    tag: 'Workspaces',
    summary: 'The workspace’s single sign-on, and the addresses to give its identity provider. Owners and admins.',
    out: s.object({
      sso: s.nullable(
        s.named(
          'WorkspaceSso',
          s.object({ protocol: s.oneOf(['oidc', 'saml']), domain: s.line(), issuer: s.line(2000), ssoOnly: s.bool('Members in the domain can only sign in with single sign-on') }),
        ),
      ),
      setup: s.object({
        redirectUri: s.line(2000, 'OIDC: the sign-in redirect URI'),
        acsUrl: s.line(2000, 'SAML: the assertion consumer service URL'),
        entityId: s.line(2000, 'SAML: the audience (service provider entity id)'),
      }),
    }),
  }),
  setWorkspaceSso: route('workspaces.sso.set', 'put', '/api/workspaces/:workspace/sso', {
    tag: 'Workspaces',
    summary: 'Set up or replace single sign-on for a verified domain. Owners, after entering their password.',
    body: {
      domain: s.line(253),
      protocol: s.oneOf(['oidc', 'saml']),
      issuer: s.line(2000, 'OIDC: the issuer URL. SAML: the identity provider’s entity id.'),
      clientId: s.optional(s.line(500)),
      clientSecret: s.optional(s.line(2000)),
      entryPoint: s.optional(s.line(2000, 'SAML: the identity provider’s sign-in URL')),
      cert: s.optional(s.text(20_000, 'SAML: the identity provider’s signing certificate, PEM')),
    },
    out: s.object({ ok: s.literal(true) }),
  }),
  removeWorkspaceSso: route('workspaces.sso.remove', 'delete', '/api/workspaces/:workspace/sso', {
    tag: 'Workspaces',
    summary: 'Turn single sign-on off. Owners, after entering their password.',
    out: Ok,
  }),
  setSsoOnly: route('workspaces.sso.only', 'patch', '/api/workspaces/:workspace/sso', {
    tag: 'Workspaces',
    summary: 'Make single sign-on the only way in for members in the domain. Owners who have signed in with it.',
    body: { ssoOnly: s.bool() },
    out: Ok,
  }),
  workspaceScim: route('workspaces.scim.get', 'get', '/api/workspaces/:workspace/scim', {
    tag: 'Workspaces',
    summary: 'Whether the workspace’s directory provisions its people (SCIM), and the address to give it. Owners and admins.',
    out: s.object({ scim: s.nullable(s.object({ createdAt: s.integer(), lastUsedAt: s.nullable(s.integer()) })), baseUrl: s.line(2000, 'The SCIM base URL for the directory') }),
  }),
  newScimToken: route('workspaces.scim.token', 'post', '/api/workspaces/:workspace/scim', {
    tag: 'Workspaces',
    summary: 'Make the directory’s bearer token, replacing any old one. Shown once. Owners, after entering their password.',
    out: s.object({ token: s.line(200) }),
  }),
  removeScim: route('workspaces.scim.remove', 'delete', '/api/workspaces/:workspace/scim', {
    tag: 'Workspaces',
    summary: 'Stop the directory provisioning people. Those it added stay. Owners, after entering their password.',
    out: Ok,
  }),
  ssoExchange: route('sso.exchange', 'post', '/api/sso/exchange', {
    tag: 'Account',
    auth: 'none',
    summary: 'Trade the one-time code from a single sign-on for a session. The answer’s set-auth-token header holds the token.',
    body: { code: s.line(200), verifier: s.line(200) },
    out: s.object({ user: User }),
  }),
  workspaceActivity: route('workspaces.activity', 'get', '/api/workspaces/:workspace/activity', {
    tag: 'Workspaces',
    summary: 'Who joined, left, signed in and changed roles, and every change to the rules, newest first. Owners and admins.',
    query: { ...BEFORE, ...ACTIVITY_FILTER },
    out: s.object({ events: s.array(AuditEvent) }),
  }),
  exportWorkspaceActivity: route('workspaces.activity.export', 'get', '/api/workspaces/:workspace/activity/export', {
    tag: 'Workspaces',
    summary: 'Download the workspace’s activity as CSV or JSON, with the same filters, up to 50,000 events. Owners and admins.',
    query: { format: s.oneOf(['csv', 'json']), ...ACTIVITY_FILTER },
    out: s.unknown('A CSV or JSON file of events, newest first'),
    download: 'hatch-activity.csv',
  }),
  activityStream: route('workspaces.stream.get', 'get', '/api/workspaces/:workspace/stream', {
    tag: 'Workspaces',
    summary: 'Where the workspace’s activity is sent as it happens (to a SIEM), if anywhere. Owners and admins; admins see only its origin.',
    out: s.object({ stream: s.nullable(ActivityStream) }),
  }),
  setActivityStream: route('workspaces.stream.set', 'put', '/api/workspaces/:workspace/stream', {
    tag: 'Workspaces',
    summary: 'Send each new activity event to this https address, signed like form webhooks. The signing secret is in the answer only when it’s new. Owners, after entering their password.',
    body: { url: s.line(2000) },
    out: s.object({ stream: ActivityStream, secret: s.optional(s.line(200)) }),
  }),
  removeActivityStream: route('workspaces.stream.remove', 'delete', '/api/workspaces/:workspace/stream', {
    tag: 'Workspaces',
    summary: 'Stop sending activity. Owners, after entering their password.',
    out: Ok,
  }),
  testActivityStream: route('workspaces.stream.test', 'post', '/api/workspaces/:workspace/stream/test', { tag: 'Workspaces', summary: 'Send a test event now. Owners and admins.', out: Ok }),
  moveVault: route('vaults.workspace', 'put', '/api/sync/vaults/:vault/workspace', {
    tag: 'Workspaces',
    summary: 'Share a vault you made with a workspace you manage, or take it back (workspace: null)',
    body: { workspace: s.nullable(s.line()) },
    out: s.object({ ok: s.literal(true) }),
  }),
  liveTicket: route('live.ticket', 'post', '/api/live/ticket', {
    tag: 'Live editing',
    summary: 'A one-time ticket to open a live editing connection',
    body: { device: s.line(200) },
    out: s.object({ ticket: s.line(200) }),
  }),
}

export type Routes = typeof routes
export type RouteName = keyof Routes
/** What a route answers when it works */
export type Out<R> = R extends Route<string, Shape, Shape, infer O> ? O : never
/** What a route's body takes */
export type BodyOf<R> = R extends Route<string, Shape, infer B, unknown> ? { [K in keyof B]?: Infer<B[K]> } : never
/** What a route's query takes */
export type QueryOf<R> = R extends Route<string, infer Q, Shape, unknown> ? ObjectOf<Q> : never
export type ParamsOf<R> = R extends Route<infer P, Shape, Shape, unknown> ? Record<P, string> : never
export type ApiErrorBody = Infer<typeof ApiError>
