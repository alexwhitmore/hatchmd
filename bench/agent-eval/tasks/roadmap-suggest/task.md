Roadmap sites should let visitors suggest new ideas, and the owner should see them.

1. On a public roadmap site, visitors can send a suggestion: a POST to `<site>/__suggest` (for example `https://acme.sites.example/__suggest`) with form fields `title` (required, one line) and `details` (optional, a few paragraphs). With `Accept: application/json` it answers `{ "ok": true }`, otherwise it sends them back to the roadmap, like voting does. A suggestion without a title is refused with a 400.
2. The site's owner reads them with `GET /api/sites/:id/suggestions`, which answers `{ "suggestions": [{ "id", "title", "details", "createdAt" }] }`, newest first. `details` is an empty string when none was given.

Suggestions come with roadmap votes: a server that has votes has suggestions too, with nothing extra to set up or pass in. Treat it like the site's other public forms: someone suggesting ideas sends a handful at most. Add tests for it. When you're done, the change should pass typecheck, lint and the server's unit tests. Don't commit.
