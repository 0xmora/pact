/**
 * Deterministic identity avatar.
 *
 * Sphere Connect gives us no profile picture (identity is just a pubkey and an
 * optional nametag), so we draw a stable emblem from the pubkey instead: a
 * warm gradient disc in the app's bronze→crimson family with the person's
 * initial pressed into it. The same key always yields the same avatar, so it
 * reads as "this identity" without any network call or stored image.
 */

function hashPubkey(pubkey: string): number {
  let hash = 2166136261

  for (let i = 0; i < pubkey.length; i += 1) {
    hash ^= pubkey.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }

  return hash >>> 0
}

export type AvatarStyle = {
  from: string
  to: string
  ring: string
  initial: string
  angle: number
}

/** Two-stop gradient + ring + initial, all derived from the pubkey. */
export function avatarStyle(pubkey: string, nametag?: string): AvatarStyle {
  const hash = hashPubkey(pubkey || 'pact')
  // Hue swings across the warm stationery range (reds → bronzes), never cold.
  const hue = 8 + (hash % 42) // 8..49
  const from = `hsl(${hue}, 58%, 46%)`
  const to = `hsl(${(hue + 14) % 360}, 55%, 30%)`
  const ring = `hsl(${hue}, 40%, 22%)`
  const angle = 90 + ((hash >> 6) % 180)

  const source = (nametag ?? '').replace(/^@/, '').trim()
  const initial = source ? source[0].toUpperCase() : 'P'

  return { from, to, ring, initial, angle }
}
