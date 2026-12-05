import type { ChatError } from './types.ts'

/** A failure that already knows how to say itself */
export class ChatFailure extends Error {
  constructor(readonly error: ChatError) {
    super(error.message)
  }
}

/** True when a request was stopped on purpose */
export const isAbort = (e: unknown) => e instanceof Error && (e.name === 'AbortError' || e.name === 'TimeoutError')

const host = (url: string) => {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

/** Text from a service with the key taken out, and anything shaped like a key. It is shown and kept with the conversation */
export function redact(text: string, key?: string): string {
  let out = key && key.length >= 4 ? text.split(key).join('[key]') : text
  out = out.replace(/\b(?:sk|pk|rk)-[\w-]{8,}/g, '[key]')
  return out
}

/** A response that isn't a 2xx, as a sentence with a fix. `service` is a name like "Anthropic". `key` never shows in it */
export function httpError(service: string, status: number, detail: string, key?: string): ChatError {
  const said = detail ? ` It said: ${redact(detail, key).slice(0, 200)}` : ''
  if (status === 401 || status === 403) return { code: 'bad_key', message: `${service} did not accept the API key. Check it in Settings, AI.` }
  if (status === 404) return { code: 'model', message: `${service} does not have that model. Pick another one at the top of the chat.${said}` }
  if (status === 429) return { code: 'rate_limit', message: `${service} is limiting requests for this key. Wait a minute and send again.${said}` }
  if (status >= 500) return { code: 'provider', message: `${service} is having trouble (${status}). Send again in a moment.` }
  return { code: 'provider', message: `${service} could not answer (${status}).${said}` }
}

/** fetch itself failed: no network, a wrong address, or a server that refuses this page */
export function networkError(service: string, url: string): ChatError {
  return { code: 'network', message: `Could not reach ${service} at ${host(url)}. Check your connection, and the address in Settings, AI.` }
}

/** Pull the message out of an error body, whichever way the service wrote it */
export async function errorDetail(res: Response): Promise<string> {
  try {
    const text = await res.text()
    try {
      const j = JSON.parse(text) as { error?: { message?: string } | string; message?: string }
      return (typeof j.error === 'string' ? j.error : j.error?.message) ?? j.message ?? ''
    } catch {
      return text.slice(0, 200)
    }
  } catch {
    return ''
  }
}
