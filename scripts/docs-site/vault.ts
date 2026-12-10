// Turns the repo's docs/ folder into the vault Hatch's own docs site is built from.
// The order, sections and site settings live in docs/site/nav.json, so the
// published site never drifts from the Markdown in the repo.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { basename, dirname, join, posix, relative } from 'node:path'
import { headingId } from '../../packages/markdown/src/slug.ts'

type Nav = {
  /** The folder the site is published from, inside the vault */
  folder: string
  /** Fields copied into .hatch/site.json as they are */
  site: Record<string, unknown>
  /** The landing page, a file in docs/ with `layout: home` */
  home: string
  /** An HTML file in docs/ drawn as the home page in place of the note's own layout. The note still gives the title and description */
  homeHtml?: string
  /**
   * Pages drawn from an HTML file in docs/, outside the sidebar, like the examples gallery. Each becomes a blank note
   * at the top of the site folder (its address is its title, made lowercase), that names the file as its `html`
   */
  htmlPages?: { title: string; description?: string; html: string }[]
  /** The link preview picture (X, Slack) for every page, a file in docs/. 1200 by 630 */
  image?: string
  /** Sidebar groups in order. Each page is a file in docs/ */
  sections: { title: string; pages: string[] }[]
  /** Old addresses that moved, as { from, to } site paths */
  redirects?: { from: string; to: string }[]
  /** When set, links to repo files outside the site point here, like https://github.com/acme/app/blob/main */
  repo?: string
  /**
   * An API reference built from an OpenAPI spec in the repo, after the sections. `spec` is a path from the repo
   * root; the rest goes into site.json's `openapi` as it is (see docs/docs-sites.md)
   */
  openapi?: { spec: string; title?: string; servers?: string[]; tryIt?: boolean; tryAnyServer?: boolean; languages?: string[] }
}

export type DocsVault = { files: Map<string, string | Uint8Array>; problems: string[] }

/** The h1 of a page, as its title: the file name of its note */
export function titleOf(text: string, file: string): string {
  const h1 = /^#\s+(.+)$/m.exec(text.replace(/^---\n[\s\S]*?\n---\n/, ''))?.[1]
  const raw = (h1 ?? basename(file, '.md')).replace(/`/g, '').trim()
  // A file name can't hold these, and Obsidian links can't either
  return raw
    .replace(/[/\\:]/g, ' ')
    .replace(/[#^[\]|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Heading text by id, so a GitHub-style #anchor becomes an Obsidian #Heading */
function headings(text: string): Map<string, string> {
  const out = new Map<string, string>()
  let fence = false
  for (const line of text.split('\n')) {
    if (/^(```|~~~)/.test(line)) fence = !fence
    const m = !fence && /^#{2,6}\s+(.+?)\s*#*$/.exec(line)
    if (m) {
      const plain = m[1]!.replace(/`/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      if (!out.has(headingId(plain))) out.set(headingId(plain), plain)
    }
  }
  return out
}

/** Components whose insides are Markdown: their links and pictures are converted like the page's */
const MARKDOWN_BLOCKS = new Set(['steps', 'tabs', 'columns', 'preview'])

/** For each line, whether it's inside a code block (or is one's fence), leaving the insides of Markdown components out */
export function codeLines(text: string): boolean[] {
  const out: boolean[] = []
  let code: string | null = null
  const blocks: string[] = []
  for (const line of text.split('\n')) {
    const m = /^\s*(`{3,}|~{3,})\s*([\w-]*)/.exec(line)
    if (code !== null) {
      out.push(true)
      if (m && m[1] === code && !m[2]) code = null
    } else if (m && !m[2] && blocks.at(-1) === m[1]) {
      blocks.pop()
      out.push(false)
    } else if (m && MARKDOWN_BLOCKS.has(m[2]!)) {
      blocks.push(m[1]!)
      out.push(false)
    } else if (m) {
      code = m[1]!
      out.push(true)
    } else out.push(false)
  }
  return out
}

/** A guide's "In the code" section is for people working on Hatch: the site leaves it out, GitHub still shows it */
export function forReaders(text: string): string {
  return text.replace(/^## In the code\n[\s\S]*?(?=^## |(?![\s\S]))/m, '').replace(/\n+$/, '\n')
}

export function buildDocsVault(root: string): DocsVault {
  const docs = join(root, 'docs')
  const nav = JSON.parse(readFileSync(join(docs, 'site/nav.json'), 'utf8')) as Nav
  const files = new Map<string, string | Uint8Array>()
  const problems: string[] = []
  const read = (file: string) => readFileSync(join(docs, file), 'utf8')

  // Every page, where its note goes and what it's called
  const pages = new Map<string, { title: string; note: string; order: number }>()
  nav.sections.forEach((section, s) => {
    section.pages.forEach((file, i) => {
      if (!existsSync(join(docs, file))) return problems.push(`docs/site/nav.json lists ${file}, which isn't in docs/.`)
      if (pages.has(file)) return problems.push(`docs/site/nav.json lists ${file} twice.`)
      const title = titleOf(read(file), file)
      pages.set(file, { title, note: `${nav.folder}/${s + 1} ${section.title}/${title}.md`, order: i + 1 })
    })
  })
  const titles = [...pages.values()].map((p) => p.title)
  for (const t of new Set(titles)) if (titles.filter((x) => x === t).length > 1) problems.push(`Two pages are called "${t}". Give one a different first heading.`)
  const heads = new Map([...pages.keys()].map((f) => [f, headings(read(f))]))

  const images = new Set<string>()
  const convert = (text: string, file: string) => {
    const from = dirname(file)
    const inCodeBlock = codeLines(text)
    return text
      .split('\n')
      .map((line, n) => {
        if (inCodeBlock[n]) return line
        // Links and pictures written inside `code` stay as written
        return prose(line)
      })
      .join('\n')

    function prose(text: string) {
      let line = text
      const inCode = (at: number) => [...line.matchAll(/`+[^`]*`+/g)].some((m) => at >= m.index && at < m.index + m[0].length)
      // Pictures: copied in beside the pages, with GitHub's light and dark marks kept
      line = line.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (all, alt: string, src: string, at0: number) => {
        if (/^[a-z]+:/i.test(src) || inCode(at0)) return all
        const [path, mode] = src.split('#') as [string, string | undefined]
        const at = posix.normalize(posix.join(from, path))
        if (!existsSync(join(docs, at))) {
          problems.push(`${file} shows ${src}, which isn't in docs/.`)
          return all
        }
        images.add(at)
        return `![${alt}](${encodeURI(`${nav.folder}/${at}`)}${mode ? `#${mode}` : ''})`
      })
      // Links between pages become [[links]]. Links to the rest of the repo keep their words
      return line.replace(/(?<!!)\[([^\]]+)\]\(([^)\s]+)\)/g, (all, label: string, target: string, at0: number) => {
        if (/^([a-z]+:|#)/i.test(target) || inCode(at0)) return all
        const [path, hash] = target.split('#') as [string, string | undefined]
        const at = posix.normalize(posix.join(from, path))
        const page = pages.get(at)
        if (page) {
          const heading = hash ? heads.get(at)?.get(hash) : undefined
          if (hash && !heading) problems.push(`${file} links to ${target}, but ${at} has no heading with that id.`)
          return `[[${page.title}${heading ? `#${heading}` : ''}|${label}]]`
        }
        if (!existsSync(join(docs, at)) && !existsSync(join(docs, at.replace(/\/$/, '')))) problems.push(`${file} links to ${target}, which isn't in the repo.`)
        return nav.repo ? `[${label}](${nav.repo}/${posix.normalize(posix.join('docs', at))})` : label
      })
    }
  }

  for (const [file, page] of pages) {
    const body = forReaders(read(file).replace(/^#\s+.+\n+/, ''))
    files.set(page.note, `---\norder: ${page.order}\n---\n${convert(body, file)}`)
  }
  files.set(`${nav.folder}/index.md`, convert(read(nav.home), nav.home))
  let landing = nav.site.landing as Record<string, unknown> | undefined
  // HTML files go beside the pages, and their pictures with theirs
  const htmlFile = (file: string) =>
    read(file).replace(/(<img\b[^>]*\ssrc=")([^"]+)"/g, (all, head: string, src: string) => {
      if (/^([a-z]+:|\/)/i.test(src)) return all
      const at = posix.normalize(posix.join(dirname(file), src))
      if (!existsSync(join(docs, at))) {
        problems.push(`${file} shows ${src}, which isn't in docs/.`)
        return all
      }
      images.add(at)
      return `${head}${at}"`
    })
  if (nav.homeHtml) {
    files.set(`${nav.folder}/home.html`, htmlFile(nav.homeHtml))
    landing = { ...landing, html: `${nav.folder}/home.html` }
  }
  for (const page of nav.htmlPages ?? []) {
    if (!existsSync(join(docs, page.html))) {
      problems.push(`docs/site/nav.json names the page ${page.html}, which isn't in docs/.`)
      continue
    }
    const name = basename(page.html)
    if (name === 'home.html' || /[/\\]/.test(page.title) || files.has(`${nav.folder}/${name}`) || files.has(`${nav.folder}/${page.title}.md`)) {
      problems.push(`docs/site/nav.json's page ${page.html} ("${page.title}") would replace another page. Give it its own file name and a title without slashes.`)
      continue
    }
    files.set(`${nav.folder}/${name}`, htmlFile(page.html))
    const fm = [`title: ${JSON.stringify(page.title)}`, ...(page.description ? [`description: ${JSON.stringify(page.description)}`] : []), 'layout: blank', `html: ${name}`, 'unlisted: true']
    files.set(`${nav.folder}/${page.title}.md`, `---\n${fm.join('\n')}\n---\n`)
  }
  // The link preview picture goes with the other pictures
  let image: string | undefined
  if (nav.image) {
    if (!existsSync(join(docs, nav.image))) problems.push(`docs/site/nav.json names the image ${nav.image}, which isn't in docs/.`)
    else {
      images.add(nav.image)
      image = `${nav.folder}/${nav.image}`
    }
  }
  for (const img of images) files.set(`${nav.folder}/${img}`, readFileSync(join(docs, img)))
  // The spec goes in the vault beside the pages, and the reference after the last section
  let openapi: Record<string, unknown> | undefined
  if (nav.openapi) {
    if (!existsSync(join(root, nav.openapi.spec))) problems.push(`docs/site/nav.json names the spec ${nav.openapi.spec}, which isn't in the repo.`)
    else {
      files.set(`${nav.folder}/api/openapi.json`, readFileSync(join(root, nav.openapi.spec), 'utf8'))
      openapi = { ...nav.openapi, spec: 'api/openapi.json', folder: `${nav.sections.length + 1} API reference` }
    }
  }
  const site = {
    ...nav.site,
    ...(landing ? { landing } : {}),
    ...(image ? { image } : {}),
    kind: 'docs',
    folders: [nav.folder],
    home: `${nav.folder}/index.md`,
    ...(nav.redirects?.length ? { redirects: nav.redirects } : {}),
    ...(openapi ? { openapi } : {}),
  }
  files.set('.hatch/site.json', `${JSON.stringify(site, null, 2)}\n`)
  // Components the pages show (docs/site/components), like the live GitHub card on the components page
  const own = join(docs, 'site/components')
  if (existsSync(own)) for (const f of readdirSync(own).filter((n) => n.endsWith('.yaml'))) files.set(`.hatch/components/${f}`, read(`site/components/${f}`))
  return { files, problems }
}

/** User guides in docs/ that the site leaves out, so a new guide isn't forgotten */
export function unlisted(root: string): string[] {
  const docs = join(root, 'docs')
  const nav = JSON.parse(readFileSync(join(docs, 'site/nav.json'), 'utf8')) as Nav & { internal?: string[] }
  const listed = new Set([...nav.sections.flatMap((s) => s.pages), nav.home, ...(nav.internal ?? [])])
  return readdirSync(docs)
    .filter((f) => f.endsWith('.md') && statSync(join(docs, f)).isFile())
    .map((f) => relative(docs, join(docs, f)))
    .filter((f) => !listed.has(f))
}
