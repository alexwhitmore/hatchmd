import type { SiteConfig } from './config.ts'

/**
 * The words a site says itself (On this page, Search, Previous, Copy page) in the site's language. Hatch knows them
 * in nine languages, and site.json `words` sets any of them, in any language, English included:
 * `"words": { "ja": { "On this page": "このページ" } }`. A note's own text is never touched, only the site around it.
 */

/** The site's own words, in the order each language below lists them */
const PHRASES = [
  'On this page',
  'Search',
  'Search the docs',
  'No results',
  'Results',
  'Pages',
  'Previous',
  'Next',
  'Copy page',
  'Copied',
  'Page copied as Markdown',
  'View as Markdown',
  'Open in Claude',
  'Open in ChatGPT',
  'More ways to use this page',
  'Edit this page',
  'Last updated',
  'Skip to content',
  'This page isn’t here',
  'Go home',
  'Close',
  'Show sidebar',
  'Hide sidebar',
  'More pages',
  'Previous and next',
  'Breadcrumb',
  'Go to page',
  'Move',
] as const

/** Words short enough to also be a page's or a folder's name, changed only in the site's scripts (the search box) */
const SCRIPT_ONLY = new Set(['Results', 'Pages', 'Copied', 'Move'])

const KNOWN: Record<string, string> = {
  ja: '目次|検索|ドキュメントを検索|結果がありません|検索結果|ページ|前へ|次へ|ページをコピー|コピーしました|ページをMarkdownとしてコピーしました|Markdownで表示|Claudeで開く|ChatGPTで開く|このページのその他の使い方|このページを編集|最終更新|本文へスキップ|このページは見つかりません|ホームへ戻る|閉じる|サイドバーを表示|サイドバーを隠す|その他のページ|前後のページ|パンくずリスト|ページへ移動|移動',
  zh: '本页内容|搜索|搜索文档|没有结果|结果|页面|上一页|下一页|复制页面|已复制|已将页面复制为 Markdown|以 Markdown 查看|在 Claude 中打开|在 ChatGPT 中打开|此页面的更多用法|编辑此页|最后更新|跳到正文|找不到此页面|返回首页|关闭|显示侧边栏|隐藏侧边栏|更多页面|上一页和下一页|面包屑导航|前往页面|移动',
  ko: '이 페이지의 내용|검색|문서 검색|결과 없음|결과|페이지|이전|다음|페이지 복사|복사됨|페이지를 Markdown으로 복사했습니다|Markdown으로 보기|Claude에서 열기|ChatGPT에서 열기|이 페이지를 활용하는 다른 방법|이 페이지 편집|마지막 업데이트|본문으로 건너뛰기|페이지를 찾을 수 없습니다|홈으로|닫기|사이드바 보기|사이드바 숨기기|더 많은 페이지|이전 및 다음|이동 경로|페이지로 이동|이동',
  es: 'En esta página|Buscar|Buscar en la documentación|Sin resultados|Resultados|Páginas|Anterior|Siguiente|Copiar página|Copiado|Página copiada como Markdown|Ver como Markdown|Abrir en Claude|Abrir en ChatGPT|Más formas de usar esta página|Editar esta página|Última actualización|Saltar al contenido|Esta página no existe|Ir al inicio|Cerrar|Mostrar barra lateral|Ocultar barra lateral|Más páginas|Anterior y siguiente|Ruta de navegación|Ir a la página|Navegar',
  fr: 'Sur cette page|Rechercher|Rechercher dans la documentation|Aucun résultat|Résultats|Pages|Précédent|Suivant|Copier la page|Copié|Page copiée en Markdown|Voir en Markdown|Ouvrir dans Claude|Ouvrir dans ChatGPT|Autres façons d’utiliser cette page|Modifier cette page|Dernière mise à jour|Aller au contenu|Cette page n’existe pas|Retour à l’accueil|Fermer|Afficher la barre latérale|Masquer la barre latérale|Plus de pages|Précédent et suivant|Fil d’Ariane|Aller à la page|Naviguer',
  de: 'Auf dieser Seite|Suchen|Dokumentation durchsuchen|Keine Ergebnisse|Ergebnisse|Seiten|Zurück|Weiter|Seite kopieren|Kopiert|Seite als Markdown kopiert|Als Markdown anzeigen|In Claude öffnen|In ChatGPT öffnen|Weitere Möglichkeiten für diese Seite|Diese Seite bearbeiten|Zuletzt aktualisiert|Zum Inhalt springen|Diese Seite gibt es nicht|Zur Startseite|Schließen|Seitenleiste einblenden|Seitenleiste ausblenden|Weitere Seiten|Zurück und weiter|Brotkrumennavigation|Zur Seite|Navigieren',
  pt: 'Nesta página|Pesquisar|Pesquisar na documentação|Nenhum resultado|Resultados|Páginas|Anterior|Próximo|Copiar página|Copiado|Página copiada como Markdown|Ver como Markdown|Abrir no Claude|Abrir no ChatGPT|Mais formas de usar esta página|Editar esta página|Última atualização|Pular para o conteúdo|Esta página não existe|Ir para o início|Fechar|Mostrar barra lateral|Ocultar barra lateral|Mais páginas|Anterior e próximo|Trilha de navegação|Ir para a página|Navegar',
  it: 'In questa pagina|Cerca|Cerca nella documentazione|Nessun risultato|Risultati|Pagine|Precedente|Successivo|Copia pagina|Copiato|Pagina copiata come Markdown|Visualizza come Markdown|Apri in Claude|Apri in ChatGPT|Altri modi per usare questa pagina|Modifica questa pagina|Ultimo aggiornamento|Vai al contenuto|Questa pagina non esiste|Torna alla home|Chiudi|Mostra barra laterale|Nascondi barra laterale|Altre pagine|Precedente e successivo|Percorso di navigazione|Vai alla pagina|Naviga',
  ru: 'На этой странице|Поиск|Поиск по документации|Ничего не найдено|Результаты|Страницы|Назад|Далее|Копировать страницу|Скопировано|Страница скопирована в Markdown|Открыть как Markdown|Открыть в Claude|Открыть в ChatGPT|Другие способы использовать страницу|Редактировать страницу|Последнее обновление|Перейти к содержимому|Такой страницы нет|На главную|Закрыть|Показать боковую панель|Скрыть боковую панель|Другие страницы|Назад и далее|Навигационная цепочка|Перейти|Навигация',
}

/** The languages Hatch knows the site's words in */
export const WORD_LANGUAGES = Object.keys(KNOWN)

/** English word to the site's word, for one language: Hatch's own, then the site's `words`. Empty when nothing changes */
export function siteWords(code: string, config: Pick<SiteConfig, 'words'>): Map<string, string> {
  const out = new Map<string, string>()
  const base = code.split('-')[0]!
  const known = KNOWN[code] ?? (code === 'zh-tw' || code === 'zh-hant' ? undefined : KNOWN[base])
  if (known) known.split('|').forEach((w, i) => out.set(PHRASES[i]!, w))
  const own = config.words && typeof config.words === 'object' ? (config.words[code] ?? config.words[base]) : undefined
  if (own && typeof own === 'object') for (const [en, w] of Object.entries(own)) if (typeof w === 'string' && w.trim()) out.set(en, w.trim())
  return out
}

const reEsc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
/**
 * A word inside a script's string, whatever kind: quotes, backticks, `${` and backslashes are written as escapes, so a
 * word can't end the string or run code. HTML's own characters too, for strings that become HTML.
 */
const jsText = (s: string) => s.replace(/\\/g, '\\\\').replace(/[`$"'<>&]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
/** A word inside a page's quoted value: entities, so it can't end the attribute */
const htmlText = (s: string) => attr(s).replace(/'/g, '&#39;').replace(/>/g, '&gt;')
/** A word as it appears in a script: ’ may be written ’ */
const scriptForms = (en: string) => [...new Set([en, en.replace(/’/g, '\\u2019')])]

/** Where a note's own words are: its text, an API page's examples and a home page written in HTML */
const OWN = /<(div|aside) class="(?:prose|docs-home is-html)[ "]/g

/** A page with the site's words in its language. The note's text is left as written */
export function translatePage(html: string, words: Map<string, string>, code: string): string {
  if (!words.size) return html
  // Set the note's own text aside, then put it back
  const kept: string[] = []
  html = maskOwn(html, kept)
  for (const [en, w] of words) {
    const e = reEsc(en)
    if (!SCRIPT_ONLY.has(en)) {
      html = html.replace(new RegExp(`>(\\s*)${e}(\\s*)<`, 'g'), (_, a: string, b: string) => `>${a}${attr(w)}${b}<`)
      html = html.replace(new RegExp(`( (?:aria-label|placeholder|title)=")${e}(["]|: )`, 'g'), (_, a: string, b: string) => `${a}${attr(w)}${b}`)
    }
    html = translateQuoted(html, en, w, htmlText)
  }
  // Last updated: the day in the language's own way of writing it
  html = html.replace(/(<span class="doc-updated">[^<]*<time datetime="([^"]+)">)[^<]*(<\/time>)/g, (all, a: string, raw: string, b: string) => {
    const day = new Date(raw)
    if (Number.isNaN(day.getTime())) return all
    try {
      return a + day.toLocaleDateString(code, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }) + b
    } catch {
      return all
    }
  })
  return html.replace(/\u0000(\d+)\u0000/g, (_, i: string) => kept[Number(i)]!)
}

/** A site script (search, Copy page) with the site's words in its language */
export function translateScript(js: string, words: Map<string, string>): string {
  for (const [en, w] of words) {
    // HTML written in a script's string first: safe as HTML, then as the string
    const inHtml = jsText(attr(w))
    js = js.replace(new RegExp(`>${reEsc(en)}<`, 'g'), () => `>${inHtml}<`)
    js = js.replace(new RegExp(`( (?:aria-label|placeholder)=")${reEsc(en)}"`, 'g'), (_, a: string) => `${a}${inHtml}"`)
    js = translateQuoted(js, en, w, jsText)
  }
  return js
}

function translateQuoted(text: string, en: string, w: string, escape: (s: string) => string): string {
  const lit = escape(w)
  for (const form of scriptForms(en)) for (const q of ["'", '"']) text = text.replaceAll(`${q}${form}${q}`, () => `${q}${lit}${q}`)
  return text
}

/** Swaps each block of the note's own text for a mark, keeping the block in `kept` */
function maskOwn(html: string, kept: string[]): string {
  let out = ''
  let from = 0
  OWN.lastIndex = 0
  for (let m = OWN.exec(html); m; m = OWN.exec(html)) {
    if (m.index < from) continue
    const tag = m[1]!
    const end = closeOf(html, m.index, tag)
    if (end < 0) break
    out += `${html.slice(from, m.index)}\u0000${kept.push(html.slice(m.index, end)) - 1}\u0000`
    from = end
    OWN.lastIndex = end
  }
  return out + html.slice(from)
}

/** Where the element opened at `at` ends, counting the same tags inside it; -1 when it doesn't */
function closeOf(html: string, at: number, tag: string): number {
  const re = new RegExp(`<(/?)${tag}[\\s>]`, 'g')
  re.lastIndex = at
  let depth = 0
  for (let m = re.exec(html); m; m = re.exec(html)) {
    depth += m[1] ? -1 : 1
    if (!depth) {
      const close = html.indexOf('>', m.index)
      return close < 0 ? -1 : close + 1
    }
  }
  return -1
}
