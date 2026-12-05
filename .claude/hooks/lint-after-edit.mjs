#!/usr/bin/env node
// After an agent edits a file, lint just that file and hand any new problems
// straight back, so they get fixed now instead of at the end in CI.
// Runs scripts/lint.mjs: oxlint with type information, the design rules and
// the ban on comments that switch checks off, all against scripts/lint/baseline.json.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'

const root = process.env.CLAUDE_PROJECT_DIR ?? resolve(import.meta.dirname, '../..')
let input = {}
try {
  input = JSON.parse(readFileSync(0, 'utf8'))
} catch {
  process.exit(0)
}
const path = input.tool_input?.file_path
if (typeof path !== 'string') process.exit(0)
const file = relative(root, resolve(root, path))

const lintable = /^(packages|apps|scripts)\/.+\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|css)$/
if (!lintable.test(file) || /(^|\/)(node_modules|dist)\//.test(file) || !existsSync(resolve(root, file))) process.exit(0)
if (!existsSync(resolve(root, 'node_modules/.bin/oxlint'))) process.exit(0)

const run = spawnSync('node', ['scripts/lint.mjs', '--files', file], { cwd: root, encoding: 'utf8' })
if (run.status === 0) process.exit(0)

process.stderr.write(
  `Lint found new problems in ${file}. Fix them now, in this file.\n` +
    'Fix the code. Do not add disable comments, cast to any, or grow scripts/lint/baseline.json.\n' +
    'Design rules are in docs/design-rules.md, the tokens in packages/theme.\n' +
    `${run.stdout}${run.stderr}`,
)
// Exit code 2 sends stderr back to the agent
process.exit(2)
