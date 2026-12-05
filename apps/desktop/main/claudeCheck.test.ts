import { describe, expect, it } from 'vitest'
import { answerFrom, CHECK_ARGS } from './claudeCheck.ts'

const line = (o: object) => JSON.stringify(o)
const init = (o: object = {}) => line({ type: 'system', subtype: 'init', tools: [], mcp_servers: [], ...o })
const result = line({ type: 'result', result: '{"checks":[]}', is_error: false })

describe('the Claude Code check', () => {
  it('turns everything off by allow-list', () => {
    const at = (flag: string) => CHECK_ARGS[CHECK_ARGS.indexOf(flag) + 1]
    expect(at('--tools')).toBe('')
    expect(at('--setting-sources')).toBe('')
    expect(at('--max-turns')).toBe('1')
    for (const flag of ['-p', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence', '--system-prompt']) expect(CHECK_ARGS).toContain(flag)
    // Nothing that would turn tools back on
    expect(CHECK_ARGS.some((a) => /allowed|permission|dangerously|^--mcp-config$/i.test(a))).toBe(false)
  })

  it('takes the answer only after a start message with no tools and no MCP servers', () => {
    expect(JSON.parse(answerFrom([init(), 'not json', result].join('\n')))).toEqual({ result: '{"checks":[]}', is_error: false })
    expect(JSON.parse(answerFrom([init({ mcp_servers: undefined }), result].join('\n'))).is_error).toBe(false)
  })

  it('stops when a tool or MCP server is there anyway', () => {
    expect(() => answerFrom([init({ tools: ['Bash'] }), result].join('\n'))).toThrow(/tools turned on/)
    expect(() => answerFrom([init({ mcp_servers: [{ name: 'x', status: 'connected' }] }), result].join('\n'))).toThrow(/tools turned on/)
    expect(() => answerFrom([init({ tools: undefined }), result].join('\n'))).toThrow(/tools turned on/)
  })

  it('ignores an answer without a start message, and no answer at all', () => {
    expect(() => answerFrom(result)).toThrow(/didn’t say which tools/)
    expect(() => answerFrom(init())).toThrow(/didn’t answer/)
  })
})
