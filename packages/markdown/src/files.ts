/**
 * What kind of file a path is, from its extension. One list for the vault,
 * the editor, exports and sites, so a picture is a picture everywhere.
 */

export type FileKind = 'note' | 'canvas' | 'base' | 'image' | 'video' | 'audio' | 'pdf' | 'other'

export const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif', 'bmp'] as const
export const VIDEO_EXTS = ['mp4', 'm4v', 'mov', 'webm', 'ogv'] as const
export const AUDIO_EXTS = ['mp3', 'm4a', 'wav', 'ogg', 'oga', 'flac'] as const

const KINDS = new Map<string, FileKind>([
  ['md', 'note'],
  ['canvas', 'canvas'],
  ['base', 'base'],
  ['pdf', 'pdf'],
  ...IMAGE_EXTS.map((e) => [e, 'image'] as const),
  ...VIDEO_EXTS.map((e) => [e, 'video'] as const),
  ...AUDIO_EXTS.map((e) => [e, 'audio'] as const),
])

const MIME: Record<string, string> = {
  md: 'text/markdown',
  canvas: 'application/json',
  base: 'text/yaml',
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  bmp: 'image/bmp',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  ogv: 'video/ogg',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  flac: 'audio/flac',
}

/** The extension, lowercased, without the dot. A URL's query and hash are left out */
export function extOf(path: string): string {
  const name = path.split(/[?#]/, 1)[0]!.split('/').pop() ?? ''
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

export const fileKind = (path: string): FileKind => KINDS.get(extOf(path)) ?? 'other'
export const isImage = (path: string) => fileKind(path) === 'image'
export const isVideo = (path: string) => fileKind(path) === 'video'
export const isAudio = (path: string) => fileKind(path) === 'audio'
/** Pictures a browser draws as pixels: what can be resized and converted (not SVG) */
export const isRaster = (path: string) => isImage(path) && extOf(path) !== 'svg'

/** The media type for a path, or null for an extension Hatch doesn't know */
export const mimeType = (path: string): string | null => MIME[extOf(path)] ?? null
