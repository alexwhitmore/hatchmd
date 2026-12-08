# Performance traces

Send OpenTelemetry traces of requests, sync and background jobs from your Hatch server to any OTLP/HTTP collector. Tracing is off until you configure a collector, and a signed-in person's requests are traced only if they turn on **Send performance traces**. Live editing over WebSocket and signed-out requests are not traced.

## Turn on performance traces

Set these environment variables on your Hatch server and restart it:

| Variable | What it sets |
|---|---|
| `HATCH_OTEL_ENDPOINT` | The collector's OTLP over HTTP address, such as `https://otlp.example.com` (a full `.../v1/traces` address works too). Spans go to `<endpoint>/v1/traces` as JSON. Do not put a user, password or query string in the address: put credentials in `HATCH_OTEL_HEADERS`. |
| `HATCH_OTEL_HEADERS` | Optional `key=value,key=value` headers, in the same format as `OTEL_EXPORTER_OTLP_HEADERS`, for the collector's API key. |

Once `HATCH_OTEL_ENDPOINT` is set, every server response includes `X-Hatch-Tracing: 1` and **Send performance traces** appears in **Settings**, **Privacy**. From then on:

- **Background jobs and scheduled tasks** are traced automatically as the server's own work.
- **A signed-in person's requests** are traced only when they turn on **Send performance traces** in **Settings**, **Privacy**. Their app then sends `X-Hatch-Trace: 1` with each request. Without `X-Hatch-Trace: 1`, nothing about their requests is recorded, not even child spans like sync. At most 50 request traces a second are kept.

The server advertises tracing in every response with `X-Hatch-Tracing: 1`. The **Send performance traces** switch in **Settings**, **Privacy** appears only when `X-Hatch-Tracing: 1` is present, so the app never sends `X-Hatch-Trace: 1` to a server that does not support tracing. **Send performance traces** is off by default, stays on the current device and turns off at sign-out.

Limits: background jobs triggered by your actions (like sending an email or streaming activity logs) are traced whenever a collector is set. Live editing runs over a WebSocket, which can't carry the header, so it isn't traced. A request's span ends when its handler returns, not when a long download finishes.

## What a trace span holds

Each OpenTelemetry span records only operational metadata:

- **Span name**: a route pattern (`PUT /api/sync/vaults/:vault/file`, never the real path), or a job or task name (`sync.write`, `activity.stream`).
- **Timing and error kind**: start time, end time and whether the operation failed. A failure records only the kind of error (`TypeError`), never its message.
- **Status and counts**: the status code and counts such as bytes written or changes returned.

Spans never include a body, a note, a file or vault name, an email, an address, an account id, a request id or a header. Without a request id or account id, a span can't be matched to the access log or a person.

## How it behaves

- Spans are sent in batches every 5 seconds, or sooner at 512.
- At most 2,048 wait at a time. If the collector is slow or down, new spans are dropped and the server logs how many (never the collector's address or the error's text). Tracing never holds up a request.
- At shutdown the last spans get two seconds, then the server exits.
- No OpenTelemetry SDK: the exporter is about 200 lines in `apps/server/src/tracing.ts`, so the server's dependencies stay as they are.

## Adding a span

Inside a route or job, use the tracer from the module context:

```ts
const result = await ctx.tracer.span('sites.publish', { 'hatch.files': files.length }, async (span) => {
  const r = await publish(files)
  span.set({ 'hatch.bytes': r.bytes })
  return r
})
```

Outside a traced request or job it just runs the function. Only put route patterns, counts and booleans in attributes.

Work a request starts that isn't that request's own (draining the queue) runs in `ctx.tracer.detach(fn)`, so it never joins that person's trace.
