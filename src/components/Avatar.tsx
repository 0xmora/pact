import { avatarStyle } from '../lib/avatar'

type AvatarProps = {
  pubkey: string
  nametag?: string
  size?: number
  className?: string
}

/**
 * A deterministic identity emblem drawn from the pubkey. Sphere gives no
 * profile picture, so this stands in for one: the same key always renders the
 * same warm gradient disc with the person's initial pressed into it.
 */
export function Avatar({ pubkey, nametag, size = 44, className }: AvatarProps) {
  const style = avatarStyle(pubkey, nametag)

  return (
    <span
      aria-hidden="true"
      className={className ? `pact-avatar ${className}` : 'pact-avatar'}
      style={{
        width: size,
        height: size,
        background: `linear-gradient(${style.angle}deg, ${style.from}, ${style.to})`,
        borderColor: style.ring,
        fontSize: Math.round(size * 0.42),
      }}
    >
      {style.initial}
    </span>
  )
}
