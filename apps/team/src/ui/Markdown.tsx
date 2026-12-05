import { markdownToHtml, PLAIN_HOOKS, sanitizeHtml } from '@hatch/text'
import { useLayoutEffect, useMemo, useRef } from 'react'
import { routeHref, useSession } from './state.ts'

/**
 * A chat message's Markdown as HTML, through Hatch's text engine and its
 * sanitizer. [[Links]] go to the task, doc or channel they name.
 */
export function Markdown({ text, from, members }: { text: string; from: string; members: readonly string[] }) {
  const { team } = useSession()
  const html = useMemo(() => {
    const hooks = {
      ...PLAIN_HOOKS,
      link: (target: string) => {
        const to = team.vault.resolveLink(target.split('#')[0]!, from)
        return to ? routeHref({ kind: 'open', path: to }) : null
      },
    }
    const clean = sanitizeHtml(markdownToHtml(text, hooks).html)
    return highlightMentions(clean, members)
  }, [text, from, members, team])
  const el = useRef<HTMLDivElement>(null)
  // Sanitized above: only Hatch's allowed tags and attributes are left
  useLayoutEffect(() => {
    if (el.current) el.current.innerHTML = html
  }, [html])
  return <div ref={el} className="t-md" />
}

/** "@Sam" in text (never inside a tag) gets a quiet mark, for names on the team */
function highlightMentions(html: string, members: readonly string[]): string {
  if (!members.length) return html
  const names = members.map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
  const re = new RegExp(`(^|[\\s(>])@(${names})(?![\\w])`, 'gi')
  return html.replace(/(<[^>]*>)|([^<]+)/g, (_, tag: string | undefined, txt: string | undefined) => tag ?? txt!.replace(re, '$1<span class="t-mention">@$2</span>'))
}
