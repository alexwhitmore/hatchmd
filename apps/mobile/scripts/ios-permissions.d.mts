/** The usage string for every permission the app can ask for, by Info.plist key */
export const IOS_PERMISSIONS: Record<string, string>
/** Keys from IOS_PERMISSIONS that the plist lacks */
export function missingPermissions(xml: string): string[]
/** The plist with every missing usage string added */
export function addPermissions(xml: string): string
