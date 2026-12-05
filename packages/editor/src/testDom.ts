import { type HNode, parseHtml } from '@hatch/import'

/**
 * A very small DOM for tests, with just what ProseMirror's DOMParser reads.
 * Tests run in Node without a browser, and this lets them push pasted HTML
 * through the editor's real parse rules.
 */
export class TestNode {
  parentNode: TestNode | null = null
  childNodes: TestNode[] = []
  nodeValue: string | null = null
  readonly attrs: Record<string, string>
  readonly style: Record<string, unknown>
  readonly ownerDocument = { createTextNode: (t: string) => TestNode.text(t) }

  constructor(
    readonly nodeType: 1 | 3,
    readonly nodeName: string,
    attrs: Record<string, string> = {},
  ) {
    this.attrs = attrs
    const decl = (attrs.style ?? '')
      .split(';')
      .map((p) => p.split(':').map((x) => x.trim()))
      .filter((p): p is [string, string] => p.length === 2 && !!p[0])
    this.style = {
      length: decl.length,
      item: (i: number) => decl[i]![0],
      getPropertyValue: (name: string) => decl.find((d) => d[0] === name)?.[1] ?? '',
      textAlign: decl.find((d) => d[0] === 'text-align')?.[1] ?? '',
      whiteSpace: decl.find((d) => d[0] === 'white-space')?.[1] ?? '',
    }
  }

  static text(t: string): TestNode {
    const n = new TestNode(3, '#text')
    n.nodeValue = t
    return n
  }

  get tagName() {
    return this.nodeName
  }
  get firstChild(): TestNode | null {
    return this.childNodes[0] ?? null
  }
  get lastChild(): TestNode | null {
    return this.childNodes[this.childNodes.length - 1] ?? null
  }
  get nextSibling(): TestNode | null {
    const s = this.parentNode?.childNodes
    return s ? (s[s.indexOf(this) + 1] ?? null) : null
  }
  get previousSibling(): TestNode | null {
    const s = this.parentNode?.childNodes
    return s ? (s[s.indexOf(this) - 1] ?? null) : null
  }
  get textContent(): string {
    return this.nodeType === 3 ? (this.nodeValue ?? '') : this.childNodes.map((c) => c.textContent).join('')
  }
  getAttribute(name: string): string | null {
    return this.attrs[name] ?? null
  }
  hasAttribute(name: string): boolean {
    return name in this.attrs
  }
  appendChild(child: TestNode): TestNode {
    child.parentNode?.removeChild(child)
    child.parentNode = this
    this.childNodes.push(child)
    return child
  }
  removeChild(child: TestNode): TestNode {
    this.childNodes = this.childNodes.filter((c) => c !== child)
    child.parentNode = null
    return child
  }
  contains(other: TestNode | null): boolean {
    for (let n = other; n; n = n.parentNode) if (n === this) return true
    return false
  }
  /** Selectors of the kind parse rules use: `tag`, `tag.class`, `tag[attr]`, `tag[attr=value]`, and lists of those */
  matches(selector: string): boolean {
    return selector.split(',').some((part) => {
      const m = /^([a-z0-9]*)((?:\.[\w-]+|\[[^\]]+\])*)$/i.exec(part.trim())
      if (!m) return false
      if (m[1] && m[1].toUpperCase() !== this.nodeName) return false
      for (const cond of m[2]!.match(/\.[\w-]+|\[[^\]]+\]/g) ?? []) {
        if (cond[0] === '.') {
          if (!(this.attrs.class ?? '').split(/\s+/).includes(cond.slice(1))) return false
        } else {
          const [name, value] = cond.slice(1, -1).split('=') as [string, string | undefined]
          if (!(name in this.attrs)) return false
          if (value !== undefined && this.attrs[name] !== value.replace(/^["']|["']$/g, '')) return false
        }
      }
      return true
    })
  }
  querySelector(selector: string): TestNode | null {
    for (const c of this.childNodes) {
      if (c.nodeType === 1 && c.matches(selector)) return c
      const inner = c.querySelector(selector)
      if (inner) return inner
    }
    return null
  }
}

/** Parse HTML into a test DOM, under a <div> */
export function testDom(html: string): TestNode {
  const build = (h: HNode, parent: TestNode) => {
    for (const c of h.children) {
      if (c.tag === '#text') parent.appendChild(TestNode.text(c.text ?? ''))
      else build(c, parent.appendChild(new TestNode(1, c.tag.toUpperCase(), c.attrs)))
    }
  }
  const root = new TestNode(1, 'DIV')
  build(parseHtml(html), root)
  return root
}
