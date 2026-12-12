import type { YamlMap, YamlValue } from '@hatch/yaml'

/** Text made safe for HTML, in an element or a quoted attribute */
export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

/** A YAML mapping (not a list, a scalar or nothing) */
export const isMap = (v: YamlValue | undefined): v is YamlMap => !!v && typeof v === 'object' && !Array.isArray(v)
