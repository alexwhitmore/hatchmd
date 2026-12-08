import { F, inFolder } from './shared.ts'

const book = (o: { author: string; status: string; genre: string; pages: number; page?: number; rating?: number; started?: number; finished?: number }, body = '') => `---
author: ${o.author}
status: ${o.status}
genre: ${o.genre}
pages: ${o.pages}
${o.page === undefined ? '' : `page: ${o.page}\n`}${o.rating === undefined ? 'rating:' : `rating: ${o.rating}`}
started: ${o.started === undefined ? '' : `{{day:${o.started}}}`}
finished: ${o.finished === undefined ? '' : `{{day:${o.finished}}}`}
---
${body}`

// Reading list: a shelf from to read to finished, with notes, ratings and the pages read each month
export const READING: Record<string, string> = {
  'Start here.md': `# Reading list

Every book is a note: what made you pick it up, your notes as you go, and the lines you want to keep.

${F}steps
step: Add a book
Press New in the To read column of [[Bookshelf.base|the shelf]] and fill in the author and number of pages.

step: Read
Move it to Reading and set the day you started. Now and then, update the page you're on, and jot down notes and favourite lines as you go.

step: Finish it
Move it to Finished, rate it out of 5 and set the day you finished.
${F}

## On the shelf

![[Bookshelf.base#Shelf]]

## Pages read

![[Bookshelf.base#Pages per month]]
`,
  'Books/Piranesi.md': book(
    { author: 'Susanna Clarke', status: 'Finished', genre: 'Fiction', pages: 272, rating: 5, started: -98, finished: -86 },
    `# Piranesi

## Why I picked it

A friend said to go in knowing nothing. Good advice.

## Notes

- A house of endless halls, with tides coming up the stairs
- The less you know before you start, the better it is

## Favourite lines

Copy the lines you want to keep here, with the page number.
`,
  ),
  'Books/Project Hail Mary.md': book(
    { author: 'Andy Weir', status: 'Finished', genre: 'Science fiction', pages: 496, rating: 4, started: -68, finished: -50 },
    '# Project Hail Mary\n\n## Notes\n\n- Read the second half in one sitting\n',
  ),
  'Books/Atomic Habits.md': book(
    { author: 'James Clear', status: 'Finished', genre: 'Self help', pages: 320, rating: 3, started: -49, finished: -36 },
    '# Atomic Habits\n\n## Notes\n\n- Make the good habit easy and the bad one hard\n- Most of it fits on one page, but the stories help it stick\n',
  ),
  'Books/The Overstory.md': book({ author: 'Richard Powers', status: 'Finished', genre: 'Fiction', pages: 512, rating: 4, started: -35, finished: -10 }),
  'Books/Educated.md': book(
    { author: 'Tara Westover', status: 'Reading', genre: 'Memoir', pages: 352, page: 140, started: -9 },
    '# Educated\n\n## Notes\n\n- Hard to put down, harder to read at bedtime\n',
  ),
  'Books/The Left Hand of Darkness.md': book(
    { author: 'Ursula K. Le Guin', status: 'To read', genre: 'Science fiction', pages: 304 },
    '# The Left Hand of Darkness\n\n## Why I picked it\n\nCame up in three different conversations this year.\n',
  ),
  'Books/Thinking, Fast and Slow.md': book({ author: 'Daniel Kahneman', status: 'To read', genre: 'Psychology', pages: 512 }),
  'Books/A Gentleman in Moscow.md': book(
    { author: 'Amor Towles', status: 'To read', genre: 'Fiction', pages: 480 },
    '# A Gentleman in Moscow\n\n## Why I picked it\n\nMum lent it to me. She wants it back by summer.\n',
  ),
  'Bookshelf.base': `${inFolder('Books')}formulas:
  month: if(finished, date(finished).format("YYYY-MM"), "")
  days: if(started && finished, (date(finished) - date(started)).days, "")
  progress: if(status == "Reading" && page && pages, (page / pages * 100).round() + "%", "")
properties:
  note.author:
    displayName: Author
  note.status:
    displayName: Status
  note.genre:
    displayName: Genre
  note.pages:
    displayName: Pages
  note.page:
    displayName: On page
  note.rating:
    displayName: Rating
  note.finished:
    displayName: Finished
  formula.month:
    displayName: Month finished
  formula.days:
    displayName: Days to read
  formula.progress:
    displayName: Read so far
views:
  - type: board
    name: Shelf
    template: "{{template:Book.md}}"
    groupBy:
      property: status
      direction: ASC
      order: [To read, Reading, Finished]
    sort:
      - property: finished
        direction: DESC
    order:
      - file.name
      - author
      - formula.progress
      - rating
  - type: table
    name: All books
    template: "{{template:Book.md}}"
    order:
      - file.name
      - status
      - author
      - genre
      - pages
      - rating
    sort:
      - property: file.name
        direction: ASC
  - type: table
    name: Finished
    template: "{{template:Book.md}}"
    filters:
      and:
        - status == "Finished"
    order:
      - file.name
      - rating
      - author
      - finished
      - pages
      - formula.days
    sort:
      - property: finished
        direction: DESC
    summaries:
      file.name: Count
      rating: Average
      pages: Sum
  - type: chart
    name: Pages per month
    filters:
      and:
        - status == "Finished"
    chart: bar
    x: formula.month
    y: pages
    aggregate: sum
    title: Pages read each month
  - type: chart
    name: By genre
    chart: hbar
    x: genre
    aggregate: count
    title: Books by genre
`,
  '@templates/Book.md': `---
author: ""
status: To read
genre: ""
pages:
page:
rating:
started:
finished:
---
# {{title}}

## Why I picked it

## Notes

## Favourite lines
`,
}
