/**
 * Share links: a signed card travels as base64url JSON in the URL hash.
 * The hash never reaches any server, and vault secrets are never included —
 * only the publicly signed card fields. Imports are size-capped, structurally
 * validated, and cryptographically verified before they touch storage.
 */
import type { PactCard } from './types'
import { parsePactCard, publicCard, verifyCard } from './pact'

const SHARE_PREFIX = '#/p/'
const MAX_SHARE_PAYLOAD_CHARS = 8192

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''

  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }

  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(encoded: string): string | null {
  if (!/^[A-Za-z0-9_-]+$/.test(encoded)) {
    return null
  }

  try {
    const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/')
    const binary = atob(base64)
    const bytes = new Uint8Array(binary.length)

    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i)
    }

    return new TextDecoder().decode(bytes)
  } catch {
    return null
  }
}

/** Build a share URL for a card. Local-only fields are stripped. */
export function buildShareUrl(card: PactCard, origin: string): string {
  return `${origin}/${SHARE_PREFIX}${toBase64Url(JSON.stringify(publicCard(card)))}`
}

export type ShareImportResult =
  | { ok: true; card: PactCard }
  | { ok: false; reason: 'invalid' | 'unverified' }

/** Parse and verify a share hash. Returns null when the hash is not a share link. */
export function importFromHash(hash: string): ShareImportResult | null {
  if (!hash.startsWith(SHARE_PREFIX)) {
    return null
  }

  const encoded = hash.slice(SHARE_PREFIX.length)

  if (encoded.length === 0 || encoded.length > MAX_SHARE_PAYLOAD_CHARS) {
    return { ok: false, reason: 'invalid' }
  }

  const json = fromBase64Url(encoded)

  if (json === null) {
    return { ok: false, reason: 'invalid' }
  }

  let parsed: unknown

  try {
    parsed = JSON.parse(json)
  } catch {
    return { ok: false, reason: 'invalid' }
  }

  const card = parsePactCard(parsed)

  if (!card) {
    return { ok: false, reason: 'invalid' }
  }

  if (!verifyCard(card)) {
    return { ok: false, reason: 'unverified' }
  }

  // Imported cards never carry local-only state.
  return { ok: true, card: { ...card, archived: false, archivedAt: undefined } }
}
