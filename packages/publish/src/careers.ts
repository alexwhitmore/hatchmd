import { esc } from '@hatch/text'
import type { Page } from './templates.ts'

/**
 * Careers sites: job posts are notes, the site lists open roles by team,
 * and each role has an application form that posts to the Hatch server
 * hosting the site. The server checks applications against jobs.json,
 * which this file writes, so a form can't apply to a role that isn't open.
 */

export interface Job {
  /** Stable id: the page's address, like "jobs/designer" */
  id: string
  title: string
  team: string
  location: string
  employment: string
  salary: string
  open: boolean
  /** Extra questions, each answered in a text box */
  questions: string[]
  /** Accept applications through the site */
  apply: boolean
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '')
/** The folder a job post sits in directly, like Careers/Jobs/Designer.md */
const JOB_FOLDER = /^(jobs?|roles?|openings?|positions?|open roles)$/i

/** A note is a job post if it says so (`type: job`) or sits in a folder named Jobs, Roles, Openings or Positions */
export function jobFrom(fm: Record<string, unknown>, folder: string, url: string, title: string): Job | null {
  const isJob = str(fm.type).toLowerCase() === 'job' || JOB_FOLDER.test(folder.split('/').pop() ?? '')
  if (!isJob) return null
  const status = str(fm.status).toLowerCase()
  const questions = (Array.isArray(fm.questions) ? fm.questions : [])
    .map((q) => str(q))
    .filter(Boolean)
    .slice(0, 10)
    .map((q) => q.slice(0, 300))
  return {
    id: url.replace(/\/$/, ''),
    title,
    team: str(fm.team) || str(fm.department) || 'Other',
    location: str(fm.location) || (fm.remote === true ? 'Remote' : ''),
    employment: str(fm.employment) || str(fm.commitment) || '',
    salary: str(fm.salary) || str(fm.compensation) || '',
    open: !['closed', 'filled', 'paused', 'draft'].includes(status),
    questions,
    apply: fm.apply !== false,
  }
}

const meta = (j: Job) => [j.location, j.employment, j.salary].filter(Boolean)

/** The list of open roles, grouped by team, with filters that work without the script too */
export function jobBoard(jobs: { job: Job; page: Page }[], root: string): string {
  const open = jobs.filter((j) => j.job.open)
  if (!open.length) return '<p class="empty">There are no open roles right now. Check back soon.</p>'
  const teams = [...new Set(open.map((j) => j.job.team))].sort()
  const locations = [...new Set(open.map((j) => j.job.location).filter(Boolean))].sort()
  const select = (id: string, label: string, all: string, values: string[]) =>
    values.length > 1
      ? `<label class="job-filter"><span>${label}</span><select id="${id}"><option value="">${all}</option>${values.map((v) => `<option>${esc(v)}</option>`).join('')}</select></label>`
      : ''
  const groups = teams
    .map((team) => {
      const items = open.filter((j) => j.job.team === team).sort((a, b) => a.job.title.localeCompare(b.job.title))
      return `<section class="job-team" data-team="${esc(team)}"><h2>${esc(team)} <small>${items.length}</small></h2><ul class="jobs">${items
        .map(
          ({ job, page }) =>
            `<li data-location="${esc(job.location)}"><a href="${root}${page.url}"><span class="job-title">${esc(job.title)}</span><span class="job-meta">${meta(job).map(esc).join(' · ')}</span></a></li>`,
        )
        .join('')}</ul></section>`
    })
    .join('')
  const filters = select('f-team', 'Team', 'All teams', teams) + select('f-loc', 'Location', 'All locations', locations)
  return `${filters ? `<div class="job-filters" hidden>${filters}<p class="job-count" role="status" aria-live="polite"></p></div>` : ''}<div class="job-board">${groups}</div>`
}

/** Shows the filters and applies them. Without it, every role is simply listed. */
export const CAREERS_JS = `(()=>{const f=document.querySelector('.job-filters');if(!f)return;f.hidden=false;const t=document.getElementById('f-team'),l=document.getElementById('f-loc'),c=f.querySelector('.job-count');const run=()=>{let n=0;document.querySelectorAll('.job-team').forEach(s=>{let k=0;s.querySelectorAll('li').forEach(li=>{const ok=(!t||!t.value||s.dataset.team===t.value)&&(!l||!l.value||li.dataset.location===l.value);li.hidden=!ok;if(ok)k++});s.hidden=!k;n+=k});c.textContent=n===1?'1 open role':n+' open roles'};t&&t.addEventListener('change',run);l&&l.addEventListener('change',run);run()})();`

/** A job's page: the post, its details, and the application form when the site is hosted */
export function jobPage(page: Page, job: Job, root: string, hosted: boolean): string {
  const html = page.html.replace(/^<h1 id="[^"]*">(?:<a class="anchor"[^>]*>#<\/a>)?[\s\S]*?<\/h1>\n?/, '')
  const chips = [job.team, ...meta(job)]
    .filter(Boolean)
    .map((m) => `<span class="chip">${esc(m)}</span>`)
    .join('')
  const canApply = hosted && job.open && job.apply
  const form = canApply
    ? `<section class="apply" id="apply" aria-labelledby="apply-h">
<h2 id="apply-h">Apply for this role</h2>
<form method="post" action="${root}__apply" enctype="multipart/form-data">
<input type="hidden" name="job" value="${esc(job.id)}">
<label class="hp" aria-hidden="true">Leave this empty <input name="website" tabindex="-1" autocomplete="off"></label>
<div class="field"><label for="a-name">Full name</label><input id="a-name" name="name" required autocomplete="name" maxlength="200"></div>
<div class="field"><label for="a-email">Email</label><input id="a-email" name="email" type="email" required autocomplete="email" maxlength="254"></div>
<div class="field"><label for="a-phone">Phone <small>optional</small></label><input id="a-phone" name="phone" type="tel" autocomplete="tel" maxlength="40"></div>
<div class="field"><label for="a-links">Links <small>optional: LinkedIn, portfolio, GitHub</small></label><textarea id="a-links" name="links" rows="2" maxlength="1000"></textarea></div>
<div class="field"><label for="a-resume">Resume <small>PDF or Word, up to 5 MB</small></label><input id="a-resume" name="resume" type="file" required accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"></div>
${job.questions.map((q, i) => `<div class="field"><label for="a-q${i}">${esc(q)}</label><textarea id="a-q${i}" name="q${i}" rows="4" maxlength="5000"></textarea></div>`).join('\n')}
<label class="consent"><input type="checkbox" class="h-checkbox" name="consent" value="yes" required> I agree that my application can be kept and read by the people hiring for this role.</label>
<button type="submit">Send application</button>
</form>
</section>`
    : !job.open
      ? `<p class="closed" role="note">This role is closed and isn’t taking applications.</p>`
      : ''
  return `<article class="note job">
<header class="note-head"><p class="back"><a href="${root}">All open roles</a></p><h1>${esc(job.title)}</h1>${chips ? `<p class="chips">${chips}</p>` : ''}${canApply ? `<p><a class="apply-jump" href="#apply">Apply</a></p>` : ''}</header>
<div class="prose">
${html}
</div>
${form}
</article>`
}

/** What the server checks applications against */
export function jobsJson(jobs: Job[]): string {
  return JSON.stringify({ jobs: jobs.map((j) => ({ id: j.id, title: j.title, open: j.open && j.apply, questions: j.questions })) })
}

export const CAREERS_CSS = `
.job-filters{display:flex;flex-wrap:wrap;align-items:flex-end;gap:12px;margin:0 0 24px}
.job-filter{display:flex;flex-direction:column;gap:6px;font-size:var(--h-text-ui);font-weight:var(--h-weight-medium);color:var(--h-text-muted)}
.job-filter select{width:200px}
.job-count{margin:0 0 6px auto;color:var(--h-text-faint);font-size:var(--h-text-ui);font-variant-numeric:tabular-nums}
.job-team{margin:0 0 28px}
.job-team h2{display:flex;align-items:center;gap:6px;font-size:var(--h-text-ui);font-weight:var(--h-weight-medium);margin:0 0 4px;color:var(--h-text-faint)}
.job-team h2 small{font-size:inherit;font-weight:inherit;font-variant-numeric:tabular-nums}
.jobs{list-style:none;margin:0 -12px;padding:0}
.jobs a{display:flex;justify-content:space-between;align-items:center;gap:16px;padding:12px;border-radius:var(--h-radius);text-decoration:none;color:var(--h-text);transition:background var(--h-dur-1) var(--h-ease)}
.jobs a:hover{background:var(--h-bg-subtle)}
.job-title{font-size:var(--h-text-md);font-weight:var(--h-weight-medium)}
.job-meta{color:var(--h-text-muted);font-size:var(--h-text-base);text-align:right}
@media(max-width:600px){.jobs a{flex-direction:column;align-items:flex-start;gap:2px}.job-meta{text-align:left}.job-filter,.job-filter select{width:100%}}
.job .back{margin:0 0 16px;font-size:var(--h-text-base)}
.job .back a{color:var(--h-text-muted);text-decoration:none}
.job .back a:hover{color:var(--h-text)}
.job .back a::before{content:"← "}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin:4px 0 0}
.job .note-head{margin-bottom:32px}
.job .note-head p:last-child{margin:20px 0 0}
.apply{margin:48px 0 0;padding:24px;border:1px solid var(--h-border);border-radius:var(--h-radius-xl);background:var(--h-bg-subtle)}
.apply h2{margin:0 0 20px;font-size:var(--h-text-lg);font-weight:var(--h-weight-medium);letter-spacing:-.01em}
.apply .field{display:flex;flex-direction:column;gap:6px;margin:0 0 16px}
.apply label{font-weight:var(--h-weight-medium);font-size:var(--h-text-base)}
.apply label small{font-weight:var(--h-weight-regular);color:var(--h-text-muted);font-size:var(--h-text-ui);margin-left:4px}
.apply .consent{display:flex;gap:10px;align-items:flex-start;font-weight:var(--h-weight-regular);margin:4px 0 20px;color:var(--h-text-muted);line-height:1.5}
.closed{margin:40px 0 0;padding:12px 16px;border-radius:var(--h-radius-lg);background:var(--h-bg-subtle);border:1px solid var(--h-border);color:var(--h-text-muted)}
`
