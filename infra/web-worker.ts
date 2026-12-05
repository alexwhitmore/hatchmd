/**
 * The Web Worker's only code. Files are served before it runs, and so is the app's page for any address a person
 * opens (single-page-application handling). Everything else that matches no file reaches here, like a missing
 * /assets file a stale tab asks for, and gets a plain 404 nobody caches, never the app's page in its place.
 */
export default {
  fetch(): Response {
    return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } })
  },
}
