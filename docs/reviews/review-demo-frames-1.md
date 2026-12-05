# Review: demo frames

What changed: a ```demo block frames an HTML page from the vault on a published site. Publish copies the page and the files beside it into `frames/<folder>/`. The Hatch server lets a site's pages frame `frames/` on that site only.

## What a demo page can do

- It runs in `<iframe sandbox="allow-scripts allow-forms">`. There is no `allow-same-origin`, so its origin is opaque. It can't read the parent page, the site's cookies or storage, or the reader's pick of light and dark. It can't navigate the top page or open popups.
- The server sends it the site's own CSP (`script-src 'self'`, `connect-src 'self'`), with `frame-ancestors 'self'` in place of `'none'` and `X-Frame-Options: SAMEORIGIN`. Other sites still can't frame it.
- Site pages add `'self'` to `frame-src`. Every other page keeps `frame-ancestors 'none'` and `DENY`.

## What gets published

- Only the folder of a page that a published note's ```demo names. Inside it, only HTML, scripts, styles, JSON, pictures and fonts are copied. Hidden paths, `node_modules` and `.assets` folders are not.
- A folder that holds any note (at any depth), or the vault's top, is never framed: the build warns and shows nothing. This keeps a stray `[[demo.html]]` from publishing a folder of private notes' files.
- A demo file never replaces a page published at the same address.
- These files are the owner's own, like the rest of their site. A demo is no more trusted than any page they publish, and it is walled off from them.

## Hosting

- `frames/` responses carry their own `sandbox allow-scripts allow-forms` CSP, so a demo opened directly runs as walled off as when framed.
- A framed demo has an opaque origin, so its module scripts, fonts and fetches are cross-origin requests. Public sites answer them with `access-control-allow-origin: *` under `frames/`. Private sites don't, so demos built as module scripts don't run there.
- The fingerprint pass leaves `frames/` HTML alone, so a demo's own `site.css` keeps its name.

## Limits

- On shared-origin hosting (no `sitesHost`), every page is already sandboxed with an opaque origin, so `frame-ancestors 'self'` doesn't match and demos don't show. They work on each site's own host and on static hosts.
- The app shows where a demo goes but doesn't run it.

## Checked

- `docs.test.ts`: the iframe markup, the sandbox flags and the copied files.
- `docs.test.ts`: a folder with notes, or the vault's top, isn't framed; `node_modules` is left out.
- `sites.test.ts`: `frames/` is framable only by the site (CSP and X-Frame-Options) and carries its own sandbox, and other pages stay `DENY`.
