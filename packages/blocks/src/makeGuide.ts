import { tokenInfo } from '@hatch/theme'
import { COMPONENTS_DIR, DATE_PARTS, ITEMS_PARTS, KEY_TYPES, TEMPLATE_ARIA, TEMPLATE_ATTRS, TEMPLATE_TAGS, THEME_TOKENS } from './custom.ts'
import { DATA_EVERY, DATA_TYPES } from './liveData.ts'
import { SITE_PARTS } from './siteParts.ts'

/**
 * The worked example in the guide: small, but it shows keys of several types,
 * a default, an enum used as a class, {{#if}} and theme-only CSS. A test
 * checks it has no problems at all.
 */
export const EXAMPLE_COMPONENT = `title: Pull quote
description: A quote that stands out, with who said it.
icon: ❝
keywords: quote citation testimonial
keys:
  quote:
    type: text
    required: true
    doc: What they said
  by:
    type: text
    doc: Who said it
  source:
    type: link
    doc: Where it was said, a web address or a "[[note]]"
  size:
    type: enum
    values: [normal, large]
    default: normal
    doc: How big the quote is
example: |
  quote: Simple things should be simple, complex things should be possible.
  by: Alan Kay
  source: https://en.wikipedia.org/wiki/Alan_Kay
  size: large
template: |
  <figure class="quote {{size}}" aria-label="Quote">
    <blockquote>{{quote}}</blockquote>
    {{#if by}}
    <figcaption>
      {{#if source}}<a href="{{source}}">{{by}}</a>{{else}}{{by}}{{/if}}
    </figcaption>
    {{/if}}
  </figure>
style: |
  .quote { padding: 4px 0 4px 20px; border-left: 2px solid var(--h-border-strong); }
  .large blockquote { font-size: 1.25em; }
  figcaption { margin-top: 8px; font-size: var(--h-text-sm); color: var(--h-text-muted); }
  figcaption::before { content: "— "; }
  figcaption a { color: inherit; text-decoration: none; }
  figcaption a:hover { color: var(--h-text); text-decoration: underline; }
`

const list = (s: Iterable<string>) => [...s].join(', ')
// One line per token, with what it does from the theme's catalogue (the same words design_tokens gives)
const described = (tokens: readonly string[]) => tokens.map((t) => `- ${t}${tokenInfo(t) ? `: ${tokenInfo(t)!.does}` : ''}`).join('\n')

/** Each site part a component can stand in for, and what the site gives it */
const partsList = () =>
  Object.entries(SITE_PARTS)
    .map(
      ([id, p]) =>
        `- ${id} (${p.help}): ${Object.entries(p.keys)
          .map(([k, v]) => `${k} (${v})`)
          .join(', ')}${
          Object.keys(p.items).length
            ? `. Each item: ${Object.entries(p.items)
                .map(([k, v]) => `${k} (${v})`)
                .join(', ')}`
            : ''
        }`,
    )
    .join('\n')

/**
 * How to make a component of your own, for the chat and the MCP server. Every
 * list in it (tags, attributes, tokens, key types) comes from the checker
 * itself, so what it says is exactly what Hatch accepts.
 */
export function componentMakingGuide(): string {
  const colors = THEME_TOKENS.filter((t) => !/^--h-(space|radius|text-(xs|sm|ui|base|md|lg|xl)$|control|field|dur|ease|shadow|focus-ring|menu|weight|font)/.test(t))
  const sizes = THEME_TOKENS.filter((t) => !colors.includes(t))
  return `# Making a component

A component is a block people put in notes, like \`\`\`chart or \`\`\`form. You can add new ones. Each is one YAML file at ${COMPONENTS_DIR}/<name>.yaml. The file name is the block's name: pull-quote.yaml makes \`\`\`pull-quote blocks. Notes using it redraw as soon as the file is saved, and it works on published sites too.

Nothing in a component runs. You write its keys, an HTML template with holes for their values, and some CSS. Hatch checks all three and refuses anything outside the rules below, so follow them exactly.

## The file

- title: the name in the / menu, sentence case ("Pull quote", not "Pull Quote"). Up to 60 characters
- description: one line on what it is for, shown in the / menu. Up to 200 characters
- icon: one character shown beside the title. A symbol, not an emoji: ⇆ ❝ ≡ ▤ ◷ ★ ✦ ☰ ⊞ ◫
- keywords: words the / menu matches, separated by spaces
- keys: what a block of this kind takes (below)
- example: the block text the / menu inserts. Use every key, with realistic values. It is checked against the keys
- template: the HTML (below)
- style: the CSS (below). Optional

No other fields: anything else is refused.

The name (file name) is 2 to 32 lowercase letters, numbers and dashes, starting with a letter. It can't be a built-in component (form, chart, progress, button, toc, tabs, steps, cards) or a code language (js, python, mermaid...).

## Keys

Each key is a name (letters and numbers, like caption or startDate) and either just a type ("title: text") or:
  type: one of ${list(KEY_TYPES)}
  doc: one line, shown as people type the key
  required: true when a block can't do without it
  default: the value when it's left out, of the key's type (true or false for a boolean, one of the values for an enum)
  values: for enum, the choices, like [left, center, right]. Each is lowercase letters, numbers and dashes, so it can be a class
  keys: for items, each item's own keys. An item key can be any type except items (a list inside items is fine)
Nothing else goes in a key.

- text, number, boolean: plain values.
- enum: one of its values. Use it for looks and positions. {{#if}} can't compare values, so turn the choice into a class: class="box {{tone}}". To show the choice as words, {{status.label}} reads on-track as "On track".
- list: a list of plain values, like [red, green]. Show it with {{#each key}}{{this}}{{/each}}.
- link: a web address or a "[[note]]". In the template it becomes a safe URL: use it in <a href="{{key}}">.
- image: a picture in the vault ("[[photo.jpg]]" or a path) or a web address. It becomes the picture's URL: use it in <img src="{{key}}">. Published sites only show pictures from the vault. Find the vault's pictures with list_pictures (in the chat), never invent file names.
- date: a day, written 2026-06-14. Hatch works out its parts each time the block is drawn, from the viewer's today (see Dates below).
- items: a list of maps, each with the item keys. Draw them with {{#each key}}, and a list key inside with a nested {{#each}}.

A block missing a required key, or with a value of the wrong type, shows the problem in place of the component, so the template never sees it. In YAML, quote a value that has ": " in it or starts with [, {, ", ', #, &, *, !, | or >. Values like $8 or 2026-01-31 are fine as they are.

## Template

HTML with holes:
- {{key}}: the value, always escaped. A missing value is empty (or the key's default).
- {{#each key}}...{{/each}}: once per item of an items or list key. Inside, the item's keys are in scope, and so are {{@index}} (from 0), {{@number}} (from 1), {{@count}}, {{@first}}, {{@last}}, and {{this}} for a list's plain values. At most 100 items are drawn, or 1,000 for the list named in more:.
- {{#if key}}...{{else}}...{{/if}} and {{#unless key}}...{{/unless}}: on whether a value is there (not empty, false, 0 or an empty list). There is no comparing values.
- Styling on a condition: {{#if}} can't go inside an attribute, so either put an enum's value in the class (class="plan {{tier}}"), or draw a different element in each branch ({{#if featured}}<div class="plan featured">...</div>{{else}}<div class="plan">...</div>{{/if}}, repeating the inside), or put a marker inside and style the parent with :has() (.plan:has(.badge)).
- A wrapper whose contents are all optional: wrap it in {{#if}} too, so an empty one leaves no gap (CSS :empty never matches, because the template's spaces stay inside).
- Holes work in text and inside attribute values. {{#each}} and {{#if}} only go between tags, never inside an attribute.
- Every key used must be declared, and {{#each}} and {{#if}} must close inside the tag they opened in.

Allowed tags: ${list(TEMPLATE_TAGS)}.
Allowed attributes: ${list(TEMPLATE_ATTRS)}, ${list(TEMPLATE_ARIA)}.
- No scripts, event handlers (onclick), style attributes, forms, inputs, iframes, svg or <style>. Style with classes and the style section.
- id, aria-controls, aria-labelledby, aria-describedby and href="#x" get the block's own prefix, so the same id in two blocks never clashes. Write plain ids.
- tabindex is 0 or -1. Every <button> is type="button" (Hatch adds it).
- href takes links (https, mailto, a [[note]] key) and src takes pictures. Anything else is dropped, and so is an empty one, so wrap an optional link in {{#if key}}.
- Headings: don't use h2 to h6 for names inside a component (a card's name, an event's title). They aren't part of the note's outline. Use <p> or <strong> with a class.
- <time datetime="..."> only when the value is a real date (2026-01-31). For free text dates use <p> or <span>.
- Pictures: alt comes from a key. Fall back to another key with a branch: {{#if alt}}<img src="{{image}}" alt="{{alt}}">{{else}}<img src="{{image}}" alt="{{caption}}">{{/if}}. An empty alt means the picture is decoration.
- Hatch wraps the template in <div class="hb-custom hb-x-<name>">, which clips what it draws to its own box (with 4px to spare for shadows and focus rings). Nothing can stick out: keep markers, dots and badges inside with padding, never at negative offsets.

Interactions: there are two, and Hatch does both. Nothing else can react to a click.

Checkboxes. A <button data-hb-check="done" aria-label="..."></button> is a checkbox for the boolean key done (an item's key inside {{#each}}, or the component's own). Hatch draws it as its own checkbox, ticked when the value is true, and in a note a click writes the new value into the block's text. On a published site it only shows. Leave the box's look alone (no size, border or background on it), only place it. Hatch gives it a finger-sized target on touch screens itself. Give the label text beside it the done look with :has(): .task:has([aria-checked=true]) .name { color: var(--h-text-muted); text-decoration: line-through; }. Use it for tasks, milestones and checklists, never ☐ or ✓ characters. The shape:

  <ul class="tasks">
    {{#each tasks}}<li class="task"><button data-hb-check="done" aria-label="Done: {{title}}"></button><span class="name">{{title}}</span></li>{{/each}}
  </ul>

  .tasks { display: flex; flex-direction: column; gap: 8px; padding: 0; list-style: none; }
  .task { display: flex; align-items: center; gap: 8px; }

Scrolling. A <button data-hb-scroll="prev"> or "next" scrolls the element with data-hb-track (in the same block) sideways by its visible width, and gets the disabled attribute at the end it points to (Hatch dims it, style :disabled if you want more). Give the track scroll-snap-type: x mandatory and each item scroll-snap-align: start, so it always stops on an item. Make the track focusable (tabindex="0") so arrow keys scroll it too. That covers carousels and galleries. The shape:

  <section class="slider" aria-roledescription="carousel" aria-label="{{label}}">
    <div class="track" data-hb-track tabindex="0">
      {{#each slides}}<figure class="slide" role="group" aria-roledescription="slide" aria-label="{{@number}} of {{@count}}">...</figure>{{/each}}
    </div>
    <button class="arrow" data-hb-scroll="prev" aria-label="Previous"></button>
    <button class="arrow" data-hb-scroll="next" aria-label="Next"></button>
  </section>

  .track { display: flex; overflow-x: auto; scroll-snap-type: x mandatory; scrollbar-width: none; }
  .slide { flex: 0 0 100%; margin: 0; scroll-snap-align: start; }

Draw arrows with CSS (a ::before with two borders, rotated) rather than characters, so they match the app's icons.

Long lists. For a table or feed that can run long (transactions, orders, log lines), add a top-level field more: rows (rows being the items key). Hatch draws the first 50 items, holds back the rest, and puts its own Show 50 more button and a count under the component. more: { key: rows, step: 25 } changes how many come each time. Write {{#each rows}} once, not inside another {{#each}}, with each item as one element (<li> or a row's <div>). Never write a Show more button or "N more" text yourself, and never cut the list with a limit key just to keep it short.

## Bars and counts

data-hb-percent="{{key}}" on any element hands a number from 0 to 100 to its CSS as var(--hb-percent) (40 becomes 40%), and makes it a progressbar for screen readers. Draw a bar with it:

  <div class="bar" data-hb-percent="{{tasks.donePercent}}" aria-label="Progress"></div>

  .bar { height: 8px; border-radius: 4px; background: var(--h-surface-active); overflow: hidden; }
  .bar::before { content: ""; display: block; height: 100%; width: var(--hb-percent); background: var(--h-accent); }

An items key has counts Hatch works out: ${list(ITEMS_PARTS)}, where <flag> is one of its boolean item keys. With items tasks that each have done: {{tasks.count}} is how many there are, {{tasks.doneCount}} how many are done, and {{tasks.donePercent}} that as a whole percent. So progress follows the ticked items by itself: don't make people type a percent that can disagree with them. Write it as {{tasks.doneCount}} of {{tasks.count}} done.

## Dates

A date key (type: date, written 2026-06-14) has parts Hatch works out when the block is drawn, using the viewer's today. Write them as {{key.part}}: ${list(DATE_PARTS)}.
- {{when.date}}: 14 June 2026. {{when.weekday}}: Sunday.
- {{when.daysLeft}}: days from today until it, 0 once it has come. {{when.daysAgo}}: days since it, 0 before it.
- {{when.days}}: "day" or "days", to match the number beside it, either one ({{when.daysLeft}} {{when.days}} left, overdue by {{when.daysAgo}} {{when.days}}).
- {{when.relative}}: "in 12 days", "tomorrow", "today", "yesterday" or "3 days ago".
- {{#if when.past}}, {{#if when.today}}, {{#if when.future}}: which side of today it is.
A countdown is a date key plus these: {{#if when.past}}...{{else}}{{#if when.today}}...{{else}}{{when.daysLeft}} {{when.days}} left{{/if}}{{/if}}. Always cover the past and today, never show a negative or stale number, and use <time datetime="{{when}}">{{when.date}}</time> for the date itself. The parts are worked out when a note opens, and on a published site when it is published, so they don't tick live.

## Numbers

A number key has two parts: {{n.grouped}} is 12,345 and {{n.short}} is 12.3k (also 1.3M, 2B). {{n}} alone is the number as it is.

## Live data

A component can show current values from any public JSON address, like a GitHub repo's stars, a package's downloads or a status page. Add "data" to the file:

  keys:
    repo:
      type: text
      required: true
      doc: The repository, like vitejs/vite
  data:
    url: https://api.github.com/repos/{{repo}}
    every: 1h
    keys:
      stars:
        type: number
        from: stargazers_count
      pushed:
        type: date
        from: pushed_at

- url: https:// and the host written out. {{key}} holes after the host take the block's own text, number or enum keys (a / stays a /, so owner/name works). Never a key or password in the address: if the source needs one, name an environment variable that starts with HATCH_DATA_ in "token" (token: HATCH_DATA_GITHUB). The key itself never goes in the vault.
- every: how often values are read again: ${Object.keys(DATA_EVERY).join(', ')} (1h when left out).
- keys: what to read from the answer. Each has a type (${list(DATA_TYPES)}) and "from", a dot path into the JSON (owner.login, items.0.name; the key's own name when left out). An items key lists its item keys with paths inside each item. A data key never shares a name with the component's keys, and a block can't set it.
- The template reads data keys like any key. {{#if @data}} is true once values have arrived: always give the else part words for before then (Stars show once loaded), never an empty box or a 0.
- Values are read when a note opens, when the site is built (so pages show them with no script), and on Cloudflare Pages again as pages go out, once they're older than every. A source that fails keeps the last values.

Nothing else is worked out: beyond date parts, number parts and item counts, no adding up numbers, sorting, filtering or timers. Values show exactly as written. Anything else that needs code (tabs, accordions, menus, timers, counters) isn't possible. If someone asks for one, say so and offer a static version, such as every panel shown one after another. Built-in blocks already cover tabs (\`\`\`tabs) and forms (\`\`\`form).

## Style

Plain CSS rules. Each selector is scoped to the component: ".title" means ".hb-x-<name> .title", and "&" is the component's own box ("&:hover"). Any selector works inside that (classes, tags, :hover, :focus-visible, :has(), :first-child, :only-child, ::before). Only @media and @container are allowed as at-rules, one level deep (give an element inside the component "container-type: inline-size" and @container sizes the layout to the component, not the window). Any property is fine (opacity, transform, text-decoration, grid...) as long as its value follows these rules:

- Colors, backgrounds, borders, shadows and fonts may only use theme tokens and plain words (none, solid, transparent, currentColor, inherit). No #hex, rgb(), hsl() or color names. color-mix(in srgb, var(--h-text) 8%, transparent) is fine for tints.
- No url(), attr(), @import, @font-face or @keyframes. Quoted text only in content, one piece, like content: "—" or content: "\\2014".
- Leave fonts alone: the component inherits the page's font. Use var(--h-font-mono) for code-like text.
- Unknown tokens are refused, so use only the ones listed below. Each says what Hatch uses it for: pick by meaning, not by how the color looks in one theme.

Color tokens:
${described(colors)}

Size, corner, shadow and timing tokens:
${described(sizes)}

## Look like Hatch

A component sits in someone's note, between paragraphs. It should look like it was always part of Hatch:
- Quiet. No gradients, glows, or shadows except on buttons (--h-shadow-button).
- Layers. The note is --h-bg. A box on it is --h-surface with 1px solid var(--h-border-strong), or no fill and just that border. Anything with its own fill inside a --h-surface box (a chip, a number tile, a badge) is --h-bg with 1px solid var(--h-border-strong), or --h-surface-active. Never --h-bg-subtle or --h-surface-hover inside --h-surface: they are nearly the same color, so the fill disappears. At most two layers.
- Accent color (--h-accent) only for something active or selected, never for decoration or "recommended". To make one item stand out, give it --h-border-strong and a plain badge (text in --h-text-muted on the next layer, as above). Status colors (--h-danger and friends, with their -bg and -border) only for status.
- Text weights 400 and 500 only (or var(--h-weight-regular) and var(--h-weight-medium)). Sentence case. No all caps, no letter spacing tricks.
- Text sizes. The component starts at the note's own size (1em, about 16px). Main text and lists stay at 1em. A title is 1em or 1.125em at weight 500, never smaller than the text under it. Labels and secondary lines are var(--h-text-sm) in --h-text-muted. One big figure (a number, a quote) can go to 1.25em to 2em.
- Hatch clears the note's own styles inside a component: a <blockquote> has no bar, and lists, paragraphs and figures have no margins. Draw exactly what you want once (one bar for a quote, not one on the figure and one on the blockquote), and space things with gap or margin yourself.
- Lines of small facts (owner, due date, days left) are a row that wraps whole items: the row is display: flex; flex-wrap: wrap; gap: 4px 16px, and each fact is one <span> with white-space: nowrap. Put all of one fact in its span ("Due 20 December 2026 · 19 days left"), never a separator dangling at a line end.
- Links in a component read as part of the text (same color, a quiet underline that firms up on hover). Hatch already styles them that way, so leave <a> alone unless it is a button.
- Attributions and sources read as plain text: "— Name" in --h-text-muted with the dash from CSS (figcaption::before { content: "— "; }). A link inside one stays the same color, underlined only on hover.
- Corners from the radius tokens: --h-radius-sm for buttons, --h-radius or --h-radius-lg for boxes, --h-radius-xl for big pictures.
- Spacing (padding, margin, gap) in multiples of 4px. Text sizes in em or the --h-text-* tokens. Widths, heights and 1px or 2px borders in px are fine. 50% makes a circle (dots, avatars).
- Buttons: var(--h-control) tall (30px), --h-radius-sm, background var(--h-surface-elevated), box-shadow var(--h-shadow-button), hover background var(--h-surface-hover). Focus: outline none and box-shadow var(--h-focus-ring).
- Keyboard and screen readers: real <button> elements with an aria-label when they have no text, alt text from a key, an aria-label on your outermost element (fixed text, or from a key, so several blocks in one note read apart: aria-label="Project: {{name}}"), lists as <ul> or <ol>, and a visible focus style (:focus-visible) on anything focusable. role and aria-roledescription only where a pattern needs them (a carousel and its slides, as above).
- Phones: nothing wider than the page (use max-width: 100% and flex-wrap), and controls at least 44px under @media (pointer: coarse).
- Dark mode comes free from the tokens. Never hard-code a light or dark color.
- Hover transitions use var(--h-dur-1) and nothing longer than 300ms.

## Example

${COMPONENTS_DIR}/pull-quote.yaml:

\`\`\`yaml
${EXAMPLE_COMPONENT.trimEnd()}
\`\`\`

A note then uses it like any component:

\`\`\`\`md
\`\`\`pull-quote
quote: Simple things should be simple.
by: Alan Kay
\`\`\`
\`\`\`\`

## Parts of a site

A component can stand in for a part of a published blog or portfolio: add \`part:\` with one of these, then pick it in the site's Look panel (Blocks) or in .hatch/site.json as \`"parts": { "toc": "<name>" }\`. The site fills its keys, so use only the keys that part gives, and give an example with made-up values.
${partsList()}
In a toc, the site marks the heading being read with aria-current="location" on its link: style \`a[aria-current]\`.

## Before you finish

Check the whole file before you hand it over: check_component_file (MCP), or propose_component and save_component, which check it first and refuse it while any problem, warning or error, is left. Fix everything listed and try again. Then show it: propose a note change (or write a note) with a block of it, using the person's own pictures or text where there are some.`
}
