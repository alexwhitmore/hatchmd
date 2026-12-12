// A temporary page with every building block of the app, for review.
// Open the app with ?kit at the end of the address. Not linked from anywhere.
import { Blocks, codeHighlight, createEditor, editBlock, type Editor, RichRender } from '@hatch/editor'
import { parseBlocks } from '@hatch/markdown'
import { esc, renderBlocks } from '@hatch/text'
import { applyTheme, hatchDark, hatchLight } from '@hatch/theme'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { Icon } from './Icon.tsx'
import { ICONS } from '@hatch/icons'
import { button as domButton, ghostButton, iconButton, installTooltips, segmented, toolbar, hotkeyText } from '@hatch/ui-dom'
import { Button, Confirm, Dialog, Disclosure, DomSlot, Keys, Menu, type MenuEntry, Popover, Range, Segmented, Switch, SwitchRow } from './ui.tsx'
import { SitesList } from './Sites.tsx'
import '../styles/views/kit.css'
import { SidebarCardView } from './SidebarCard.tsx'
import { GET_STARTED, GET_STARTED_SITE } from '../guides.ts'
import type { Announcement } from '../cards.ts'
import { Select } from './Select.tsx'

const KIT_NEWS: Announcement = {
  kind: 'announcement',
  id: 'kit-news',
  title: 'Present any note',
  body: 'Headings become slides. Press Present in the note menu.',
  from: '2026-01-01',
  action: { label: 'Show me', run() {} },
}

const SAMPLE = `# Heading one

A paragraph with **bold**, *italic*, ~~struck~~, \`inline code\`, ==highlight==, a [[Wiki link]], a [web link](https://example.com) and a #tag.

## Heading two

### Heading three

- A bullet
- Another bullet
  - Nested
1. First
2. Second
- [ ] A task
- [x] A done task

> A plain quote.

> [!note] Note
> Callouts come in a few kinds.

> [!tip] Tip
> Something helpful.

> [!warning] Warning
> Something to watch out for.

> [!danger] Danger
> Something that can go wrong.

> [!success] Done
> Something that worked.

\`\`\`ts
// Code with highlighting
export function greet(name: string): string {
  const n = 42
  return \`Hello \${name}\` + n
}
\`\`\`

| Name | Role | Since |
| --- | --- | --- |
| Ada | Engineer | 2021 |
| Lin | Designer | 2023 |

A wide table scrolls sideways and keeps its first column:

| Feature | Free | Plus | Team | Business | Enterprise | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| Notes | Unlimited | Unlimited | Unlimited | Unlimited | Unlimited | Plain Markdown files |
| Sync | One device | Five devices | Unlimited | Unlimited | Unlimited | End to end encrypted |
| Publishing | One site | Three sites | Ten sites | Unlimited | Unlimited | Custom domains on Plus |

---

\`\`\`tabs
tab: First
The first tab.
tab: Second
The second tab.
\`\`\`

\`\`\`button
text: A button
link: https://example.com
\`\`\`

\`\`\`progress
title: Chapters written
value: 7
max: 12
\`\`\`

\`\`\`chart
type: bar
labels: [Mon, Tue, Wed, Thu]
series:
  - title: Visits
    data: [12, 30, 8, 22]
  - title: Signups
    data: [3, 9, 2, 6]
\`\`\`

\`\`\`form
title: Suggest an idea
folder: Ideas
fields:
  - Idea*
  - Details (long)
  - Email (email)*
  - Area (Editor | Sync | Publishing)
  - Keep me posted (checkbox)
button: Send idea
\`\`\`

Forms sit on the left unless they say otherwise. \`align\` takes left, center, right or full:

\`\`\`form
title: Centered
folder: Ideas
fields:
  - Email (email)*
align: center
\`\`\`

\`\`\`form
title: On the right
folder: Ideas
fields:
  - Email (email)*
align: right
\`\`\`

\`\`\`form
title: Full width
folder: Ideas
fields:
  - Email (email)*
  - Keep me posted (checkbox)
align: full
\`\`\`
`

const EDITING = `\`\`\`progress
title: Chapters written
value: 7
max: 12
\`\`\`

Text after the component. Escape puts the caret here.
`

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="h-kit-section" aria-labelledby={`kit-${title}`}>
      <h2 id={`kit-${title}`} className="h-kit-title">
        {title}
      </h2>
      {children}
    </section>
  )
}

const Row = ({ label, children }: { label?: string; children: ReactNode }) => (
  <div className="h-kit-row">
    <span className="h-kit-label">{label}</span>
    <div className="h-kit-items">{children}</div>
  </div>
)

/** The kit's dropdown: a working one, so its list can be opened and checked */
function KitSelect() {
  const [v, setV] = useState('b')
  return (
    <label className="h-field">
      <span>Select</span>
      <Select
        value={v}
        onChange={setV}
        options={[
          { value: 'a', label: 'First' },
          { value: 'b', label: 'Second' },
          { value: 'c', label: 'Not available', disabled: true },
        ]}
      />
    </label>
  )
}

export function Kit() {
  const [dark, setDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)
  const [dialog, setDialog] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [menu, setMenu] = useState<HTMLElement | null>(null)
  const [pop, setPop] = useState<HTMLElement | null>(null)
  const [on, setOn] = useState(true)
  const [on2, setOn2] = useState(false)
  const [on3, setOn3] = useState(true)
  const [range, setRange] = useState(40)
  const [seg, setSeg] = useState<'a' | 'b' | 'c'>('a')
  const [tab, setTab] = useState(0)
  const host = useRef<HTMLDivElement>(null)
  const host2 = useRef<HTMLDivElement>(null)
  const [checks, setChecks] = useState([false, true])
  const [radio, setRadio] = useState('a')
  const [disclosed, setDisclosed] = useState(true)
  const [cardSteps, setCardSteps] = useState<ReadonlySet<string>>(() => new Set(['search']))
  useEffect(() => installTooltips(), [])

  useEffect(() => {
    applyTheme(dark ? hatchDark : hatchLight)
    document.documentElement.dataset.appearance = dark ? 'dark' : 'light'
  }, [dark])

  useEffect(() => {
    if (!host.current) return
    let ed: Editor | null = createEditor({
      mount: host.current,
      content: SAMPLE,
      extensions: [codeHighlight(), Blocks, RichRender],
      renderMarkdown: (md, asset) => renderBlocks(parseBlocks(md), { link: (t) => `#hb-link:${encodeURIComponent(t)}`, asset, math: (tex) => esc(tex), webEmbeds: 'link' }),
    })
    return () => {
      ed?.destroy()
      ed = null
    }
  }, [])

  // A second editor that starts with a component's source open, so the Done button shows without a click
  useEffect(() => {
    if (!host2.current) return
    let ed: Editor | null = createEditor({ mount: host2.current, content: EDITING, extensions: [codeHighlight(), Blocks, RichRender] })
    editBlock(ed.view)
    return () => {
      ed?.destroy()
      ed = null
    }
  }, [])

  const items: MenuEntry[] = [
    { label: 'Open', icon: 'file', hint: hotkeyText('Mod-O'), onSelect() {} },
    { label: 'Copy link', icon: 'link', onSelect() {} },
    { label: 'Rename', icon: 'edit', onSelect() {} },
    'separator',
    { label: 'Disabled', icon: 'lock', disabled: true, onSelect() {} },
    { label: 'Delete', icon: 'trash', danger: true, onSelect() {} },
  ]

  return (
    <div className="h-kit">
      <header className="h-kit-head">
        <h1>Components</h1>
        <p>Every building block in one place. Hover, focus and click things to see their states.</p>
        <Segmented
          label="Appearance"
          value={dark ? 'dark' : 'light'}
          options={[
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' },
          ]}
          onChange={(v) => setDark(v === 'dark')}
        />
      </header>

      <Section title="Icons">
        <p className="h-kit-note">{Object.keys(ICONS).length} icons from Lucide. Shown at 16 and 20 pixels.</p>
        <div className="h-kit-icons">
          {Object.keys(ICONS).map((n) => (
            <div key={n} className="h-kit-icon">
              <Icon name={n} size={16} />
              <Icon name={n} size={20} />
              <span>{n}</span>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Buttons">
        <Row label="Default">
          <button type="button" className="h-btn">
            Button
          </button>
          <button type="button" className="h-btn primary">
            Primary
          </button>
          <button type="button" className="h-btn accent">
            Accent
          </button>
          <button type="button" className="h-btn flat">
            Flat
          </button>
          <button type="button" className="h-btn ghost">
            Ghost
          </button>
          <button type="button" className="h-btn danger">
            Danger
          </button>
          <button type="button" className="h-btn" disabled>
            Disabled
          </button>
        </Row>
        <Row label="With icon">
          <button type="button" className="h-btn">
            <Icon name="plus" size={14} /> New note
          </button>
          <button type="button" className="h-btn primary">
            <Icon name="cloud" size={14} /> Publish
          </button>
          <button type="button" className="h-btn ghost">
            <Icon name="settings" size={14} /> Settings
          </button>
        </Row>
        <Row label="Busy">
          <Button loading>Save</Button>
          <Button variant="primary" loading>
            Publish changes
          </Button>
          <Button variant="danger" loading>
            Delete account
          </Button>
          <Button size="sm" loading>
            Small
          </Button>
          <Button variant="primary" icon="cloud" loading>
            Publish
          </Button>
        </Row>
        <Row label="Sizes">
          <button type="button" className="h-btn sm">
            Small
          </button>
          <button type="button" className="h-btn">
            Default
          </button>
          <button type="button" className="h-btn lg">
            Large
          </button>
        </Row>
        <Row label="Icon buttons">
          <button type="button" className="h-icon-btn" aria-label="Search">
            <Icon name="search" />
          </button>
          <button type="button" className="h-icon-btn on" aria-label="Sidebar" aria-pressed="true">
            <Icon name="sidebar" />
          </button>
          <button type="button" className="h-icon-btn sm" aria-label="More">
            <Icon name="more" size={14} />
          </button>
          <button type="button" className="h-ghost-btn">
            Ghost text button
          </button>
          <button type="button" className="h-linkbtn">
            Link button
          </button>
        </Row>
        <Row label="Toolbars">
          <div className="h-toolbar sm" role="group" aria-label="Zoom">
            <button type="button" className="h-icon-btn sm" aria-label="Zoom out">
              <Icon name="minus" size={14} />
            </button>
            <button type="button" className="h-icon-btn sm" aria-label="Zoom in">
              <Icon name="plus" size={14} />
            </button>
            <button type="button" className="h-icon-btn sm" aria-label="Fit to view">
              <Icon name="expand" size={14} />
            </button>
          </div>
          <div className="h-toolbar sm" role="toolbar" aria-label="Format text">
            <button type="button" className="h-icon-btn sm" aria-label="Bold" aria-pressed="true">
              <Icon name="bold" />
            </button>
            <button type="button" className="h-icon-btn sm" aria-label="Italic">
              <Icon name="italic" />
            </button>
            <button type="button" className="h-icon-btn sm" aria-label="Code">
              <Icon name="code" />
            </button>
            <span className="h-toolbar-sep" aria-hidden="true" />
            <button type="button" className="h-icon-btn sm" aria-label="Link">
              <Icon name="link2" />
            </button>
            <button type="button" className="h-icon-btn sm" aria-label="Comment" disabled>
              <Icon name="comment" />
            </button>
          </div>
          <div className="h-toolbar" role="toolbar" aria-label="Canvas">
            <Button variant="ghost" icon="plus">
              Card
            </Button>
            <span className="h-toolbar-sep" aria-hidden="true" />
            <button type="button" className="h-icon-btn" aria-label="Undo">
              <Icon name="undo" />
            </button>
            <button type="button" className="h-icon-btn" aria-label="Redo" disabled>
              <Icon name="redo" />
            </button>
            <span className="h-toolbar-sep" aria-hidden="true" />
            <button type="button" className="h-swatch" data-color="none" aria-label="No color" />
            <button type="button" className="h-swatch" style={{ '--sw': 'var(--h-canvas-red)' } as React.CSSProperties} aria-label="Red" aria-pressed="true" />
            <button type="button" className="h-swatch" style={{ '--sw': 'var(--h-canvas-green)' } as React.CSSProperties} aria-label="Green" />
            <Button variant="ghost" icon="trash" className="danger-text">
              Delete
            </Button>
          </div>
        </Row>
        <Row label="Compact icon buttons">
          <button type="button" className="h-icon-btn sm" aria-label="More">
            <Icon name="more" size={14} />
          </button>
          <button type="button" className="h-icon-btn sm raised" aria-label="Copy code">
            <Icon name="copy" size={14} />
          </button>
          <button type="button" className="h-icon-btn raised grip-wide" aria-label="Column options">
            <Icon name="grip" size={12} />
          </button>
          <button type="button" className="h-icon-btn raised grip" aria-label="Row options">
            <Icon name="grip" size={12} />
          </button>
          <button type="button" className="h-icon-btn raised bar" aria-label="Add a row">
            <Icon name="plus" size={12} />
          </button>
          <button type="button" className="h-ghost-btn danger">
            Delete?
          </button>
          <span className="h-chat-chip">
            <Icon name="file" size={12} />
            <span className="h-chat-chip-text">Welcome</span>
            <button type="button" className="h-icon-btn sm nested h-chat-chip-x" aria-label="Don't send Welcome">
              <Icon name="x" size={12} />
            </button>
          </span>
        </Row>
        <Row label="Built without React">
          <DomSlot
            className="h-kit-dom"
            render={(el) => {
              // The same controls from @hatch/ui-dom, as plugins and the editor make them
              const zoom = toolbar({ label: 'Zoom', role: 'group', size: 'sm' })
              zoom.append(
                iconButton({ label: 'Zoom out', icon: 'minus', size: 'sm' }),
                iconButton({ label: 'Zoom in', icon: 'plus', size: 'sm' }),
                iconButton({ label: 'Fit to view', icon: 'expand', size: 'sm' }),
              )
              const seg = segmented({
                label: 'Show',
                value: 'local',
                options: [
                  { value: 'local', label: 'This note' },
                  { value: 'all', label: 'Whole vault' },
                ],
                onChange() {},
              })
              el.append(
                domButton({ label: 'Button' }),
                domButton({ label: 'Publish', variant: 'primary', icon: 'cloud', loading: true }),
                domButton({ label: 'Done', size: 'sm' }),
                iconButton({ label: 'Search', icon: 'search' }),
                ghostButton({ label: 'Insert' }),
                seg.el,
                zoom,
              )
            }}
          />
        </Row>
        <Row label="Badges">
          <span className="h-badge">12</span>
          <span className="h-badge accent">New</span>
          <span className="h-badge success">Live</span>
          <span className="h-badge warning">Draft</span>
          <span className="h-badge danger">Failed</span>
          <span className="h-badge caps">Beta</span>
        </Row>
        <Row label="Keys">
          <Keys hotkey="Mod-k" isMac />
          <Keys hotkey="Mod-Shift-d" isMac />
          <Keys hotkey="Escape" isMac />
        </Row>
      </Section>

      <Section title="Fields">
        <div className="h-kit-fields">
          <label className="h-field">
            <span>Text</span>
            <input className="h-input" placeholder="Placeholder" />
          </label>
          <label className="h-field">
            <span>Filled</span>
            <input className="h-input" defaultValue="Hatch" />
          </label>
          <label className="h-field">
            <span>Disabled</span>
            <input className="h-input" defaultValue="Can't change this" disabled />
          </label>
          <KitSelect />
          <label className="h-field h-kit-wide">
            <span>Text area</span>
            <textarea className="h-input" rows={3} defaultValue="Several lines of text" />
          </label>
          <label className="h-field">
            <span>Range</span>
            <Range min={0} max={100} value={range} onChange={setRange} label="Range" />
          </label>
          <p className="h-form-error">An error message under a field</p>
        </div>
        <Row label="Checkbox">
          {checks.map((c, i) => (
            <label key={i} className="h-kit-check">
              <input type="checkbox" className="h-checkbox" checked={c} onChange={(e) => setChecks(checks.map((x, j) => (j === i ? e.target.checked : x)))} />
              {c ? 'Checked' : 'Not checked'}
            </label>
          ))}
          <label className="h-kit-check">
            <input type="checkbox" className="h-checkbox" disabled />
            Disabled
          </label>
          <label className="h-kit-check">
            <input type="checkbox" className="h-checkbox" disabled defaultChecked />
            Disabled, checked
          </label>
        </Row>
        <Row label="Radio">
          {(['a', 'b'] as const).map((v) => (
            <label key={v} className="h-kit-check">
              <input type="radio" className="h-radio-input" name="kit-radio" checked={radio === v} onChange={() => setRadio(v)} />
              {v === 'a' ? 'One' : 'Two'}
            </label>
          ))}
          <label className="h-kit-check">
            <input type="radio" className="h-radio-input" name="kit-radio-off" disabled />
            Disabled
          </label>
          <label className="h-kit-check">
            <input type="radio" className="h-radio-input" name="kit-radio-off2" disabled defaultChecked />
            Disabled, picked
          </label>
        </Row>
        <Row label="Switch">
          <Switch checked={on} onChange={setOn} label="A switch" />
          <Switch checked={on2} onChange={setOn2} label="Another switch" />
        </Row>
        <Row label="Segmented">
          <Segmented<'a' | 'b' | 'c'>
            label="Pick one"
            value={seg}
            onChange={setSeg}
            options={[
              { value: 'a', label: 'One' },
              { value: 'b', label: 'Two' },
              { value: 'c', label: 'Three' },
            ]}
          />
        </Row>
        <div className="h-kit-box">
          <SwitchRow checked={on3} onChange={setOn3} label="A setting row" description="With a line that explains what it does." />
          <SwitchRow checked={!on3} onChange={(v) => setOn3(!v)} label="The last row" description="Has no line under it." />
        </div>
      </Section>

      <Section title="Tabs">
        <Row label="Views">
          <div className="h-base-tabs" role="tablist" aria-label="Views">
            {(['table', 'board', 'cards', 'calendar', 'chart'] as const).map((k, i) => (
              <button type="button" key={k} role="tab" aria-selected={i === tab} className="h-base-tab" onClick={() => setTab(i)}>
                <Icon name={k} size={15} />
                <span>{k[0]!.toUpperCase() + k.slice(1)}</span>
              </button>
            ))}
          </div>
        </Row>
        <Row label="Settings nav">
          <div className="h-kit-nav" role="tablist" aria-orientation="vertical" aria-label="Settings">
            {(['Appearance', 'Editor', 'Hotkeys', 'Sync'] as const).map((t, i) => (
              <button type="button" key={t} role="tab" aria-selected={i === 0} className="h-settings-tab">
                <Icon name={(['palette', 'type', 'keyboard', 'cloud'] as const)[i]!} size={15} />
                <span>{t}</span>
              </button>
            ))}
          </div>
        </Row>
      </Section>

      <Section title="Menus and popovers">
        <Row label="Open one">
          <button type="button" className="h-btn" onClick={(e) => setMenu(e.currentTarget)}>
            Menu <Icon name="chevronDown" size={14} />
          </button>
          <button type="button" className="h-btn" onClick={(e) => setPop(e.currentTarget)}>
            Popover
          </button>
        </Row>
        <Row label="Always open">
          <div className="h-menu h-kit-static" role="menu" aria-label="Example">
            {items.map((it, i) =>
              it === 'separator' ? (
                <div key={i} className="h-menu-sep" role="separator" />
              ) : (
                <div key={i} role="menuitem" tabIndex={-1} aria-disabled={it.disabled} className={`h-menu-item ${it.danger ? 'danger' : ''}`}>
                  {it.icon && <Icon name={it.icon} size={15} />}
                  <span className="h-menu-label">{it.label}</span>
                  {it.hint && <span className="h-menu-hint">{it.hint}</span>}
                </div>
              ),
            )}
          </div>
        </Row>
        {menu && <Menu anchor={menu} items={items} label="Example" onClose={() => setMenu(null)} />}
        {pop && (
          <Popover anchor={pop} label="Example" onClose={() => setPop(null)}>
            <div className="h-kit-pop">
              <div className="h-field">
                <label htmlFor="kit-pop">Link</label>
                <input id="kit-pop" className="h-input" placeholder="https://" />
              </div>
              <button type="button" className="h-btn sm primary" onClick={() => setPop(null)}>
                Save
              </button>
            </div>
          </Popover>
        )}
      </Section>

      <Section title="Sites">
        <Row label="With sites">
          <div className="h-popover h-sites h-kit-static">
            <SitesList
              rows={[
                { id: '1', title: 'Cabin notes', url: 'https://cabin.example.com/', kind: 'docs', here: true, extras: [{ label: 'Subscribers and email updates', icon: 'mail', to: 'newsletter' }] },
                { id: '2', title: 'Work with us', url: 'https://jobs.example.com/', kind: 'careers', here: false },
                { id: '3', title: 'An older site', url: 'https://old.example.com/', kind: null, here: false },
              ]}
              error={null}
              signedIn
              canSignIn
              vaultName="My vault"
              canSwitchVault
              onManage={() => {}}
              onVisit={() => {}}
              onNew={() => {}}
              onSignIn={() => {}}
              onSwitchVault={() => {}}
            />
          </div>
        </Row>
        <Row label="None, signed out">
          <div className="h-popover h-sites h-kit-static">
            <SitesList
              rows={[]}
              error={null}
              signedIn={false}
              canSignIn
              vaultName="My vault"
              canSwitchVault
              onManage={() => {}}
              onVisit={() => {}}
              onNew={() => {}}
              onSignIn={() => {}}
              onSwitchVault={() => {}}
            />
          </div>
        </Row>
      </Section>

      <Section title="Dialogs">
        <Row>
          <button type="button" className="h-btn" onClick={() => setDialog(true)}>
            Open dialog
          </button>
          <button type="button" className="h-btn danger" onClick={() => setConfirm(true)}>
            Delete
          </button>
        </Row>
        <Dialog open={dialog} onClose={() => setDialog(false)} title="A dialog">
          <div className="h-dialog-body">
            <p>Dialogs hold a short task. Escape or a click outside closes them.</p>
            <div className="h-field">
              <label htmlFor="kit-name">Name</label>
              <input id="kit-name" className="h-input" placeholder="Launch plan" />
            </div>
          </div>
          <div className="h-dialog-actions">
            <button type="button" className="h-btn" onClick={() => setDialog(false)}>
              Cancel
            </button>
            <button type="button" className="h-btn primary" onClick={() => setDialog(false)}>
              Save
            </button>
          </div>
        </Dialog>
        <Confirm open={confirm} title="Delete “Launch plan”?" body="It will be deleted from your vault. This can't be undone from Hatch." action="Delete" onResult={() => setConfirm(false)} />
      </Section>

      <Section title="Toasts">
        <div className="h-kit-toasts">
          <div className="h-toast info">
            <span className="h-toast-text">Saved “Launch plan”</span>
            <button type="button" className="h-toast-action">
              Undo
            </button>
          </div>
          <div className="h-toast warning">
            <Icon name="alert" size={14} />
            <span className="h-toast-text">This note also changed somewhere else</span>
          </div>
          <div className="h-toast error">
            <Icon name="alert" size={14} />
            <span className="h-toast-text">Couldn't reach the server</span>
            <button type="button" className="h-icon-btn h-toast-close" aria-label="Dismiss">
              <Icon name="x" size={12} />
            </button>
          </div>
        </div>
      </Section>

      <Section title="Sidebar rows">
        <div className="h-kit-tree" role="tree" aria-label="Example">
          {[
            ['folder', 'Projects', true],
            ['file', 'Launch plan', false],
            ['file', 'Open note', 'current'],
            ['file', 'Meeting notes', false],
            ['canvas', 'Roadmap board', false],
            ['base', 'Reading list', false],
          ].map(([icon, name, kind]) => (
            <div key={name as string} role="treeitem" aria-selected={kind === 'current'} tabIndex={-1} className="h-tree-row" style={{ paddingLeft: 8 }}>
              <span className="h-tree-chev" aria-hidden>
                {kind === true && <Icon name="chevron" size={12} className="h-chevron open" />}
              </span>
              <span className="h-tree-icon" aria-hidden>
                <Icon name={kind === true ? 'folderOpen' : (icon as string)} size={16} />
              </span>
              <span className="h-tree-label">{name as string}</span>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Sidebar cards">
        <p className="h-kit-note">One at a time, above the account row. A guide checks steps off as they're done, wherever they're done.</p>
        <div className="h-kit-cards">
          <SidebarCardView card={GET_STARTED} done={cardSteps} folded={false} onStep={(id) => setCardSteps(new Set([...cardSteps, id]))} onFold={() => {}} onDismiss={() => setCardSteps(new Set())} />
          <SidebarCardView card={GET_STARTED_SITE} done={new Set(['write'])} folded onStep={() => {}} onFold={() => {}} onDismiss={() => {}} />
          <SidebarCardView card={KIT_NEWS} done={new Set()} folded={false} onStep={() => {}} onFold={() => {}} onDismiss={() => {}} onAction={() => {}} />
        </div>
      </Section>

      <Section title="Rows that open">
        <Disclosure icon={<Icon name="list" size={13} />} summary="Read 3 notes, searched twice" open={disclosed} onToggle={() => setDisclosed(!disclosed)}>
          <span className="h-kit-note">Searched for cabin</span>
          <span className="h-kit-note">Read Projects/Cabin.md</span>
        </Disclosure>
      </Section>

      <Section title="Note content">
        <p className="h-kit-note">A live editor. Click into a component to see its source and suggestions. Done, Escape or a click anywhere else closes the source.</p>
        <div className="h-kit-editor">
          <div ref={host} className="h-editor-host" />
        </div>
      </Section>

      <Section title="Editing a component">
        <p className="h-kit-note">The source is open: colored as YAML, with a Done button in its corner.</p>
        <div className="h-kit-editor">
          <div ref={host2} className="h-editor-host" />
        </div>
      </Section>
    </div>
  )
}
