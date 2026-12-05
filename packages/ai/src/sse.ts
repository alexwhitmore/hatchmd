/** One server-sent event */
export interface SseEvent {
  event: string
  data: string
}

/**
 * Reads server-sent events from text that arrives in pieces. A piece may end
 * anywhere: in the middle of a line, between the two line breaks that end an
 * event, or inside a "\r\n". Feed it what arrives and it gives back the
 * events that are complete.
 */
export class SseParser {
  private buffer = ''
  private event = ''
  private data: string[] = []

  push(chunk: string): SseEvent[] {
    this.buffer += chunk
    const out: SseEvent[] = []
    for (;;) {
      const at = this.buffer.search(/\r\n|\n|\r/)
      if (at === -1) break
      // A lone "\r" at the very end may be the first half of "\r\n": wait for more
      if (this.buffer[at] === '\r' && at === this.buffer.length - 1) break
      const line = this.buffer.slice(0, at)
      this.buffer = this.buffer.slice(at + (this.buffer.startsWith('\r\n', at) ? 2 : 1))
      const done = this.line(line)
      if (done) out.push(done)
    }
    return out
  }

  /** The stream ended: an event with no blank line after it still counts */
  end(): SseEvent[] {
    const out: SseEvent[] = []
    if (this.buffer) {
      const done = this.line(this.buffer.replace(/\r$/, ''))
      if (done) out.push(done)
      this.buffer = ''
    }
    const last = this.line('')
    if (last) out.push(last)
    return out
  }

  private line(line: string): SseEvent | null {
    if (line === '') {
      if (!this.data.length && !this.event) return null
      const ev = { event: this.event || 'message', data: this.data.join('\n') }
      this.event = ''
      this.data = []
      return ev
    }
    if (line.startsWith(':')) return null
    const colon = line.indexOf(':')
    const field = colon === -1 ? line : line.slice(0, colon)
    let value = colon === -1 ? '' : line.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'event') this.event = value
    else if (field === 'data') this.data.push(value)
    return null
  }
}

/** The events of a streaming response body, as they complete */
export async function* sseEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<SseEvent> {
  const parser = new SseParser()
  // Streaming decode: a character split across two chunks is put back together
  const decoder = new TextDecoder()
  const reader = body.getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      yield* parser.push(decoder.decode(value, { stream: true }))
    }
    yield* parser.push(decoder.decode())
    yield* parser.end()
  } finally {
    reader.releaseLock()
  }
}
