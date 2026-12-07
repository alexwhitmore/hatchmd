---
order: 2
---
# Pictures and files

Pasted or dropped files go to `onFiles`. Upload them and return the Markdown link for each.

```ts
createEditor({
  mount,
  content,
  onFiles: async (files) =>
    Promise.all(
      files.map(async (file) => {
        const res = await fetch('/api/upload', { method: 'POST', body: file })
        const { url } = await res.json()
        return { src: url, alt: file.name }
      }),
    ),
})
```

- Without `onFiles`, pasted files are ignored. Pasted text and HTML still work.
- Return `null` for a file to skip it.
- If `onFiles` throws, nothing is inserted and the error goes to the console. A paste has nobody to tell, so show the failure to the person yourself.
- A video file (`.mp4`, `.webm`, `.mov`) goes on a line of its own and plays in place.

## Pictures kept somewhere private

`resolveAsset(src)` turns the `src` stored in the Markdown into a URL to show. Use it for files behind a sign-in, or kept in your own storage under a short name.

```ts
resolveAsset: async (src) => (src.startsWith('http') ? src : await signedUrl(src)),
```

It's called with `kind` `'path'` for `![](path)` and `'wikilink'` for `![[name]]`. Return `null` to show the picture as missing.

## No jump when pictures load

Pass `imageSizes`, a store of the size each picture had the last time it was shown, and pictures take their own space at once instead of growing when they arrive. Keep it in memory, or in `localStorage` across visits.
