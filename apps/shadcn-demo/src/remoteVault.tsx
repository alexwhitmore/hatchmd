import { HatchProvider } from '@hatch/react'
import { Team } from '@hatch/team-model'
import { type FileEntry, type FileSystem, Vault } from '@hatch/vault'
import { type ReactNode, useEffect, useState } from 'react'

/**
 * A vault read over HTTP from a folder on the computer (the agent demo's server,
 * src/agent/server.ts): `GET <base>/list` and `GET <base>/read?path=`. Read only,
 * so this page only ever shows what's on disk.
 */
function httpFileSystem(base: string): FileSystem {
  const refuse = async () => {
    throw new Error('This vault is read only here')
  }
  const read = async (path: string) => {
    const res = await fetch(`${base}/read?path=${encodeURIComponent(path)}`, { cache: 'no-store' })
    if (!res.ok) throw new Error(`No such file: "${path}"`)
    return new Uint8Array(await res.arrayBuffer())
  }
  return {
    list: async () => (await (await fetch(`${base}/list`, { cache: 'no-store' })).json()) as FileEntry[],
    readBinary: read,
    readText: async (path) => new TextDecoder().decode(await read(path)),
    exists: async (path) => (await fetch(`${base}/read?path=${encodeURIComponent(path)}`, { method: 'HEAD', cache: 'no-store' })).ok,
    writeText: refuse,
    writeBinary: refuse,
    mkdir: refuse,
    remove: refuse,
    removeDir: refuse,
    rename: refuse,
  }
}

/** Opens the folder's vault and reads it again every `every` ms, so changes an agent makes on disk show here at once */
export function RemoteVault({ base, me, every = 500, children }: { base: string; me: string; every?: number; children: ReactNode }) {
  const [open, setOpen] = useState<{ vault: Vault; team: Team } | null>(null)
  useEffect(() => {
    let current = true
    let timer: ReturnType<typeof setTimeout> | undefined
    void Vault.open(httpFileSystem(base), 'Agent demo').then((vault) => {
      if (!current) return
      setOpen({ vault, team: new Team(vault) })
      const tick = () => {
        timer = setTimeout(() => void vault.syncFromDisk().finally(() => current && tick()), every)
      }
      tick()
    })
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [base, every])
  if (!open) return null
  return (
    <HatchProvider vault={open.vault} team={open.team} me={me} live={false} scope={`remote:${base}`}>
      {children}
    </HatchProvider>
  )
}
