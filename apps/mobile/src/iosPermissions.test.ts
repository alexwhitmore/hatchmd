import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { IOS_PERMISSIONS, addPermissions, missingPermissions } from '../scripts/ios-permissions.mjs'

const PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
\t<key>CFBundleName</key>
\t<string>Hatch</string>
\t<key>NSCameraUsageDescription</key>
\t<string>Kept</string>
</dict>
</plist>
`

describe('iOS usage strings', () => {
  it('adds the missing ones and keeps the rest', () => {
    const out = addPermissions(PLIST)
    expect(missingPermissions(out)).toEqual([])
    expect(out).toContain('<string>Kept</string>')
    expect(out.match(/NSCameraUsageDescription/g)).toHaveLength(1)
    expect(out.trimEnd().endsWith('</dict>\n</plist>')).toBe(true)
    expect(addPermissions(out)).toBe(out)
  })

  // iOS closes the app, with no message, when the web view asks for one of these
  // without its string. Each pattern in the app's code needs every key listed
  const TRIGGERS: { find: RegExp; keys: string[] }[] = [
    {
      find: /accept\s*[=:]\s*['"`][^'"`]*image\//,
      keys: ['NSCameraUsageDescription', 'NSPhotoLibraryUsageDescription'],
    },
    {
      find: /accept\s*[=:]\s*['"`][^'"`]*video\//,
      keys: ['NSCameraUsageDescription', 'NSMicrophoneUsageDescription', 'NSPhotoLibraryUsageDescription'],
    },
    {
      find: /chooseFiles\(\s*['"`][^'"`]*(image|video)\//,
      keys: ['NSCameraUsageDescription', 'NSMicrophoneUsageDescription', 'NSPhotoLibraryUsageDescription'],
    },
    {
      find: /<img\b|createElement\(\s*['"]img['"]/,
      keys: ['NSPhotoLibraryAddUsageDescription'],
    },
    {
      find: /getUserMedia/,
      keys: ['NSCameraUsageDescription', 'NSMicrophoneUsageDescription'],
    },
    { find: /\bgeolocation\b/, keys: ['NSLocationWhenInUseUsageDescription'] },
    {
      find: /SpeechRecognition/,
      keys: ['NSSpeechRecognitionUsageDescription', 'NSMicrophoneUsageDescription'],
    },
  ]

  const root = join(__dirname, '../../..')
  const files: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name === 'dist' || name.startsWith('.')) continue
      const p = join(dir, name)
      if (statSync(p).isDirectory()) walk(p)
      else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) files.push(p)
    }
  }
  for (const dir of ['packages', 'apps/mobile/src']) walk(join(root, dir))

  it('has a string for every permission the app can trigger', () => {
    const lacking: string[] = []
    for (const t of TRIGGERS) {
      const hit = files.find((f) => t.find.test(readFileSync(f, 'utf8')))
      if (!hit) continue
      for (const k of t.keys) if (!(k in IOS_PERMISSIONS)) lacking.push(`${k} (needed by ${hit.slice(root.length + 1)})`)
    }
    expect(lacking).toEqual([])
  })
})
