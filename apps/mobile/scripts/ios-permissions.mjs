/**
 * iOS closes an app that opens the camera, the photo library or the microphone
 * without a usage string in Info.plist. The ios folder is generated and not in
 * git, so this runs after every `cap sync` (the capacitor:sync:after hook) and
 * adds any missing string. `--check` only reports and fails when one is missing.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Every permission the app can ask for. A file input with image/* or video/* offers Take Photo (camera, microphone for video) and the photo library */
export const IOS_PERMISSIONS = {
  NSCameraUsageDescription: 'Hatch uses the camera when you take a photo or video to add to a note.',
  NSMicrophoneUsageDescription: 'Hatch uses the microphone when you record a video to add to a note.',
  NSPhotoLibraryUsageDescription: 'Hatch opens your photo library when you add a picture or video to a note.',
  NSPhotoLibraryAddUsageDescription: 'Hatch saves a picture to your photo library when you choose Save to Photos.',
}

/** @param {string} s */
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/**
 * Keys from IOS_PERMISSIONS that the plist lacks
 * @param {string} xml
 * @returns {string[]}
 */
export function missingPermissions(xml) {
  return Object.keys(IOS_PERMISSIONS).filter((k) => !xml.includes(`<key>${k}</key>`))
}

/**
 * The plist with every missing usage string added to its top-level dict. Present ones are kept as they are
 * @param {string} xml
 * @returns {string}
 */
export function addPermissions(xml) {
  const missing = missingPermissions(xml)
  if (!missing.length) return xml
  const at = xml.lastIndexOf('</dict>')
  if (at < 0) throw new Error('Info.plist has no top-level dict')
  const lines = missing.map((k) => `\t<key>${k}</key>\n\t<string>${esc(IOS_PERMISSIONS[/** @type {keyof typeof IOS_PERMISSIONS} */ (k)])}</string>\n`).join('')
  return xml.slice(0, at) + lines + xml.slice(at)
}

function main() {
  const platform = process.env.CAPACITOR_PLATFORM_NAME
  if (platform && platform !== 'ios') return
  const root = join(dirname(fileURLToPath(import.meta.url)), '..')
  const plist = join(root, 'ios/App/App/Info.plist')
  if (!existsSync(plist)) {
    if (platform === 'ios' || process.argv.includes('--check')) throw new Error(`No Info.plist at ${plist}`)
    return
  }
  const xml = readFileSync(plist, 'utf8')
  const missing = missingPermissions(xml)
  if (process.argv.includes('--check')) {
    if (missing.length) {
      console.error(`Info.plist lacks ${missing.join(', ')}. Run: node apps/mobile/scripts/ios-permissions.mjs`)
      process.exit(1)
    }
    console.log('Info.plist has every usage string')
    return
  }
  if (missing.length) {
    writeFileSync(plist, addPermissions(xml))
    console.log(`Added ${missing.join(', ')} to Info.plist`)
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main()
