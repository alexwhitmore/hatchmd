---
order: 3
---
# Form field

`<hatch-editor>` inside a `<form>`. Press Post to see what the form would send, and Reset to put back the starting text.

```demo
src: "[[Editor docs/demos/form.html]]"
height: 300
title: The editor as a form field
```

```html collapse form.html
<script type="module">
  import '@hatchmd/editor/element'
</script>

<form method="post" action="/notes">
  <hatch-editor name="body" placeholder="Write something">
    <script type="text/markdown">
      Edit me, then press **Post**.

      The form sends this Markdown under `body`, like a textarea.
    </script>
  </hatch-editor>
  <button>Post</button>
  <button type="reset">Reset</button>
</form>
```

No JavaScript of your own is needed: the form posts `body` as Markdown, the same way it would post a `<textarea>`.
