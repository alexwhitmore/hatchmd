import type { SelectOption } from '../components/Select.tsx'
import { PROVIDER_NAMES, type ProviderId } from './config.ts'

/**
 * The provider and model pickers' choices, shared by the chat bar and
 * Settings > AI so the two always list the same things.
 */

/** The two key providers, then each agent found on this computer. A chosen agent that's gone stays listed, so the picker still shows it */
export function providerOptions(current: ProviderId, agents: readonly { id: string; name: string }[]): SelectOption<ProviderId>[] {
  const options: SelectOption<ProviderId>[] = [
    { value: 'anthropic', label: PROVIDER_NAMES.anthropic },
    { value: 'openai', label: PROVIDER_NAMES.openai },
    ...agents.map((a) => ({ value: `agent:${a.id}` as const, label: a.name })),
  ]
  if (current.startsWith('agent:') && !options.some((o) => o.value === current)) options.push({ value: current, label: current.slice(6) })
  return options
}

/** The provider's models. A chosen model it no longer lists stays first, so the picker still shows it */
export function modelOptions(current: string, models: readonly { id: string; label: string }[]): SelectOption<string>[] {
  const options = models.map((m) => ({ value: m.id, label: m.label }))
  return current && !models.some((m) => m.id === current) ? [{ value: current, label: current }, ...options] : options
}
