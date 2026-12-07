---
order: 2
---
# Syntax

CommonMark and GitHub Flavored Markdown, plus Obsidian's syntax. Anything else is kept as written.

## CommonMark and GitHub

| Markdown | Drawn as |
| --- | --- |
| `# Heading` to `###### Heading`, and `===` or `---` underlines | Headings |
| `**bold**`, `*italic*`, `` `code` ``, `~~strike~~` | Marks, with either `*` or `_` |
| `[text](url)`, `<https://…>` | Links |
| `![alt](src)` | Pictures and videos |
| `- item`, `* item`, `1. item`, `1) item` | Lists, any marker, nested by indent |
| `- [ ] task`, `- [x] done` | Task lists |
| `> quote` | Quotes |
| Fenced blocks, with backticks or `~~~` and a language | Code blocks |
| `\| a \| b \|` | Tables, with column alignment |
| `---`, `***`, `___` | Dividers |

## Obsidian

| Markdown | Drawn as |
| --- | --- |
| `[[Note]]`, `[[Note\|label]]`, `[[Note#Heading]]` | Links between notes. See [[Links between notes]] |
| `![[picture.png]]`, `![[Note]]` | Embedded pictures. An embedded note shows as a link, or as you draw it with `embedFile` |
| `> [!note] Title`, `> [!tip]-` | Callouts, folded with `-` |
| `==highlight==` | Highlights |
| `^block-id` | Block ids, kept on their block |
| `$math$`, `$$math$$` | Math, with RichRender |
| A fenced block with the language `mermaid` | Diagrams, with RichRender |
| `---` YAML at the top | Frontmatter, kept as written |

## Kept as written

HTML, reference links and their definitions, footnotes, `%% comments %%`, definition lists and any syntax not listed above are kept exactly. They show as their source text, HTML and link definitions in a muted code box, and are saved unchanged. See [[Markdown round trip]].
