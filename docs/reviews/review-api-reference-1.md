# Review: API reference from OpenAPI, and its Try it panel (1)

Reviewer: Fable 5.2, one round, on the branch with both commits (pages from a spec in the vault, and the Try it panel). It checked the panel and the site policy for script injection, key leaks and wider `connect-src`, the build for vault safety and crashes on bad specs, the vault overlay against what `site.ts` calls, the code samples' escaping, and the docs import. Findings it reproduced are marked verified.

It found no way to inject HTML or script through a spec, to widen the policy beyond plain origins, to keep or leak the reader's key, or to make the build write to the vault.

## Findings

| # | Severity | Finding | Result |
| --- | --- | --- | --- |
| 1 | Medium | A spec with a number or object where text or a list belongs (`summary: 404`, `tags: [5]`, `parameters: {}`) made the build fail (verified) | Fixed: text and lists are read defensively, each operation is written on its own, and a spec that still can't be read is a warning |
| 2 | Medium | A server address that doesn't parse (`https://api.acme.dev:{port}`) made the build fail (verified) | Fixed: such servers are left out of the panel and the policy |
| 3 | Medium | A schema whose `oneOf` refers to itself overflowed the stack (verified) | Fixed |
| 4 | Medium | A wide schema that refers to itself took seconds and ran out of memory (verified) | Fixed: an example stops at the first repeat of a schema on its path. Test: 12 self-referring fields in under a second |
| 5 | Medium | `folder: "../../out"` made the build throw (nothing was written) | Fixed: a warning |
| 6 | Medium | Imported Mintlify pages kept `openapi:`, so a site with `openapi` set showed the operation twice (verified) | Fixed: the import drops the key once it writes the operation out |
| 7 | Medium | The Ruby sample wrote `null` for nil, and double quotes left `#{}` live in pasted examples (verified) | Fixed: Ruby literals in single quotes |
| 8 | Low | Links to reference pages resolved only by their whole vault path | Fixed: a path from the linking note's folder, or a name only one page has, works too |
| 9 | Low | Backlinks don't include reference pages | Follow-up: nothing on a docs site shows backlinks today |
| 10 | Low | A path like `@evil.example/x` could make the panel call another host where the policy isn't served | Fixed: paths must start with `/`, and the panel checks the request's origin before sending |
| 11 | Low | The shared `openapi.json` kept the spec's own servers when the site replaced them, and path items marked internal | Fixed: the site's servers go in, internal path items come out. Schemas only internal operations use still go out (follow-up) |
| 12 | Low | The server read `api-connect.json` on every page view without a size limit | Fixed: over 4 KB is ignored. Caching it is a follow-up |
| 13 | Low | A panel showed for a server whose origin the policy can't name, so it always failed | Fixed with 2 |
| 14 | Low | Pretty printed JSON answers skipped the size cap, redirects were followed with the key, U+2028 in a summary broke its title (verified) | Fixed: cap after printing, `redirect: 'error'`, line separators escaped in front matter |

## Resolution

Everything above is fixed in the Try it commit and the reference commit, with tests for 1, 2, 4, 5, 6, 7 and 10 in `packages/openapi/src/openapi.test.ts`, `packages/publish/src/apiReference.test.ts` and `packages/import/src/import.test.ts`. Still open: backlinks for reference pages, leaving schemas only internal operations use out of the shared spec, and caching `api-connect.json` on the server.
