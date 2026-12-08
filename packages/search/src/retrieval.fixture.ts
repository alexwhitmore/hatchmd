/**
 * A small vault and the questions agents ask of it, for measuring what search
 * hands back: is the right note in the top three, and does its snippet hold
 * the line that answers? Questions are worded the way agents word them, not
 * the way the notes are, on purpose: other tenses, plurals and longer forms.
 */
import type { SearchDoc } from './search.ts'

const bullets = (lines: string[]) => lines.map((l) => `- ${l}`).join('\n')

export const VAULT: SearchDoc[] = [
  {
    id: 'Agent notes/shop.md',
    title: 'Notes for shop',
    path: 'Agent notes',
    body: `Notes for shop\n\nWhat was decided and learned in this repo, kept by you. Hatch gives every agent working here the ones that match its task. Edit or delete lines freely.\n\n${bullets([
      'Update the staging copy after every merge: fetch origin main, check out the new commit detached, then install packages if the lockfile changed.',
      'The local account server holds port 8787. Leave it running and move the test port to 8797 in a throwaway worktree.',
      'When a browser suite fails, rerun it alone and on main before blaming the branch.',
      'Run browser suites one at a time on the laptop: parallel runs cause false keyboard failures from load.',
      'Merge pull requests with a rebase merge once checks pass, one commit per feature.',
      'The desktop app in Applications is a snapshot: rebuild and reinstall it to show new work.',
      'Never stop or restart the assistant service on the staging server. Deploy the shop beside it.',
      'Payments go through the Stripe webhook in apps/server/src/billing.ts, retried by the queue.',
      'Prices are stored in cents as integers, never floats.',
      'The search index is rebuilt at start-up and updated one note at a time.',
      'Image uploads are resized to three widths and their location data is stripped.',
      'Translations live in locales/ as one JSON file per language; English is the source.',
    ])}`,
  },
  {
    id: 'Agent notes/blog.md',
    title: 'Notes for blog',
    path: 'Agent notes',
    body: `Notes for blog\n\nWhat was decided and learned in this repo, kept by you.\n\n${bullets([
      'Deploy the blog with the Pages command from the repo root; the build output is dist/.',
      'Post drafts live in drafts/ and are never published until moved to posts/.',
      'Code blocks use the light theme in both modes, per the owner.',
      'Open graph images are made at build time from the post title.',
    ])}`,
  },
  {
    id: 'Decisions/Database.md',
    title: 'Database',
    path: 'Decisions',
    tags: ['decision'],
    body: 'We chose SQLite with Litestream backups over Postgres. One file, cheap to run, easy to copy. Revisit if writes pass 1,000 a second.',
  },
  {
    id: 'Decisions/Hosting.md',
    title: 'Hosting',
    path: 'Decisions',
    tags: ['decision'],
    body: 'Published sites are hosted on Cloudflare Pages. Custom domains go through Cloudflare for SaaS. The API runs on one small VM.',
  },
  {
    id: 'People/Dana.md',
    title: 'Dana',
    path: 'People',
    body: 'Designer. Prefers short reviews in writing over calls. Owns the design rules and the component kit.',
  },
  {
    id: 'People/Sam.md',
    title: 'Sam',
    path: 'People',
    body: 'Runs support. Sends the weekly list of the bugs customers hit most.',
  },
  {
    id: 'Projects/Onboarding.md',
    title: 'Onboarding',
    path: 'Projects',
    tags: ['project'],
    body: 'First-run screen asks what you are making and picks a starter. Goal: a new person writes their first note in under a minute. Measured 48 seconds in the last test.',
  },
  {
    id: 'Projects/Sync.md',
    title: 'Sync',
    path: 'Projects',
    tags: ['project'],
    body: 'Notes sync through the server with block-level merging. Conflicts keep both versions side by side. Encryption at rest is planned for team vaults.',
  },
  {
    id: 'Meetings/2026-12-01.md',
    title: '2026-12-01 planning',
    path: 'Meetings',
    body: 'Agreed to ship team vaults before the docs kit. Dana reviews the new sidebar. Sam reported that exports fail for notes with emoji in the title.',
  },
  {
    id: 'Meetings/2026-12-04.md',
    title: '2026-12-04 review',
    path: 'Meetings',
    body: 'Exports with emoji titles are fixed. Next: faster start-up on phones, measured on a mid-range Android.',
  },
  {
    id: 'Guides/Releasing.md',
    title: 'Releasing',
    path: 'Guides',
    body: 'Bump the version, write the changelog entry, tag the commit and let the release build sign the desktop app. Releases go out on Tuesdays.',
  },
  {
    id: 'Guides/Testing.md',
    title: 'Testing',
    path: 'Guides',
    body: 'Unit tests run with vitest. Browser suites use Playwright through scripts/check.sh. A test whose bug you cannot name gets deleted.',
  },
  {
    id: 'Daily/2026-12-07.md',
    title: '2026-12-07',
    path: 'Daily',
    body: 'Fixed the flaky sidebar test. Talked to Dana about icons. Need to renew the domain before the 20th.',
  },
]

export interface Question {
  q: string
  /** The note that answers it */
  note: string
  /** Words the answering line holds, so a snippet that shows them answers without a read */
  answer: string
}

export const QUESTIONS: Question[] = [
  { q: 'how do I update the staging copy after merging', note: 'Agent notes/shop.md', answer: 'staging copy' },
  { q: 'which port does the account server use', note: 'Agent notes/shop.md', answer: '8787' },
  { q: 'browser suite failed, what should I check', note: 'Agent notes/shop.md', answer: 'rerun it alone' },
  { q: 'can I run the browser tests in parallel', note: 'Agent notes/shop.md', answer: 'one at a time' },
  { q: 'how are pull requests merged', note: 'Agent notes/shop.md', answer: 'rebase merge' },
  { q: 'why does the installed desktop app not show my changes', note: 'Agent notes/shop.md', answer: 'snapshot' },
  { q: 'is it safe to restart services on the staging server', note: 'Agent notes/shop.md', answer: 'assistant service' },
  { q: 'where is the stripe webhook handled', note: 'Agent notes/shop.md', answer: 'billing.ts' },
  { q: 'how should prices be stored', note: 'Agent notes/shop.md', answer: 'cents' },
  { q: 'resizing uploaded images', note: 'Agent notes/shop.md', answer: 'three widths' },
  { q: 'where do translated strings go', note: 'Agent notes/shop.md', answer: 'locales/' },
  { q: 'deploying the blog', note: 'Agent notes/blog.md', answer: 'Pages command' },
  { q: 'where are unpublished posts kept', note: 'Agent notes/blog.md', answer: 'drafts/' },
  { q: 'why did we pick sqlite instead of postgres', note: 'Decisions/Database.md', answer: 'Litestream' },
  { q: 'where are published sites hosted', note: 'Decisions/Hosting.md', answer: 'Cloudflare Pages' },
  { q: 'how does Dana like reviews', note: 'People/Dana.md', answer: 'in writing' },
  { q: 'who sends the list of customer bugs', note: 'People/Sam.md', answer: 'weekly list' },
  { q: 'onboarding time measurements', note: 'Projects/Onboarding.md', answer: '48 seconds' },
  { q: 'what happens on a sync conflict', note: 'Projects/Sync.md', answer: 'both versions' },
  { q: 'what was decided about team vaults and the docs kit', note: 'Meetings/2026-12-01.md', answer: 'team vaults before' },
  { q: 'were the emoji export failures fixed', note: 'Meetings/2026-12-04.md', answer: 'fixed' },
  { q: 'what day do releases ship', note: 'Guides/Releasing.md', answer: 'Tuesdays' },
  { q: 'which tests should be deleted', note: 'Guides/Testing.md', answer: 'gets deleted' },
  { q: 'renewing the domain', note: 'Daily/2026-12-07.md', answer: 'renew the domain' },
]
