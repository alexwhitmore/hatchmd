// <hatch-editor> as a form field: submitting shows what the form would post.
import '@hatchmd/editor/element'

const form = document.querySelector('form')!
const out = document.querySelector<HTMLElement>('#posted')!
form.addEventListener('submit', (e) => {
  e.preventDefault()
  const body = new FormData(form).get('body')
  out.textContent = typeof body === 'string' ? body : ''
  out.hidden = false
})
form.addEventListener('reset', () => {
  out.hidden = true
})
