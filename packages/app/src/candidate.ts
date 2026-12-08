import type { NoteMeta } from '@hatch/vault'

/** The folder candidate notes go in, one subfolder per role */
export const CANDIDATES = 'Candidates'
/** A candidate's stages, in order: the board's columns */
export const STAGES = ['Applied', 'Screen', 'Interview', 'Offer', 'Hired', 'Rejected']

/**
 * A candidate note made from an application: it knows who applied and how to
 * reach them. Kept apart from careers.ts so the command list doesn't load
 * publishing code.
 */
export const isCandidate = (n: NoteMeta | null | undefined): n is NoteMeta =>
  !!n && n.path.startsWith('Candidates/') && typeof n.frontmatter.application === 'string' && typeof n.frontmatter.email === 'string'
