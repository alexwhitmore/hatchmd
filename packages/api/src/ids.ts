/**
 * Ids that can't be mixed up. Each is a plain string at runtime, but the
 * type says which kind it is, so passing a vault's id where a site's goes,
 * or swapping the user and the site in `sites.get(user, site)`, fails
 * typecheck. The server's handlers get their path ids already branded (see
 * `IdsOf`). An id read from the database is branded where it's read, with
 * `as SiteId`, once.
 */
declare const kind: unique symbol

export type Id<K extends string> = string & { readonly [kind]: K }
export type SiteId = Id<'site'>
export type VaultId = Id<'vault'>
export type UserId = Id<'user'>

/** Which kind of id each path parameter is (`:id` is only ever a site's, under /api/sites). Others stay plain strings. */
type ParamId<Name> = Name extends 'id' ? SiteId : Name extends 'vault' ? VaultId : Name extends 'user' ? UserId : string

/** A route's path parameters as the server reads them, each id of its kind */
export type IdsOf<R> = R extends { params: readonly (infer P extends string)[] } ? { [K in P]: ParamId<K> } : never
