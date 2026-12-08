import type { DesignTokens } from './designTokens.ts'

/** Does this JSON look like a design tokens file rather than a Hatch theme file? */
export function isDesignTokens(raw: unknown): raw is DesignTokens {
  if (!raw || typeof raw !== 'object' || 'tokens' in raw) return false
  const r = raw as Record<string, unknown>
  return Object.values(r).some((v) => v && typeof v === 'object' && ('$value' in v || Object.values(v).some((w) => w && typeof w === 'object' && '$value' in w)))
}
