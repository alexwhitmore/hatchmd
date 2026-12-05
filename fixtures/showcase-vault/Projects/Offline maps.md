---
status: in progress
priority: high
owner: Jonah Park
due: 2026-12-10
tags: [mobile, maps]
---
# Offline maps

Download a region once and navigate with no signal. The most requested feature, by far: it came up in 11 of 14 interviews.

## Plan

1. Vector tiles per region, about 40 MB for a national park
2. Download in the background, resume after a dropped connection
3. Show what's saved on the map, with the date it was saved

```chart
type: bar
title: Download size by region (MB)
labels: [Yosemite, Zion, Acadia, Glacier, Olympic]
series:
  - title: Size
    data: [42, 28, 19, 51, 37]
```

## Risks

- Storage on older phones. We'll warn above 500 MB.
- Map styles have to match online and offline exactly.
