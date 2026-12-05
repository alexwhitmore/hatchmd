// Icons come from @hatch/icons (Lucide, ISC license, 24px grid), the same
// set the editor and the plugins draw with iconSvg.
import { ICONS, type IconName, iconStroke, isIconName } from '@hatch/icons'

export { type IconName }

export function Icon({ name, size = 16, className }: { name: IconName | (string & {}); size?: number; className?: string }) {
  if (!isIconName(name)) {
    // Plugins may pass an emoji instead of an icon name
    return (
      <span className={`h-emoji-icon ${className ?? ''}`} style={{ fontSize: size - 1, width: size, height: size }} aria-hidden>
        {name}
      </span>
    )
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={iconStroke(size)}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
      focusable="false"
      dangerouslySetInnerHTML={{ __html: ICONS[name] }}
    />
  )
}
