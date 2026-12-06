# @hatch/blocks

Markdown components: fenced blocks like chart, progress, tabs and form, with checking, autocomplete and HTML.

## Rules

- `defs.ts` is the source of truth for every component's fields. The checker, autocomplete, HTML and the AI guide all read it.
- Runs on the server too (publishing): no DOM at import time.
- Custom components stay declarative. They never run code.
- Live data (`liveData.ts`) reads only from public `https://` hosts written in the component file, and picks values by type before they're drawn. The site's Cloudflare worker bundles `custom.ts` and `liveData.ts` (`packages/publish/src/liveWorker.ts`): after changing either, run `npx tsx scripts/build-site-live.ts`.
