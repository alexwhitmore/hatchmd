import { describe, expect, it } from 'vitest'
import { conventionDiagnostics, conventionsApply } from './conventions.mjs'
import { copyDiagnostics } from './copy.mjs'

const conv = (text: string, file = 'packages/app/src/components/Sample.tsx') => conventionDiagnostics(file, text)
const codes = (text: string, file = 'packages/app/src/components/Sample.tsx') => conv(text, file).map((d) => d.code)

describe('design convention lint checks', () => {
  it('applies to Hatch UI code and skips published sites, registry and tests', () => {
    expect(conventionsApply('packages/app/src/components/Sample.tsx')).toBe(true)
    expect(conventionsApply('apps/team/src/ui/Board.tsx')).toBe(true)
    expect(conventionsApply('apps/wiki/src/ui/Page.tsx')).toBe(true)
    expect(conventionsApply('packages/editor/src/core.ts')).toBe(true)
    expect(conventionsApply('apps/registry/src/hatch/board.tsx')).toBe(false)
    expect(conventionsApply('apps/shadcn-demo/src/App.tsx')).toBe(false)
    expect(conventionsApply('packages/app/src/components/Sample.test.tsx')).toBe(false)
    // Published sites keep native HTML controls so they work without JavaScript
    expect(codes('<select><option>A</option></select><input type="date" />', 'packages/publish/src/forms.ts')).toEqual([])
  })

  it('catches native <select> in UI code including apps and editor', () => {
    const bad = conv('<select value={v}><option>A</option></select>', 'apps/team/src/ui/Filter.tsx')
    expect(bad.map((d) => d.code)).toEqual(['hatch/use-select'])
    expect(bad[0].message).toContain('<Select>')
    expect(codes(`document.createElement('select')`, 'packages/editor/src/x.ts')).toEqual(['hatch/use-select'])

    expect(codes('<Select value={v} options={opts} onChange={setV} />', 'apps/team/src/ui/Filter.tsx')).toEqual([])
    expect(codes('// Never write <select> here')).toEqual([])
  })

  it('catches a <button> dressed as the shared Button or IconButton', () => {
    expect(codes('<button type="button" className="h-btn primary" onClick={go}>Save</button>')).toEqual(['hatch/use-button'])
    expect(conv('<button className={"h-icon-btn"} aria-label="Undo" />')[0].message).toContain('<IconButton>')
    expect(codes('<Button variant="primary" onClick={go}>Save</Button>')).toEqual([])
    // A class that only starts the same is someone else's
    expect(codes('<button className="h-btn-row" onClick={go} />')).toEqual([])
    expect(codes('<button className="h-btn" />', 'packages/app/src/components/ui.tsx')).toEqual([])
  })

  it('catches native date and time inputs', () => {
    const bad = conv('<input className="h-input"\n  type="date" value={d} />')
    expect(bad.map((d) => d.code)).toEqual(['hatch/use-date-picker'])
    expect(bad[0].message).toContain('<DatePicker>')
    expect(codes(`<input type={'datetime-local'} />`)).toEqual(['hatch/use-date-picker'])
    expect(codes(`el.type = 'time'`, 'packages/plugins/src/x.ts')).toEqual(['hatch/use-date-picker'])

    expect(codes('<DatePicker anchor={el} value={d} label="Due" onChange={setD} onClose={close} />')).toEqual([])
    expect(codes('<input className="h-input" type="text" value={v} />')).toEqual([])
    expect(codes('<input className="h-input" type="search" value={v} />')).toEqual([])
  })

  it('catches native browser title tooltips while allowing Dialog title and iframe title', () => {
    const bad = conv('<button className="h-tab" title="Close" onClick={close} />')
    expect(bad.map((d) => d.code)).toEqual(['hatch/no-title-tooltip'])
    expect(bad[0].message).toContain('data-tip')
    expect(codes('<IconButton label="Close" icon="x" title="Close" />')).toEqual(['hatch/no-title-tooltip'])
    expect(codes('<span\n  className="x"\n  title={tip}>Hi</span>')).toEqual(['hatch/no-title-tooltip'])
    expect(codes(`el.setAttribute('title', 'Close')`, 'packages/ui-dom/src/x.ts')).toEqual(['hatch/no-title-tooltip'])

    // Good: Hatch tooltips, Dialog/Confirm title prop, iframe accessible title
    expect(
      codes(`
        <IconButton label="Close" tooltip="Close" icon="x" />
        <button className="h-tab" data-tip="Save note">Save</button>
        <Dialog open={open} onClose={close} title="Settings">Body</Dialog>
        <iframe src={url} title="Embedded preview" />
      `),
    ).toEqual([])
  })

  it('catches external icon libs, inline <svg> icons and unknown <Icon> names', () => {
    const lib = conv(`import { Search } from 'lucide-react'`)
    expect(lib.map((d) => d.code)).toEqual(['hatch/use-icon'])
    expect(lib[0].message).toContain('components/Icon.tsx')

    const svg = conv('<button className="h-tab"><svg viewBox="0 0 24 24"><path d="M5 12h14" /></svg></button>')
    expect(svg.map((d) => d.code)).toEqual(['hatch/use-icon'])

    const unknown = conv('<Icon name="not-a-real-lucide-icon" size={16} />')
    expect(unknown.map((d) => d.code)).toEqual(['hatch/use-icon'])
    expect(unknown[0].message).toContain('scripts/icons.map.json')

    // Good: valid Hatch Icon names, iconSvg from @hatch/icons, dynamic plugin icon variable, Icon.tsx itself
    expect(
      codes(`
        import { Icon } from './Icon.tsx'
        const ok = <Icon name="search" size={16} />
        const dyn = <Icon name={pluginIcon} size={16} />
      `),
    ).toEqual([])
    expect(codes('<svg viewBox="0 0 24 24" />', 'packages/app/src/components/Icon.tsx')).toEqual([])
  })

  it('catches external UI component libraries and raw shadcn UI imports in app code', () => {
    const radix = conv(`import * as Dialog from '@radix-ui/react-dialog'`)
    expect(radix.map((d) => d.code)).toEqual(['hatch/no-external-ui'])
    expect(radix[0].message).toContain('components/ui.tsx')

    expect(codes(`import { Button } from '@/components/ui/button'`)).toEqual(['hatch/no-external-ui'])
    expect(codes(`import { Menu } from '@headlessui/react'`)).toEqual(['hatch/no-external-ui'])
    expect(codes(`import { toast } from 'sonner'`)).toEqual(['hatch/no-external-ui'])
    expect(codes(`import { Command } from 'cmdk'`, 'apps/team/src/ui/Search.tsx')).toEqual(['hatch/no-external-ui'])

    // Good: Hatch's own shared controls and core packages
    expect(
      codes(`
        import { Button, Dialog, Menu } from './ui.tsx'
        import { Select } from './Select.tsx'
        import { DatePicker } from './DatePicker.tsx'
        import { iconButton } from '@hatch/ui-dom'
      `),
    ).toEqual([])
  })

  it('catches emojis in interface copy while allowing standalone picker emojis', () => {
    const bad = copyDiagnostics('packages/app/src/components/Sample.tsx', `<button>🚀 Launch</button>\nconst s = 'Saved 🎉'`)
    expect(bad.map((d) => d.code)).toEqual(['design/copy-emoji', 'design/copy-emoji'])
    expect(copyDiagnostics('packages/app/src/components/Sample.tsx', `const emojis = ['🚀', '📝']\nconst label = 'Launch'`)).toEqual([])
  })
})
