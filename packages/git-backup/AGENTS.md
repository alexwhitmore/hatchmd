# @hatch/git-backup

Back up a vault to a GitHub repo as ordinary git commits, and read old versions back.

## Rules

- Backups are ordinary git commits a person can read on GitHub.
- `fake-github.js` stands in for GitHub in tests. Don't call the real API from tests.
