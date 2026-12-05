import { MemoryVersionStore, type Version, type VersionStore } from './history.ts'

/**
 * Note versions in IndexedDB, one database per device. The text sits in its
 * own object store, so listing a note's versions never loads their text.
 */

const DB = 'hatch-history'

function wait<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error ?? new Error('IndexedDB request failed'))
  })
}
function done(t: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    t.oncomplete = () => resolve()
    t.onerror = () => reject(t.error ?? new Error('IndexedDB request failed'))
    t.onabort = () => reject(t.error ?? new Error('IndexedDB request failed'))
  })
}

export class IdbVersionStore implements VersionStore {
  private db: Promise<IDBDatabase> | null = null

  private open(): Promise<IDBDatabase> {
    this.db ??= new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('No IndexedDB'))
        return
      }
      const r = indexedDB.open(DB, 1)
      r.onupgradeneeded = () => {
        const meta = r.result.createObjectStore('meta', { keyPath: 'id', autoIncrement: true })
        meta.createIndex('note', ['scope', 'path'])
        r.result.createObjectStore('text')
      }
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error ?? new Error('IndexedDB request failed'))
    })
    // A failed open is tried again next time
    this.db.catch(() => (this.db = null))
    return this.db
  }

  /** Resolves when the database can be used, rejects when it can't */
  async ready(): Promise<void> {
    await this.open()
  }

  async list(scope: string, path: string): Promise<Version[]> {
    const db = await this.open()
    const rows = await wait(
      db
        .transaction('meta')
        .objectStore('meta')
        .index('note')
        .getAll(IDBKeyRange.only([scope, path])) as IDBRequest<Version[]>,
    )
    return rows.sort((a, b) => a.at - b.at || a.id - b.id)
  }

  async all(): Promise<Version[]> {
    const db = await this.open()
    return wait(db.transaction('meta').objectStore('meta').getAll() as IDBRequest<Version[]>)
  }

  async text(id: number): Promise<string | null> {
    const db = await this.open()
    return ((await wait(db.transaction('text').objectStore('text').get(id))) as string | undefined) ?? null
  }

  async add(v: Omit<Version, 'id'>, text: string): Promise<Version> {
    const db = await this.open()
    const t = db.transaction(['meta', 'text'], 'readwrite')
    const id = (await wait(t.objectStore('meta').add({ ...v }))) as number
    t.objectStore('text').put(text, id)
    await done(t)
    return { ...v, id }
  }

  async remove(ids: number[]): Promise<void> {
    if (!ids.length) return
    const db = await this.open()
    const t = db.transaction(['meta', 'text'], 'readwrite')
    for (const id of ids) {
      t.objectStore('meta').delete(id)
      t.objectStore('text').delete(id)
    }
    await done(t)
  }

  async move(scope: string, from: string, to: string): Promise<void> {
    const db = await this.open()
    const t = db.transaction('meta', 'readwrite')
    const store = t.objectStore('meta')
    const rows = await wait(store.index('note').getAll(IDBKeyRange.only([scope, from])) as IDBRequest<Version[]>)
    for (const v of rows) store.put({ ...v, path: to })
    await done(t)
  }
}

/**
 * The store the app uses. Versions go to IndexedDB. When it can't be opened
 * (private windows in some browsers, storage turned off), they are kept in
 * memory for this session instead, and `temporary` says so.
 */
export class DeviceVersionStore implements VersionStore {
  private memory: MemoryVersionStore | null = null
  private picked: Promise<VersionStore> | null = null
  onTemporary: (() => void) | null = null

  constructor(private idb: IdbVersionStore = new IdbVersionStore()) {}

  get temporary(): boolean {
    return this.memory !== null
  }

  /** Decided once, so a session's versions are never split between the two */
  private store(): Promise<VersionStore> {
    this.picked ??= this.idb.ready().then(
      () => this.idb,
      () => {
        this.memory = new MemoryVersionStore()
        this.onTemporary?.()
        return this.memory
      },
    )
    return this.picked
  }

  async list(scope: string, path: string) {
    return (await this.store()).list(scope, path)
  }
  async all() {
    return (await this.store()).all()
  }
  async text(id: number) {
    return (await this.store()).text(id)
  }
  async add(v: Omit<Version, 'id'>, text: string) {
    return (await this.store()).add(v, text)
  }
  async remove(ids: number[]) {
    return (await this.store()).remove(ids)
  }
  async move(scope: string, from: string, to: string) {
    return (await this.store()).move(scope, from, to)
  }
}
