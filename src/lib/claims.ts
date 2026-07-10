/**
 * Claims — what a buyer received, kept by the buyer.
 *
 * Deliveries travel as structured Sphere DMs. Because every DM already lives
 * in the recipient's own wallet, the buyer's inbox is the source of truth:
 * the Profile can rescan it at any time and rebuild the claim list, no matter
 * what happened to the original card. Unicity's rule — your data lives with
 * you — applied to purchases.
 */
import type { ClaimRecord, PactCard } from './types'
import { scanInbox, type QueryFn } from './scan'

const DELIVERY_PREFIX = 'Pact delivery'
export const MAX_CLAIMS = 500
const MAX_CONTENT = 4000

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** DM body used for every vault delivery (single content or one slot code). */
export function buildDeliveryDm(card: PactCard, content: string): string {
  return [
    `${DELIVERY_PREFIX}: "${card.title}"`,
    `Pact ID: ${card.id}`,
    '',
    content,
  ].join('\n')
}

export type ParsedDelivery = {
  pactId: string
  title: string
  content: string
}

export function parseDeliveryDm(body: string): ParsedDelivery | null {
  if (!body.startsWith(DELIVERY_PREFIX) || body.length > MAX_CONTENT + 400) {
    return null
  }

  // Accept the colon format and the older em-dash format, so deliveries sent
  // before this change still parse from the inbox.
  const title = /^Pact delivery(?: —|:) "([^"\n]{1,80})"/.exec(body)
  const pactId = /^Pact ID: ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/m.exec(
    body,
  )

  if (!title || !pactId) {
    return null
  }

  const markerEnd = body.indexOf(pactId[0]) + pactId[0].length
  const content = body.slice(markerEnd).replace(/^\n+/, '').trim()

  if (!content) {
    return null
  }

  return {
    pactId: pactId[1],
    title: title[1],
    content: content.slice(0, MAX_CONTENT),
  }
}

/**
 * Scan this user's own Sphere inbox for delivery DMs and turn them into
 * claim records. Deduped by pactId + content (earliest wins). Runs through
 * the shared throttled walker, so a big inbox is scanned politely and a bad
 * peer or rate-limit blip never aborts the whole sync.
 */
export async function collectClaims(query: QueryFn): Promise<ClaimRecord[]> {
  const claims = new Map<string, ClaimRecord>()

  await scanInbox(query, {
    shouldStop: () => claims.size >= MAX_CLAIMS,
    onMessage: (peer, message) => {
      const parsed = parseDeliveryDm(message.content)

      if (!parsed) {
        return
      }

      const key = `${parsed.pactId}::${parsed.content}`
      const existing = claims.get(key)
      const receivedAt = new Date(
        message.timestamp > 0 ? message.timestamp : Date.now(),
      ).toISOString()

      if (!existing || existing.receivedAt > receivedAt) {
        claims.set(key, {
          id: key.slice(0, 80),
          pactId: parsed.pactId,
          title: parsed.title,
          content: parsed.content,
          fromPubkey: peer.pubkey,
          fromNametag: peer.nametag,
          receivedAt,
          source: 'inbox',
        })
      }
    },
  })

  return [...claims.values()].sort(
    (a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt),
  )
}

/** Merge freshly scanned claims into the stored list (stored wins on dupes). */
export function mergeClaims(existing: ClaimRecord[], incoming: ClaimRecord[]): ClaimRecord[] {
  const byKey = new Map<string, ClaimRecord>()

  for (const claim of incoming) {
    byKey.set(`${claim.pactId}::${claim.content}`, claim)
  }

  for (const claim of existing) {
    byKey.set(`${claim.pactId}::${claim.content}`, claim)
  }

  return [...byKey.values()]
    .sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt))
    .slice(0, MAX_CLAIMS)
}

/** Structural validation for claim records read from localStorage. */
export function parseClaimRecord(value: unknown): ClaimRecord | null {
  if (!isRecord(value)) {
    return null
  }

  if (
    typeof value.id !== 'string' ||
    typeof value.pactId !== 'string' ||
    value.pactId.length > 40 ||
    typeof value.title !== 'string' ||
    value.title.length > 80 ||
    typeof value.content !== 'string' ||
    value.content.length > MAX_CONTENT ||
    typeof value.fromPubkey !== 'string' ||
    value.fromPubkey.length > 70 ||
    typeof value.receivedAt !== 'string' ||
    (value.source !== 'inbox' && value.source !== 'local')
  ) {
    return null
  }

  return {
    id: value.id.slice(0, 80),
    pactId: value.pactId,
    title: value.title,
    content: value.content,
    fromPubkey: value.fromPubkey,
    fromNametag:
      typeof value.fromNametag === 'string' ? value.fromNametag.slice(0, 40) : undefined,
    receivedAt: value.receivedAt,
    source: value.source,
  }
}
