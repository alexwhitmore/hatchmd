import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { claims } from './check.ts'
import { customBlocksCss } from './css.ts'
import { pickData } from './liveData.ts'
import {
  addPictures,
  setFlag,
  EXAMPLE_COMPONENT,
  readComponents,
  checkComponent,
  componentMakingGuide,
  readComponent,
  renderBlock,
  scopeCss,
  setCustomBlocks,
  TEMPLATE_TAGS,
  blockDef,
  allBlocks,
} from './index.ts'

// A carousel, as the chat might write one: the fixture for the real thing
const CAROUSEL_COMPONENT = readFileSync(join(import.meta.dirname, 'testdata/carousel.yaml'), 'utf8')
const FILE = '.hatch/components/card.yaml'
const ctx = { link: (t: string) => `/n/${t}`, markdown: (s: string) => s, headings: [], id: 'b1', asset: (s: string) => `/a/${s}` }
const card = (template: string, more = '') =>
  `title: Card\ndescription: A card\nkeys:\n  title: text\n  link: link\n  tone:\n    type: enum\n    values: [plain, loud]\n  items:\n    type: items\n    keys:\n      name: text\nexample: |\n  title: Hi\ntemplate: |\n${template.replace(/^/gm, '  ')}\n${more}`
const error = (template: string, more = '') => readComponent(FILE, card(template, more)).error
const card2 = 'title: Card\ndescription: A card\nkeys:\n  title: text\n  photo: image\nexample: |\n  title: Hi\ntemplate: |\n  <p>{{title}}<img src="{{photo}}" alt=""></p>\n'

afterEach(() => setCustomBlocks([]))

describe('custom components', () => {
  it('the carousel fixture and the guide example have no problems at all', () => {
    for (const [file, text] of [
      ['carousel', CAROUSEL_COMPONENT],
      ['pull-quote', EXAMPLE_COMPONENT],
    ] as const) {
      const r = checkComponent(`.hatch/components/${file}.yaml`, text)
      expect(r.errors).toEqual([])
      expect(r.warnings).toEqual([])
    }
  })

  it('draws a registered component in notes, escaping every value', () => {
    setCustomBlocks([readComponent('.hatch/components/carousel.yaml', CAROUSEL_COMPONENT).def!])
    expect(blockDef('Carousel')?.title).toBe('Carousel')
    expect(claims('carousel', '')).toBe(true)
    expect(allBlocks().at(-1)?.name).toBe('carousel')
    const html = renderBlock('carousel', 'slides:\n  - image: "[[a.png]]"\n    caption: <b>"hi"</b>\n', ctx)
    expect(html).toContain('<img src="/a/a.png" alt="&lt;b&gt;&quot;hi&quot;&lt;/b&gt;" loading="lazy">')
    expect(html).toContain('aria-label="Pictures"')
    expect(html).toContain('<button type="button" class="arrow prev" data-hb-scroll="prev"')
    expect(customBlocksCss()).toContain('.hb-custom.hb-x-carousel .track {')
    // The app's own picture URLs (blob:) show too
    expect(renderBlock('carousel', 'slides:\n  - image: "[[a.png]]"\n', { ...ctx, asset: () => 'blob:http://localhost:5175/x' })).toContain('<img src="blob:http://localhost:5175/x"')
    // A missing required key is a problem to show, not a broken page
    expect(renderBlock('carousel', 'label: x\n', ctx)).toContain('needs &quot;slides&quot;')
  })

  it('shows pictures at the address the app gives, blob: included, but not one written in a note', () => {
    setCustomBlocks([readComponent('.hatch/components/carousel.yaml', CAROUSEL_COMPONENT).def!])
    const app = { ...ctx, asset: (s: string) => `blob:http://localhost/${s}` }
    // The app hands out object URLs for pictures it has already read
    expect(renderBlock('carousel', 'slides:\n  - image: "[[a.png]]"\n', app)).toContain('<img src="blob:http://localhost/a.png"')
    // A blob: address written in the note is not the app's, so it is left out
    expect(renderBlock('carousel', 'slides:\n  - image: "blob:http://localhost/x"\n', app)).not.toContain('src=')
    const { def } = readComponent(FILE, card('<img src="{{title}}" alt="">'))
    setCustomBlocks([def!])
    expect(renderBlock('card', 'title: "blob:http://localhost/x"\n', app)).not.toContain('src=')
    // An export's placeholder for a picture it bundles
    setCustomBlocks([readComponent('.hatch/components/carousel.yaml', CAROUSEL_COMPONENT).def!])
    expect(renderBlock('carousel', 'slides:\n  - image: "[[a.png]]"\n', { ...ctx, asset: () => 'hatch-asset://0' })).toContain('<img src="hatch-asset://0"')
  })

  it('adds dropped pictures to the list that takes them, keeping the rest as it is', () => {
    const def = readComponent('.hatch/components/carousel.yaml', CAROUSEL_COMPONENT).def!
    expect(addPictures(def, 'label: Trip\nslides:\n  - image: "[[a.png]]"\n    caption: A\n# end\n', ['Cabin.assets/b c.png', 'd.png'])).toBe(
      'label: Trip\nslides:\n  - image: "[[a.png]]"\n    caption: A\n  - image: "[[Cabin.assets/b c.png]]"\n  - image: "[[d.png]]"\n# end\n',
    )
    expect(addPictures(def, 'slides:\n- image: "[[a.png]]"\nlabel: x\n', ['b.png'])).toBe('slides:\n- image: "[[a.png]]"\n- image: "[[b.png]]"\nlabel: x\n')
    expect(addPictures(def, 'label: x\n', ['b.png'])).toBe('label: x\nslides:\n  - image: "[[b.png]]"\n')
    expect(addPictures(def, 'slides: []\n', ['b.png'])).toBe('slides:\n  - image: "[[b.png]]"\n')
    expect(addPictures(def, '', ['b.png'])).toBe('slides:\n  - image: "[[b.png]]"\n')
    expect(addPictures(readComponent(FILE, card2).def!, 'title: x\nphoto: "[[old.png]]"\n', ['new.png'])).toBe('title: x\nphoto: "[[new.png]]"\n')
    expect(addPictures(readComponent(FILE, card('<p>{{title}}</p>')).def!, 'title: x\n', ['a.png'])).toBeNull()
  })

  it('works out the parts of a date key from today', () => {
    const src =
      'title: Countdown\ndescription: Days to go\nkeys:\n  event: text\n  when:\n    type: date\n    required: true\nexample: |\n  event: Party\n  when: 2026-12-25\ntemplate: |\n  <p>{{event}}, {{when.weekday}} {{when.date}}: {{#if when.past}}passed {{when.relative}}{{else}}{{#if when.today}}today{{else}}{{when.daysLeft}} {{when.days}} left{{/if}}{{/if}}</p>\n'
    const { def, error: e } = readComponent('.hatch/components/countdown.yaml', src)
    expect(e).toBeNull()
    setCustomBlocks([def!])
    const at = (now: string, when = '2026-12-25') => renderBlock('countdown', `event: Party\nwhen: ${when}\n`, { ...ctx, now: new Date(`${now}T09:00:00`) })
    expect(at('2026-12-01')).toContain('Party, Friday 25 December 2026: 24 days left')
    expect(at('2026-12-24')).toContain('1 day left')
    expect(at('2026-12-25')).toContain(': today')
    expect(at('2026-12-01', '2026-06-14')).toContain('passed 170 days ago')
    expect(renderBlock('countdown', 'event: Party\nwhen: June 14\n', ctx)).toMatch(/should be a date like 2026-06-14/)
    expect(checkComponent('.hatch/components/countdown.yaml', src).errors).toEqual([])
    expect(error('<p>{{title.daysLeft}}</p>')).toMatch(/only date, number, items and enum keys have parts/)
    expect(error('<p>{{tone.label}}</p>')).toBeNull()
    expect(error('<p>{{tone.name}}</p>')).toMatch(/an enum key has one part/)
    expect(readComponent(FILE, src.replace('when.weekday', 'when.month')).error).toMatch(/"month" isn't a part of a date/)
  })

  it('ticks checkboxes, counts done items and draws bars from them', () => {
    const src =
      'title: Plan\ndescription: Milestones\nkeys:\n  shipped: boolean\n  steps:\n    type: items\n    keys:\n      title: text\n      done: boolean\nexample: |\n  steps:\n    - title: A\n      done: true\n    - title: B\ntemplate: |\n  <div class="plan"><button data-hb-check="shipped" aria-label="Shipped"></button><p>{{steps.doneCount}} of {{steps.count}} done</p><div class="bar" data-hb-percent="{{steps.donePercent}}" aria-label="Progress"></div>\n  <ul>{{#each steps}}<li class="step"><button class="box" data-hb-check="done" aria-label="Done: {{title}}"></button>{{title}}</li>{{/each}}</ul></div>\nstyle: |\n  .bar::before { content: ""; display: block; width: var(--hb-percent); height: 8px; background: var(--h-accent); }\n  .step:has([aria-checked=true]) { color: var(--h-text-muted); }\n'
    const r = checkComponent('.hatch/components/plan.yaml', src)
    expect(r.errors).toEqual([])
    expect(r.warnings).toEqual([])
    setCustomBlocks([readComponent('.hatch/components/plan.yaml', src).def!])
    const html = renderBlock('plan', 'steps:\n  - title: A\n    done: true\n  - title: B\n  - title: C\n', ctx)
    expect(html).toContain('<button type="button" class="h-checkbox" role="checkbox" aria-checked="false" data-hb-at="shipped" data-hb-check="shipped" aria-label="Shipped">')
    expect(html).toContain('1 of 3 done')
    setCustomBlocks([readComponent(FILE, card('<p>{{tone.label}}</p>')).def!])
    expect(renderBlock('card', 'tone: plain\n', ctx)).toContain('<p>Plain</p>')
    setCustomBlocks([readComponent('.hatch/components/plan.yaml', src).def!])
    expect(html).toContain('style="--hb-percent: 33%" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="33"')
    expect(html).toContain('<button type="button" role="checkbox" aria-checked="true" data-hb-at="steps.0.done" class="box h-checkbox" data-hb-check="done" aria-label="Done: A">')
    expect(html).toContain('aria-checked="false" data-hb-at="steps.2.done"')
    expect(error('<span data-hb-check="title"></span>')).toMatch(/goes on a <button>/)
    expect(error('<button data-hb-check="title"></button>')).toMatch(/names a boolean key/)
    expect(error('<p>{{items.doneCount}}</p>')).toMatch(/an items key has \.count/)
    expect(checkComponent(FILE, card('<p>☑ {{title}}</p>')).warnings.join()).toMatch(/data-hb-check/)
  })

  it('writes a ticked box into the block, changing only that value', () => {
    const src = 'title: Cabin # the big one\nsteps:\n  - title: Frame\n    done: false # soon\n  - title: Roof\nshipped: true\n'
    expect(setFlag(src, 'steps.0.done', true)).toBe(src.replace('done: false # soon', 'done: true # soon'))
    expect(setFlag(src, 'steps.1.done', true)).toBe(src.replace('  - title: Roof\n', '  - title: Roof\n    done: true\n'))
    expect(setFlag(src, 'shipped', false)).toBe(src.replace('shipped: true', 'shipped: false'))
    expect(setFlag('title: x\n', 'shipped', true)).toBe('title: x\nshipped: true\n')
    expect(setFlag('steps:\n- done: true\n  title: A\n- title: B\n', 'steps.1.done', true)).toBe('steps:\n- done: true\n  title: A\n- title: B\n  done: true\n')
    expect(setFlag('steps:\n- done: true\n', 'steps.0.done', false)).toBe('steps:\n- done: false\n')
    expect(setFlag('steps: [{done: true}]\n', 'steps.0.done', false)).toBeNull()
    expect(setFlag('title: x\n', 'steps.0.done', true)).toBeNull()
  })

  it('refuses anything that could run or escape', () => {
    expect(error('<script>alert(1)</script>')).toMatch(/<script> isn't allowed/)
    expect(error('<div onclick="x()">a</div>')).toMatch(/"onclick" isn't allowed/)
    expect(error('<div style="color:red">a</div>')).toMatch(/"style" isn't allowed/)
    expect(error('<iframe src="x"></iframe>')).toMatch(/<iframe> isn't allowed/)
    expect(error('<svg></svg>')).toMatch(/<svg> isn't allowed/)
    expect(error('<div tabindex="5">a</div>')).toMatch(/tabindex/)
    expect(error('<div src="x">a</div>')).toMatch(/only <img> takes src/)
  })

  it('says where a template goes wrong', () => {
    expect(error('<p>{{titel}}</p>')).toMatch(/Line 1: "titel" isn't one of this component's keys/)
    expect(error('<p>\n{{#each items}}<b>{{name}}</b>')).toMatch(/\{\{#each\}\} is never closed/)
    expect(error('<p>{{#each title}}{{/each}}</p>')).toMatch(/needs a key of type items or list/)
    expect(error('<p><b></p>')).toMatch(/<\/p> doesn't match <b>/)
    expect(error('<p>{{@index}}</p>')).toMatch(/only works inside/)
    expect(error('<p class="{{#if title}}x{{/if}}">a</p>')).toMatch(/can't go inside an attribute/)
    expect(error('<p>{{name}}</p>')).toMatch(/"name" isn't one/)
  })

  it('keeps links safe and ids apart', () => {
    const { def } = readComponent(
      FILE,
      card(
        '<a id="top" href="{{link}}" aria-describedby="top">{{title}}</a><a href="#top">up</a>{{#each items}}<i>{{@number}}/{{@count}} {{name}}</i>{{/each}}{{#if tone}}<b class="{{tone}}">!</b>{{else}}<em>.</em>{{/if}}',
      ),
    )
    setCustomBlocks([def!])
    const html = renderBlock('card', 'title: Hi\nlink: "[[Home]]"\ntone: loud\nitems:\n  - name: A\n  - name: B\n', ctx)
    expect(html).toContain('<a id="b1-top" href="/n/Home" aria-describedby="b1-top">Hi</a><a href="#b1-top">up</a>')
    expect(html).toContain('<i>1/2 A</i><i>2/2 B</i><b class="loud">!</b>')
    expect(renderBlock('card', 'title: Hi\nlink: "javascript:alert(1)"\n', ctx)).toContain('<a id="b1-top" aria-describedby="b1-top">Hi</a>')
    expect(renderBlock('card', 'title: Hi\n', ctx)).toContain('<em>.</em>')
  })

  it('scopes CSS and keeps it to the theme', () => {
    expect(scopeCss('card', '.a, & > .b:hover { color: var(--h-text); }\n@media (max-width: 600px) { .a { padding: 4px } }')).toBe(
      '.hb-custom.hb-x-card .a, .hb-custom.hb-x-card > .b:hover { color: var(--h-text) }\n@media (max-width: 600px) { .hb-custom.hb-x-card .a { padding: 4px } }',
    )
    // @container sizes a layout to the component's width, with the same checks as @media
    expect(scopeCss('card', '.box { container-type: inline-size }\n@container (min-width: 900px) { .a { display: grid } }')).toBe(
      '.hb-custom.hb-x-card .box { container-type: inline-size }\n@container (min-width: 900px) { .hb-custom.hb-x-card .a { display: grid } }',
    )
    const bad = (css: string) => {
      try {
        scopeCss('card', css)
        return ''
      } catch (e) {
        return (e as Error).message
      }
    }
    expect(bad('.a { color: #ff0000 }')).toMatch(/theme's colors/)
    expect(bad('.a { background: red }')).toMatch(/instead of "red"/)
    expect(bad('.a { border: 1px solid rgb(0 0 0) }')).toMatch(/theme's colors/)
    expect(bad('.a { background: url(https://x) }')).toMatch(/no url\(\)/)
    expect(bad('.a { color: var(--h-accent-bg) }')).toMatch(/isn't a theme token. Did you mean --h-accent-/)
    expect(bad('body .a { color: var(--h-text) }')).toMatch(/reaches outside/)
    // Siblings of the component are the rest of the note
    expect(bad('& ~ * { display: none }')).toMatch(/reaches outside/)
    expect(bad('&+p { display: none }')).toMatch(/reaches outside/)
    expect(bad('~ p { display: none }')).toMatch(/reaches outside/)
    expect(bad('.a ~ .b { display: none }')).toBe('')
    expect(bad('@container (min-width: 1px) { @media print { .a { color: var(--h-text) } } }')).toMatch(/one level deep/)
    expect(bad('@supports (display: grid) { .a { color: var(--h-text) } }')).toMatch(/Only @media or @container/)
    expect(bad('@import "x.css";')).toMatch(/isn't inside a rule|isn't allowed/)
    expect(bad('@font-face { font-family: x }')).toMatch(/isn't allowed/)
    expect(bad('.a { font-family: Comic Sans }')).toMatch(/fonts/)
    expect(bad('.a { content: "x" ; color: var(--h-text) }')).toBe('')
    // The box can't be moved, grown or unclipped, and nothing outranks the rules that keep it so
    expect(bad('& { contain: none; position: fixed; inset: 0 }')).toMatch(/can't be set on the component's own box/)
    expect(bad('&, .a { transform: scale(9) }')).toMatch(/own box/)
    expect(bad('&.x { color: var(--h-text) }')).toMatch(/only takes "&"/)
    expect(bad('& .a { position: fixed; inset: 0 }')).toBe('')
    expect(bad('.a { opacity: 1 !important }')).toMatch(/!important/)
    expect(bad('.a { opacity: 1 /* }')).toMatch(/never closed/)
    expect(bad('.a { opacity: 1 } */ .b { opacity: 1 }')).toMatch(/never closed/)
  })

  it('a broken file still claims its blocks and says what is wrong', () => {
    const { def, error: e } = readComponent(FILE, card('<p>{{nope}}</p>'))
    expect(e).toMatch(/card.yaml: Line 1/)
    setCustomBlocks([def!])
    expect(renderBlock('card', 'title: x\n', ctx)).toMatch(/hb-error.*isn&#39;t one of this component&#39;s keys.*card.yaml/)
  })

  it("reads a vault's files in order, and says which are left out", () => {
    const files = Array.from({ length: 52 }, (_, i) => ({ path: `.hatch/components/c${String(i).padStart(2, '0')}.yaml`, text: CAROUSEL_COMPONENT }))
    const read = readComponents([{ path: 'Notes/a.md', text: '' }, ...files.toReversed()])
    expect(read.length).toBe(52)
    expect(read[0]!.file).toBe('.hatch/components/c00.yaml')
    expect(read.filter((r) => r.def).length).toBe(50)
    expect(read[51]!.error).toMatch(/up to 50 components/)
  })

  it('keeps names that are taken', () => {
    expect(readComponent('.hatch/components/chart.yaml', CAROUSEL_COMPONENT).error).toMatch(/built-in/)
    expect(readComponent('.hatch/components/js.yaml', CAROUSEL_COMPONENT, { reserved: (n) => n === 'js' }).error).toMatch(/code language|lowercase/)
    expect(readComponent('.hatch/components/Big Card.yaml', CAROUSEL_COMPONENT).def).toBeNull()
  })

  it("refuses fields it doesn't read and defaults of the wrong type", () => {
    expect(error('<p>{{title}}</p>', 'styles: |\n  .a { opacity: 1 }\n')).toMatch(/"styles", which Hatch doesn't read. Did you mean "style"\?/)
    expect(readComponent(FILE, card('<p>{{title}}</p>').replace('  title: text', '  title:\n    type: text\n    requird: true')).error).toMatch(/"title" has "requird".*"required"/)
    expect(readComponent(FILE, card('<p>{{title}}</p>').replace('values: [plain, loud]', 'values: [plain, loud]\n    default: big')).error).toMatch(/isn't one of its values/)
    expect(readComponent(FILE, card('<p>{{title}}</p>').replace('values: [plain, loud]', 'values: [Plain, loud]')).error).toMatch(/so it can be a class/)
    expect(readComponent(FILE, card('<p>{{title}}</p>').replace('  link: link', '  shown:\n    type: boolean\n    default: "no"')).error).toMatch(/true or false/)
    // A false default stays false
    const { def } = readComponent(FILE, card('{{#if shown}}<p>yes</p>{{else}}<p>no</p>{{/if}}').replace('  link: link', '  shown:\n    type: boolean\n    default: false'))
    setCustomBlocks([def!])
    expect(renderBlock('card', 'title: Hi\n', ctx)).toContain('<p>no</p>')
    // Code languages and drawn blocks keep their names without being told
    expect(readComponent('.hatch/components/python.yaml', CAROUSEL_COMPONENT).error).toMatch(/code language/)
    expect(readComponent('.hatch/components/mermaid.yaml', CAROUSEL_COMPONENT).error).toMatch(/code language/)
  })

  it('warns where it falls short of the design rules', () => {
    const w = checkComponent(
      FILE,
      card('<p>{{title}}<img src="{{link}}"><button type="button"></button>{{tone}}{{#each items}}{{name}}{{/each}}</p>', 'style: |\n  .a { font-weight: 700; transition: opacity 1s; }\n'),
    ).warnings.join('\n')
    expect(w).toMatch(/needs alt/)
    expect(w).toMatch(/needs an aria-label/)
    expect(w).toMatch(/400 or 500/)
    expect(w).toMatch(/300ms/)
    expect(
      checkComponent(
        FILE,
        card(
          '<p class="box">{{title}}<span class="chip">{{tone}}</span>{{#each items}}{{name}}{{/each}}<a href="{{link}}">x</a></p>',
          'style: |\n  .box { background: var(--h-surface); }\n  .chip { background: var(--h-bg-subtle); }\n',
        ),
      ).warnings.join(),
    ).toMatch(/nearly invisible/)
  })

  it('checks the example and points out unused keys', () => {
    const r = checkComponent(FILE, card('<p>{{title}}</p>'))
    expect(r.errors).toEqual([])
    expect(r.warnings).toContain('The key "link" isn\'t used in the template')
    expect(checkComponent(FILE, card('<p>{{title}}</p>').replace('  title: Hi', '  titel: Hi')).warnings.join()).toMatch(/example line 1/)
  })

  it('the making guide lists exactly what the checker allows', () => {
    const g = componentMakingGuide()
    for (const t of TEMPLATE_TAGS) expect(g).toContain(t)
    expect(g).toContain('--h-surface-elevated')
    // Each token comes with what it's for, from the theme's catalogue
    expect(g).toContain('- --h-accent: The brand color')
    expect(g).toContain('- --h-radius: Corners of large buttons, cards')
    expect(g).toContain(EXAMPLE_COMPONENT.trimEnd())
    // The guide shows a different component, so a carousel is the chat's own work
    expect(g).not.toContain('title: Carousel')
  })
})

describe('show more under a long list', () => {
  const list = (n: number) => `items:\n${Array.from({ length: n }, (_, i) => `  - name: N${i}\n`).join('')}`
  const rows = '<ul>{{#each items}}<li>{{name}}</li>{{/each}}</ul>'

  it('draws the first part, holds back whole items and says how many show', () => {
    setCustomBlocks([readComponent(FILE, card(rows, 'more: { key: items, step: 2 }\n')).def!])
    const html = renderBlock('card', list(5), ctx)
    expect(html).toContain('<li data-hb-n="0">N0</li><li data-hb-n="1">N1</li><li data-hb-n="2" data-hb-later>N2</li>')
    expect(html).toContain('<li data-hb-n="4" data-hb-later>N4</li>')
    expect(html).toContain(
      '<div class="hb-more" data-hb-step="2" data-hb-total="5" data-hb-shown="2"><button type="button" class="hb-button secondary" data-hb-more>Show 2 more</button><span class="hb-more-count" aria-live="polite">Showing 2 of 5</span></div></div>',
    )
    // A short list has no row at all
    expect(renderBlock('card', list(2), ctx)).not.toContain('hb-more')
  })

  it('lets the list run past the usual 100 items', () => {
    setCustomBlocks([readComponent(FILE, card(rows, 'more: items\n')).def!])
    const html = renderBlock('card', list(250), ctx)
    expect(html).toContain('<li data-hb-n="249" data-hb-later>N249</li>')
    expect(html).toContain('Show 50 more')
    expect(html).toContain('Showing 50 of 250')
    // Without more, still 100
    setCustomBlocks([readComponent(FILE, card(rows)).def!])
    expect(renderBlock('card', list(250), ctx)).not.toContain('N100')
  })

  it('counts only the items it could draw when rows are long', () => {
    setCustomBlocks([readComponent(FILE, card('<ul>{{#each items}}<li><div><span>{{name}}</span></div></li>{{/each}}</ul>', 'more: items\n')).def!])
    const long = `items:\n${Array.from({ length: 1000 }, (_, i) => `  - name: ${String(i).padEnd(600, 'x')}\n`).join('')}`
    const html = renderBlock('card', long, ctx)
    const drawn = html.match(/<li /g)!.length
    expect(drawn).toBeLessThan(1000)
    expect(html).toContain(`data-hb-total="${drawn}"`)
    expect(html.length).toBeLessThan(560_000)
  })

  it('wants an element in every item, not only inside an if', () => {
    expect(error('<ul>{{#each items}}{{#if name}}<li>{{name}}</li>{{/if}}{{/each}}</ul>', 'more: items\n')).toMatch(/at least one element outside/)
  })

  it('takes more than 100 items from a source', () => {
    const file = `title: Feed\nkeys:\n  q: text\ndata:\n  source: shop/orders?q={{q}}\n  keys:\n    orders:\n      type: items\n      keys:\n        id: { type: text }\nmore: orders\ntemplate: |\n  <ul>{{#each orders}}<li>{{id}}</li>{{/each}}</ul>\n`
    const def = readComponent('.hatch/components/feed.yaml', file, { plugin: true }).def!
    expect(def.custom!.error).toBeNull()
    const got = pickData(def.custom!.data!, { orders: Array.from({ length: 300 }, (_, i) => ({ id: `o${i}` })) })
    expect((got.orders as unknown[]).length).toBe(300)
  })

  it('says what is wrong with a more setting', () => {
    expect(error(rows, 'more: title\n')).toMatch(/"title" isn't of type items or list/)
    expect(error(rows, 'more: nope\n')).toMatch(/there is no key of type items or list named "nope"/)
    expect(error(rows, 'more: { key: items, step: 0 }\n')).toMatch(/"more.step" is a whole number from 1 to 100/)
    expect(error(rows, 'more: { key: items, size: 3 }\n')).toMatch(/"more" has "size", which Hatch doesn.t read/)
    expect(error('<p>Nothing</p>', 'more: items\n')).toMatch(/should have one \{\{#each items\}\}, and has 0/)
    expect(error('<ul>{{#each items}}{{name}}{{/each}}</ul>', 'more: items\n')).toMatch(/put each item in an element/)
  })
})
