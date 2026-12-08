import type { ModelInfo } from './types.ts'

// What the providers know before asking a service, kept apart from them so an app can show it without loading a provider

/** Shown when the list can't be fetched (no key yet, offline) */
export const ANTHROPIC_MODELS: ModelInfo[] = [
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
]

/** OpenAI's own API, the default for openAiProvider */
export const OPENAI_BASE = 'https://api.openai.com/v1'
