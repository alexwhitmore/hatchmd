# Agent memory templates

An AI SDK agent whose memory is a Hatch vault: it searches the vault before it answers and files what's worth keeping as notes your team can read and edit in Hatch. The guide is [docs/ai-sdk.md](../../docs/ai-sdk.md).

| Folder | Host | Vault | Model |
|---|---|---|---|
| `vercel` | Vercel Function, `POST /api/chat` | Private Vercel Blob | Vercel AI Gateway (`MODEL`, default `anthropic/claude-sonnet-5.5`) |
| `cloudflare` | Worker, `POST /chat` | R2, conversations in D1 | Anthropic (`ANTHROPIC_API_KEY`, `MODEL`) |

## Vercel

1. Create a Blob store in the project (Storage, Blob), which sets `BLOB_READ_WRITE_TOKEN`.
2. Set `AGENT_TOKEN` to a long random string. Optional: `VAULT_PREFIX` (default `vault`), `VAULT_NAME`, `MODEL`.
3. Deploy, then: `curl -N https://your-app.vercel.app/api/chat -H "Authorization: Bearer $AGENT_TOKEN" -d '{"message":"What do we know about Acme?"}'`

## Cloudflare

1. `npx wrangler r2 bucket create hatch-vault` and `npx wrangler d1 create hatch-agent`, and put the database id in `wrangler.jsonc`.
2. `npx wrangler secret put ANTHROPIC_API_KEY` and `npx wrangler secret put AGENT_TOKEN`.
3. `npm run deploy` (applies the D1 migration, then deploys), then: `curl -N https://hatch-agent-memory.<you>.workers.dev/chat -H "Authorization: Bearer $AGENT_TOKEN" -d '{"message":"Log the Acme call","conversation":"acme"}'`

## Seeing the notes

The vault is ordinary Markdown in the bucket. To open it in Hatch, sync the bucket to a folder (`rclone sync`, or `wrangler r2 object get`) and open that folder.
