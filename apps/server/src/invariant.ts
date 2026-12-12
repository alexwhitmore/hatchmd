/**
 * Runtime invariants: promises the server's own code keeps, checked as it runs, in production too.
 *
 *   invariant(rev === before + 1, 'sync.rev-steps-by-one', { vaultId, before, rev })
 *
 * A broken one is a bug in Hatch, never the client's fault, so it throws an InvariantError: the request
 * answers 500 with its request id and a crash report goes out (failure.ts). Thrown inside a database
 * transaction, the change rolls back, so a write that would break the vault never lands.
 *
 * Name each invariant `area.what-holds`, so a crash report says which promise broke. Check only what is
 * cheap where it is checked (a row already read, a counter): `syncIntegrity` in sync.ts walks a whole
 * vault for the expensive ones, and the sync simulation runs it after every run.
 */
export class InvariantError extends Error {
  override readonly name = 'InvariantError'
  constructor(
    readonly invariant: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(`Invariant broken: ${invariant} ${JSON.stringify(details)}`)
  }
}

export function invariant(ok: unknown, name: string, details?: Record<string, unknown>): asserts ok {
  if (!ok) throw new InvariantError(name, details)
}
