// Dark before the first paint when the docs page is dark (the demo frame gets ?theme=dark).
// Later switches arrive as messages, handled by the site's own frame script
;(function () {
  const dark = new URLSearchParams(location.search).get('theme') === 'dark'
  const r = document.documentElement
  r.classList.toggle('dark', dark)
  r.setAttribute('data-theme', dark ? 'dark' : 'light')
  r.style.colorScheme = dark ? 'dark' : 'light'
})()
