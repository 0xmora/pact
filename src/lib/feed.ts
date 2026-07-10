/**
 * The bridge between Pact cards and the Nostr feed.
 *
 * Publishing a card puts its public, signed form on Unicity's relays as a
 * replaceable event keyed by the card id. Reading the feed does the opposite:
 * parse each event's content back into a card, then re-verify the creator's
 * Sphere signature before trusting it. Anything that fails verification, is on
 * the wrong network, or is malformed is dropped. The relay is never trusted —
 * only the signature is.
 */
import type { PactCard } from './types'
import { parsePactCard, publicCard, verifyCard, PACT_NETWORK_ID } from './pact'
import { signEvent, type NostrEvent, type RelayPool } from './nostr'

/** Unicity's own relays first; well-known public relays as fallback. */
export const RELAY_URLS = [
  'wss://nostr-relay.testnet.unicity.network',
  'wss://sphere-relay.unicity.network',
  'wss://relay.nostr.band',
  'wss://nos.lol',
  'wss://relay.damus.io',
]

const PACT_KIND = 30078 // NIP-33 parameterized-replaceable app data
const DELETE_KIND = 5 // NIP-09
const FEED_TAG = 'pact'
const NET_TAG = `pact-net-${PACT_NETWORK_ID}`
const FEED_SUB_ID = 'pact-feed'

export const MAX_FEED_CARDS = 200
const MAX_CONTENT = 12_000

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000)
}

/** A `#/p/`-style JSON body carrying only the signed, public card fields. */
export function publicCardJson(card: PactCard): string {
  return JSON.stringify(publicCard(card))
}

function baseTags(pactId: string): string[][] {
  return [
    ['d', pactId],
    ['t', FEED_TAG],
    ['t', NET_TAG],
  ]
}

/**
 * Advisory "spots left" tag. It rides OUTSIDE the card's Sphere signature, so
 * it's a hint, never a security boundary — clamped to 0..total, and the real
 * gate is always the creator actually holding and sending the codes.
 */
function remainingTag(card: PactCard, remaining: number | undefined): string[][] {
  if (remaining === undefined || typeof card.winners !== 'number') {
    return []
  }

  const clamped = Math.max(0, Math.min(card.winners, Math.floor(remaining)))
  return [['remaining', String(clamped)]]
}

/** Publish (or replace) a card on the feed. */
export function publishCard(
  pool: RelayPool,
  sk: Uint8Array,
  card: PactCard,
  remaining?: number,
): void {
  const content = publicCardJson(card)

  if (content.length > MAX_CONTENT) {
    return
  }

  const event = signEvent(
    {
      created_at: nowSeconds(),
      kind: PACT_KIND,
      tags: [...baseTags(card.id), ...remainingTag(card, remaining)],
      content,
    },
    sk,
  )
  pool.publish(event)
}

/** Republish a card marked closed (archived) so the feed reflects it. */
export function closeCard(pool: RelayPool, sk: Uint8Array, card: PactCard): void {
  const content = publicCardJson(card)

  if (content.length > MAX_CONTENT) {
    return
  }

  const event = signEvent(
    {
      created_at: nowSeconds(),
      kind: PACT_KIND,
      tags: [...baseTags(card.id), ['status', 'closed'], ...remainingTag(card, 0)],
      content,
    },
    sk,
  )
  pool.publish(event)
}

/**
 * The real deletion signal: republish the card's replaceable event with
 * `status: deleted`. Relays replace the live copy (same author + d tag), so
 * new users never see the card, and every current subscriber receives the
 * tombstone and drops it. Content stays the verifiable card so the normal
 * parse-and-verify path still applies.
 */
export function tombstoneCard(pool: RelayPool, sk: Uint8Array, card: PactCard): void {
  const content = publicCardJson(card)

  if (content.length > MAX_CONTENT) {
    return
  }

  const event = signEvent(
    {
      created_at: nowSeconds(),
      kind: PACT_KIND,
      tags: [...baseTags(card.id), ['status', 'deleted'], ...remainingTag(card, 0)],
      content,
    },
    sk,
  )
  pool.publish(event)
}

/**
 * Best-effort delete: a NIP-09 event referencing the card's replaceable
 * address. Relays only honor deletes from the same author that published, so
 * this only affects this device's own published copy.
 */
export function deleteCard(
  pool: RelayPool,
  sk: Uint8Array,
  pactId: string,
  authorPubkey: string,
): void {
  const address = `${PACT_KIND}:${authorPubkey}:${pactId}`
  const event = signEvent(
    {
      created_at: nowSeconds(),
      kind: DELETE_KIND,
      tags: [['a', address]],
      content: '',
    },
    sk,
  )
  pool.publish(event)
}

export type FeedCard = {
  card: PactCard
  closed: boolean
  /** Tombstoned by its publisher — hide it and remember it as gone. */
  deleted: boolean
  /** Advisory spots-left from the creator's broadcast (clamped), or undefined. */
  remaining?: number
  /** Event timestamp — used to keep the newest replaceable version. */
  seenAt: number
  /**
   * Nostr key that published the event. Updates (close / delete / remaining)
   * are only accepted from the same key that first brought us the card, so a
   * third party can't censor someone else's card with replayed content.
   */
  sourcePubkey: string
}

/**
 * Turn a raw feed event into a verified card, or null. The event signature was
 * already checked by the relay pool; here we verify the *card's* Sphere
 * signature and structure — the part that actually proves authorship.
 */
export function eventToFeedCard(event: NostrEvent): FeedCard | null {
  if (event.kind !== PACT_KIND || event.content.length > MAX_CONTENT) {
    return null
  }

  let parsed: unknown

  try {
    parsed = JSON.parse(event.content)
  } catch {
    return null
  }

  const card = parsePactCard(parsed)

  if (!card || card.network !== PACT_NETWORK_ID) {
    return null
  }

  if (!verifyCard(card)) {
    return null
  }

  const status = event.tags.find((tag) => tag[0] === 'status')?.[1]
  const closed = status === 'closed'
  const deleted = status === 'deleted'

  let remaining: number | undefined
  const remainingTagValue = event.tags.find((tag) => tag[0] === 'remaining')?.[1]

  if (remainingTagValue !== undefined && /^\d{1,4}$/.test(remainingTagValue)) {
    const total = typeof card.winners === 'number' ? card.winners : Number.parseInt(remainingTagValue, 10)
    remaining = Math.max(0, Math.min(total, Number.parseInt(remainingTagValue, 10)))
  }

  return { card, closed, deleted, remaining, seenAt: event.created_at, sourcePubkey: event.pubkey }
}

/**
 * Subscribe to the whole Pact feed for this network. `onCard` fires per
 * verified card; callers merge and dedupe by id (see useFeed).
 */
export function subscribeFeed(pool: RelayPool, onCard: (feedCard: FeedCard) => void): void {
  pool.subscribe(
    FEED_SUB_ID,
    [
      {
        kinds: [PACT_KIND],
        '#t': [NET_TAG],
        limit: MAX_FEED_CARDS,
      },
    ],
    (event) => {
      const feedCard = eventToFeedCard(event)

      if (feedCard) {
        onCard(feedCard)
      }
    },
  )
}
