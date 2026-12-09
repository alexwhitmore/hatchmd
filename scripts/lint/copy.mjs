// Interface copy rules from docs/design-rules.md that a machine can check: the
// words and punctuation people read in the app's own strings. It reads string
// literals and JSX text only, so comments, keys and code are left alone.
// `node scripts/lint/copy.mjs --self-test` checks the rules themselves.

import ts from 'typescript'

/** @typedef {{ code: string, message: string, severity: string, filename: string, line: number, column: number }} Diagnostic */

/** Code that draws Hatch's own interface. Published pages and server pages carry the person's words, and prompts are for models */
const FILES = /^(packages\/(app|ui-dom|plugins|editor)\/src|apps\/(team|wiki)\/src)\/.*(?<!\.test)\.(tsx?|mjs)$/

const HYPE =
  /\b(seamless(ly)?|supercharge[ds]?|effortless(ly)?|powerful|magic(al)?|robust|blazing(ly)?|revolutioni[sz]e[ds]?|game-changing|cutting-edge|next-generation|world-class|best-in-class|unleash(es)?)\b/i

/** @type {{ code: string, test: (text: string) => RegExpExecArray | null, message: string }[]} */
const RULES = [
  {
    code: 'design/copy-ellipsis',
    // A word that trails off (Saving…, Search notes…). A lone … that marks cut text, and … standing in a URL, are fine
    test: (t) => /\p{L}[\p{L}\p{N})]*…\s*$/u.exec(t),
    message: 'No ellipsis in interface text. "Search notes", not "Search notes…". A busy button keeps its label and shows a spinner (Button\'s `loading`).',
  },
  {
    code: 'design/copy-em-dash',
    test: (t) => /\p{L}[\s"”)]*—[\s"“(]*\p{L}/u.exec(t),
    message: 'No em dash in interface text. Use a period, a comma or a colon, or split the sentence.',
  },
  {
    code: 'design/copy-exclamation',
    test: (t) => /\p{L}[)"”]?!+["”]?\s*$/u.exec(t),
    message: 'No exclamation marks in interface text. Say what happened, calmly: "Saved to Downloads", not "Saved!".',
  },
  {
    code: 'design/copy-hype',
    // Sentences only (they start with a capital), so search keywords like "sparkles new magic" pass
    test: (t) => (/^\s*\p{Lu}/u.test(t) ? HYPE.exec(t) : null),
    message: 'No vague marketing words in the interface. Say what it literally does, with a verb and its object.',
  },
  {
    code: 'design/copy-emoji',
    // Emojis mixed with words in interface copy (standalone emoji picker values have no letters)
    test: (t) => (/\p{L}/u.test(t) ? /(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F)/u.exec(t) : null),
    message: 'No emojis in interface copy (docs/design-rules.md, Never). Use plain words, or a Lucide icon via <Icon>.',
  },
]

/** @param {string} file */
export const copyApplies = (file) => FILES.test(file)

/**
 * @param {string} file
 * @param {string} text
 * @returns {Diagnostic[]}
 */
export function copyDiagnostics(file, text) {
  const src = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  /** @type {Diagnostic[]} */
  const out = []
  /** @param {ts.Node} node */
  const visit = (node) => {
    const words = copyOf(node)
    if (words !== null) {
      for (const r of RULES) {
        if (!r.test(words)) continue
        const { line, character } = src.getLineAndCharacterOfPosition(node.getStart(src))
        out.push({ code: r.code, message: r.message, severity: 'error', filename: file, line: line + 1, column: character + 1 })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(src)
  return out
}

/**
 * The text a node shows, if it's a string or JSX text, and not a module path
 * @param {ts.Node} node
 */
function copyOf(node) {
  if (ts.isJsxText(node)) return node.text
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
    const p = node.parent
    if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isExternalModuleReference(p) || ts.isLiteralTypeNode(p)) return null
    if (ts.isCallExpression(p) && p.expression.kind === ts.SyntaxKind.ImportKeyword) return null
    return node.text
  }
  return null
}

if (process.argv.includes('--self-test')) {
  const bad = [
    `<button>Search notes…</button>`,
    `toast('Saving…')`,
    `const a = <p placeholder="Find a note…" />`,
    `<p>Sync is on — your notes are safe</p>`,
    `notify(\`Saved \${n} notes!\`)`,
    `<p>Saved!</p>`,
    `<h2>A powerful way to write</h2>`,
    `label: 'Seamless sync'`,
    `<button>🚀 Launch site</button>`,
    `toast('Saved 🎉')`,
  ]
  const good = [
    `const cut = q.slice(0, 140) + '…'`,
    `const parts = ['…', ...rest]`,
    `<input placeholder="https://hooks.example.com/…" />`,
    `block('divider', 'Divider', '—')`,
    `if (e.key === '!') go()`,
    `const keywords = ['sparkles new magic']`,
    `// Loading… — a comment!`,
    `<p>Search notes</p>`,
    `type T = 'Wow!'`,
    `import x from './magic-powerful.js'`,
    `const picker = ['📝', '🚀']`,
  ]
  let failed = 0
  for (const [i, code] of bad.entries()) {
    if (copyDiagnostics(`packages/app/src/bad${i}.tsx`, code).length !== 1) {
      console.error(`missed or doubled: ${code}`)
      failed++
    }
  }
  for (const [i, code] of good.entries()) {
    const found = copyDiagnostics(`packages/app/src/good${i}.tsx`, code)
    if (found.length) {
      console.error(`false alarm (${found[0].code}): ${code}`)
      failed++
    }
  }
  if (!copyApplies('packages/app/src/x.tsx') || copyApplies('packages/app/src/x.test.tsx') || copyApplies('packages/publish/src/site.ts')) {
    console.error('copyApplies picks the wrong files')
    failed++
  }
  console.log(failed ? `${failed} failed` : `ok: ${bad.length} caught, ${good.length} passed`)
  process.exit(failed ? 1 : 0)
}
