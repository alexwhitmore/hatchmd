import { LIVE_WORKER_JS } from './liveScript.ts'
import { viewsWorker } from './viewCounts.ts'

/**
 * The `_worker.js` `hatch-site build` writes for Cloudflare Pages: view counts,
 * live components, or both. Live components come with their files as written,
 * so the worker draws their blocks with the same code the builder used
 * (liveWorker.ts). `headers` are the site's own for every page.
 */
export function siteWorker(o: { views: boolean; live?: Record<string, { file: string; source: string; plugin: boolean }>; headers: Record<string, string> }): string {
  const views = viewsWorker(o.headers)
  if (!o.live) return views
  const lines = [
    '// Made by hatch-site build: live components (docs/components.md, Live data) for this site.',
    `const LIVE_COMPONENTS = ${JSON.stringify(o.live)}`,
    `const LIVE_HEADERS = ${JSON.stringify(o.headers)}`,
    LIVE_WORKER_JS,
  ]
  // The view-count worker, as an object the live part sends pages through
  if (o.views) lines.push(views.replace('export default {', 'const views = {'))
  lines.push(`export default HatchLive.worker(LIVE_COMPONENTS, LIVE_HEADERS, ${o.views ? 'views' : 'null'})`, '')
  return lines.join('\n')
}
