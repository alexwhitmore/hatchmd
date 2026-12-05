# 0001: SQLite with Litestream, not Postgres

Accounts and every server table live in one SQLite file (`/data/hatch.db`). Litestream, built into the server image, streams every change to an object store bucket, and a new machine restores from it by itself before the server starts. See [deploy.md](../deploy.md).

## Considered

- **Postgres**: the usual choice for a hosted product, and easier to run several servers on. It adds a second service to run, secure, upgrade and back up, for a server that fits on one small machine today.
- **SQLite with Litestream**: one process and one file, restores tested by `scripts/backup-check.sh`, and the self-hosted server stays a single container.

## Consequences

- One server process writes the database. Scaling means a bigger machine first.
- Tables are strict (a lint rule checks), and the server runs `PRAGMA optimize` every six hours.
- Worth revisiting when one machine can't keep up with writes, or hosted team vaults need servers in more than one region.
