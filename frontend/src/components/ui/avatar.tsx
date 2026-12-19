import { cn } from '@/lib/cn'

/** Pale background + deep text pairs; a user always gets the same one (derived from their id). */
const AVATAR_COLORS = [
  'bg-cyan-wash text-cyan-deep',
  'bg-amber-wash text-amber-deep',
  'bg-coral-wash text-coral-deep',
  'bg-sky-wash text-sky-deep',
  'bg-grey-wash text-grey-deep',
] as const

type AvatarSize = 'sm' | 'md' | 'lg'

const sizes: Record<AvatarSize, string> = {
  sm: 'size-6 text-micro',
  md: 'size-8 text-caption',
  lg: 'size-10 text-ui',
}

interface AvatarProps {
  /** Stable id used to pick the colour. */
  id: string
  /** Display name; falls back to the email for initials. */
  name: string | null
  email?: string
  size?: AvatarSize
  className?: string
}

/** Round avatar with the person's initials. Decorative: the name is always shown nearby. */
export function Avatar({ id, name, email, size = 'md', className }: AvatarProps) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full font-semibold select-none',
        AVATAR_COLORS[hash(id) % AVATAR_COLORS.length],
        sizes[size],
        className,
      )}
    >
      {initials(name, email)}
    </span>
  )
}

function initials(name: string | null, email?: string): string {
  const source = name?.trim() || email?.split('@')[0] || '?'
  const words = source.split(/\s+/).filter(Boolean)
  const letters =
    words.length >= 2 ? `${words[0][0]}${words[words.length - 1][0]}` : source.slice(0, 2)
  return letters.toUpperCase()
}

function hash(value: string): number {
  let result = 0
  for (let index = 0; index < value.length; index += 1) {
    result = (result * 31 + value.charCodeAt(index)) >>> 0
  }
  return result
}
