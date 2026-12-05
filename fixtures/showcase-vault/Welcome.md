---
tags: [home]
---
# Welcome back

> [!tip] This week
> Trailhead 2.0 goes to beta on **Dec 12**. Offline maps is the last big piece, and the launch checklist is in [[Projects/Trailhead 2.0/Launch plan|the launch plan]].

```progress
title: Trailhead 2.0 beta
value: 72
```

## Active projects

```base
filters:
  and:
    - file.inFolder("Projects")
    - file.hasProperty("status")
    - status != "done"
views:
  - type: table
    name: Active
    order:
      - file.name
      - status
      - owner
      - due
    sort:
      - property: due
        direction: ASC
```

## Quick links

- [[Projects/Trailhead 2.0|Trailhead 2.0]], with its research, design review and launch plan inside
- [[Meetings/2026-12-01 Weekly sync|Monday's weekly sync]]
- [[Roadmap.canvas|The roadmap board]]
- [[Projects.base|Every project]] as a table, a board and a calendar
- The team's chat and the beta task board: **Open team chat** and **Open tasks board** in the command palette. Both are example plugins, built on Hatch's plugin API, and they keep everything as notes in `Chat/` and `Tasks/`
- [[Trail store/Products.base|Store products]], imported from an Excel workbook as one note per row
- [[Data/Orders.csv|This year's orders]] and the [[Data/Trail sensor log.csv|trail sensor log]] (250,000 rows), spreadsheets kept as CSV files

## Journal

- [[Journal/2026-12-03|Today]]
- [[Journal/2026-12-02|Yesterday]]
- [[Journal/2026-12-01|Monday]]
