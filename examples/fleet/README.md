# Fleet: a dashboard of machines and runners

Inspired by Aaron Francis's [Runner Dashboard](https://github.com/aarondfrancis/fleet), a Mac app for watching self-hosted GitHub runners across a tailnet. This is a smaller, read-mostly take on the same idea, built as a Hatch plugin. No code is shared.

A Hatch vault that shows the machines on your tailnet (load, memory, disk) and a repository's self-hosted GitHub runners, live in a note. It's made of one plugin, `.hatch/plugins/fleet`, and one note, `Fleet.md`. No server, no build step.

## Try it

1. Open this folder as a vault in the Hatch desktop app.
2. In Settings, Plugins, turn on Fleet. Hatch shows each command it runs (`tailscale status --json`, and `ssh` to read a machine's numbers) and where your GitHub token goes. Allow them.
3. Open `Fleet.md`. It shows sample data until you change it.

## Use your own

- **Machines:** set `sample: no` in the `fleet-hosts` block. Fleet reads `tailscale status --json`, then each online Linux machine or Mac over SSH (the Mac Hatch runs on reads its own numbers, without SSH) with your own keys (`BatchMode=yes`, so it never asks for a password, and only hosts already in your `known_hosts`). Set `stats: no` to skip SSH.
- **Runners:** under Fleet in Settings, Plugins, paste a fine-grained GitHub token for the repository with Actions and Administration read (and Actions write, to re-run). Then set `repo:` and `sample: no` in the `fleet-runners` block, and the chart's `source:`.
- **Snooze:** a machine that needs a look has a Snooze 1h button. Fleet remembers it on this device.

## How it's built

`main.js` is about 400 lines of plain JavaScript, plus the two components it draws (about 300 lines of template and CSS), and `manifest.json` lists exactly what it may run. Read [plugins](../../docs/plugins.md#data-sources) to write your own: anything a program on your computer prints, or an API with your key answers, can go in a note the same way.
