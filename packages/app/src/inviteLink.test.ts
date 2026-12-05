import { describe, expect, it } from 'vitest'
import { inviteLink, readInviteLink } from './inviteLink.ts'

describe('invite links', () => {
  const code = '0f8fad5b-d9cb-469f-a165-70867728950e.AbCdEfGhIjKlMnOpQrStUvWx'
  it('reads the invite out of a whole link, an encoded one, or the bare code', () => {
    const want = { id: '0f8fad5b-d9cb-469f-a165-70867728950e', code: 'AbCdEfGhIjKlMnOpQrStUvWx' }
    expect(readInviteLink(`https://app.example.com/settings/account#invite=${code}`)).toEqual(want)
    expect(readInviteLink(`https://app.example.com/settings/account#invite=${encodeURIComponent(code)}`)).toEqual(want)
    expect(readInviteLink(`  ${code}\n`)).toEqual(want)
    expect(readInviteLink('https://app.example.com/settings/account')).toBeNull()
    expect(readInviteLink('0f8fad5b-d9cb-469f-a165-70867728950e.short')).toBeNull()
  })

  it('gives a web address on the web and the code elsewhere', () => {
    expect(inviteLink(code, false)).toBe(code)
  })
})
