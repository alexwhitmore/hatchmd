# Fleet

Your machines and CI runners, read again every 30 seconds while this note is open. It starts on sample data: set `sample: no` once Fleet is set up (see README).

```fleet-hosts
sample: yes
```

## Runners

```fleet-runners
repo: acme/app
sample: yes
```

## Runs in the last 12 hours

```chart
type: bar
title: Workflow runs per hour
source: fleet/runs?repo=acme/app&sample=yes
every: 1m
x: hours.*.at
series:
  - title: Started
    y: hours.*.started
  - title: Failed
    y: hours.*.failed
```
