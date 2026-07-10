import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PactCard } from '../lib/types'
import { parsePactCard, verifyCard } from '../lib/pact'
import { loadOrCreateKeypair, RelayPool, type RelayStatus } from '../lib/nostr'
import {
  closeCard as closeCardOnRelays,
  deleteCard as deleteCardOnRelays,
  publishCard as publishCardOnRelays,
  tombstoneCard as tombstoneCardOnRelays,
  RELAY_URLS,
  subscribeFeed,
  MAX_FEED_CARDS,
  type FeedCard,
} from '../lib/feed'

const FEED_CACHE_KEY = 'pact.feedcache.v1'
const DELETED_IDS_KEY = 'pact.deleted.v1'
const MAX_DELETED_IDS = 500

type CachedCard = {
  card: PactCard
  closed: boolean
  deleted?: boolean
  remaining?: number
  seenAt: number
  sourcePubkey?: string
}

/** Ids of cards this user deleted — nothing may ever resurrect them. */
function loadDeletedIds(): Set<string> {
  try {
    const raw = window.localStorage.getItem(DELETED_IDS_KEY)

    if (!raw) {
      return new Set()
    }

    const parsed: unknown = JSON.parse(raw)

    if (!Array.isArray(parsed)) {
      return new Set()
    }

    return new Set(
      parsed
        .filter((id): id is string => typeof id === 'string' && id.length <= 40)
        .slice(-MAX_DELETED_IDS),
    )
  } catch {
    return new Set()
  }
}

function saveDeletedIds(ids: Set<string>): void {
  try {
    window.localStorage.setItem(
      DELETED_IDS_KEY,
      JSON.stringify([...ids].slice(-MAX_DELETED_IDS)),
    )
  } catch {
    // Quota or disabled storage — the in-memory set still protects this session.
  }
}

function loadFeedCache(): Map<string, FeedCard> {
  const map = new Map<string, FeedCard>()

  try {
    const raw = window.localStorage.getItem(FEED_CACHE_KEY)

    if (!raw) {
      return map
    }

    const parsed: unknown = JSON.parse(raw)

    if (!Array.isArray(parsed)) {
      return map
    }

    for (const entry of parsed.slice(0, MAX_FEED_CARDS)) {
      if (typeof entry !== 'object' || entry === null) {
        continue
      }

      const candidate = entry as Partial<CachedCard>
      const card = parsePactCard(candidate.card)

      // Re-verify even cached cards — never trust storage blindly.
      if (card && verifyCard(card)) {
        const remaining =
          typeof candidate.remaining === 'number' && candidate.remaining >= 0
            ? Math.min(candidate.remaining, typeof card.winners === 'number' ? card.winners : candidate.remaining)
            : undefined
        map.set(card.id, {
          card,
          closed: candidate.closed === true,
          deleted: candidate.deleted === true,
          remaining,
          seenAt: typeof candidate.seenAt === 'number' ? candidate.seenAt : 0,
          sourcePubkey:
            typeof candidate.sourcePubkey === 'string' && /^[0-9a-f]{64}$/.test(candidate.sourcePubkey)
              ? candidate.sourcePubkey
              : '',
        })
      }
    }
  } catch {
    // Corrupt cache is simply ignored.
  }

  return map
}

function saveFeedCache(cards: Map<string, FeedCard>): void {
  try {
    const list = [...cards.values()]
      .sort((a, b) => b.seenAt - a.seenAt)
      .slice(0, MAX_FEED_CARDS)
    window.localStorage.setItem(FEED_CACHE_KEY, JSON.stringify(list))
  } catch {
    // Quota or disabled storage — in-memory feed still works.
  }
}

/**
 * Owns the relay pool and the live discovery feed. Returns verified feed cards
 * (open ones only) plus publish/close/remove helpers wired to the same pool.
 */
export function useFeed() {
  const [feedCards, setFeedCards] = useState<PactCard[]>([])
  const [remainingById, setRemainingById] = useState<Record<string, number>>({})
  const [status, setStatus] = useState<RelayStatus>('connecting')
  const cardsRef = useRef<Map<string, FeedCard>>(loadFeedCache())
  const deletedIdsRef = useRef<Set<string>>(loadDeletedIds())
  const poolRef = useRef<RelayPool | null>(null)
  const keyRef = useRef<{ sk: Uint8Array; pk: string } | null>(null)
  const saveTimer = useRef<number | null>(null)

  if (!keyRef.current) {
    keyRef.current = loadOrCreateKeypair()
  }

  const publishOpenCards = useCallback(() => {
    const entries = [...cardsRef.current.values()]
      .filter(
        (entry) =>
          !entry.closed && !entry.deleted && !deletedIdsRef.current.has(entry.card.id),
      )
      .sort((a, b) => Date.parse(b.card.createdAt) - Date.parse(a.card.createdAt))
      .slice(0, MAX_FEED_CARDS)
    setFeedCards(entries.map((entry) => entry.card))

    const remaining: Record<string, number> = {}

    for (const entry of cardsRef.current.values()) {
      if (typeof entry.remaining === 'number') {
        remaining[entry.card.id] = entry.remaining
      }
    }

    setRemainingById(remaining)
  }, [])

  const scheduleSave = useCallback(() => {
    if (saveTimer.current) {
      window.clearTimeout(saveTimer.current)
    }

    saveTimer.current = window.setTimeout(() => saveFeedCache(cardsRef.current), 1_500)
  }, [])

  const ingest = useCallback(
    (feedCard: FeedCard) => {
      // Cards I deleted stay deleted, whatever any relay echoes back.
      if (deletedIdsRef.current.has(feedCard.card.id)) {
        return
      }

      const existing = cardsRef.current.get(feedCard.card.id)

      // Updates (close / delete / remaining) are only accepted from the same
      // Nostr key that first published the card to us, so a third party can't
      // censor someone else's card by replaying its content with new tags.
      // Entries from old caches have no source key and accept the first update.
      if (existing && existing.sourcePubkey && existing.sourcePubkey !== feedCard.sourcePubkey) {
        return
      }

      // Keep the newest replaceable version of each card.
      if (existing && existing.seenAt >= feedCard.seenAt) {
        return
      }

      cardsRef.current.set(feedCard.card.id, feedCard)

      if (cardsRef.current.size > MAX_FEED_CARDS * 2) {
        const trimmed = [...cardsRef.current.entries()]
          .sort((a, b) => b[1].seenAt - a[1].seenAt)
          .slice(0, MAX_FEED_CARDS)
        cardsRef.current = new Map(trimmed)
      }

      publishOpenCards()
      scheduleSave()
    },
    [publishOpenCards, scheduleSave],
  )

  useEffect(() => {
    // Seed instantly from cache so returning users see cards immediately.
    publishOpenCards()

    const pool = new RelayPool(RELAY_URLS)
    poolRef.current = pool
    pool.onStatus(setStatus)
    pool.connect()
    subscribeFeed(pool, ingest)

    return () => {
      pool.close()
      poolRef.current = null

      if (saveTimer.current) {
        window.clearTimeout(saveTimer.current)
      }

      saveFeedCache(cardsRef.current)
    }
  }, [ingest, publishOpenCards])

  /**
   * Mirror our own publish/close into the local feed map without waiting for
   * the relay echo, so the UI updates instantly.
   */
  const ingestLocal = useCallback(
    (card: PactCard, closed: boolean, remaining?: number) => {
      cardsRef.current.set(card.id, {
        card,
        closed,
        deleted: false,
        remaining,
        seenAt: Math.floor(Date.now() / 1000),
        sourcePubkey: keyRef.current?.pk ?? '',
      })
      publishOpenCards()
      scheduleSave()
    },
    [publishOpenCards, scheduleSave],
  )

  const publish = useCallback(
    (card: PactCard, remaining?: number) => {
      const pool = poolRef.current
      const key = keyRef.current

      if (!pool || !key || deletedIdsRef.current.has(card.id)) {
        return
      }

      publishCardOnRelays(pool, key.sk, card, remaining)
      ingestLocal(card, false, remaining)
    },
    [ingestLocal],
  )

  const close = useCallback(
    (card: PactCard) => {
      const pool = poolRef.current
      const key = keyRef.current

      if (!pool || !key || deletedIdsRef.current.has(card.id)) {
        return
      }

      closeCardOnRelays(pool, key.sk, card)
      ingestLocal(card, true, 0)
    },
    [ingestLocal],
  )

  const remove = useCallback(
    (card: PactCard) => {
      const pool = poolRef.current
      const key = keyRef.current

      // Remember the deletion forever, so no relay echo can resurrect it.
      deletedIdsRef.current.add(card.id)
      saveDeletedIds(deletedIdsRef.current)

      if (pool && key) {
        // Replace the live event with a tombstone (what every subscriber and
        // future reader sees), plus a NIP-09 delete for relays that honor it.
        tombstoneCardOnRelays(pool, key.sk, card)
        deleteCardOnRelays(pool, key.sk, card.id, key.pk)
      }

      // Keep a local tombstone in the map: it wins the newest-version race
      // against any late echo of the original open event.
      cardsRef.current.set(card.id, {
        card,
        closed: true,
        deleted: true,
        remaining: 0,
        seenAt: Math.floor(Date.now() / 1000),
        sourcePubkey: key?.pk ?? '',
      })
      publishOpenCards()
      scheduleSave()
    },
    [publishOpenCards, scheduleSave],
  )

  const publishedIdsRef = useRef<Set<string>>(new Set())

  /** Publish local cards not yet on the feed (one-time backfill for creators). */
  const backfill = useCallback((cards: PactCard[]) => {
    const pool = poolRef.current
    const key = keyRef.current

    if (!pool || !key) {
      return
    }

    for (const card of cards) {
      if (publishedIdsRef.current.has(card.id) || deletedIdsRef.current.has(card.id)) {
        continue
      }

      publishedIdsRef.current.add(card.id)

      if (card.archived) {
        closeCardOnRelays(pool, key.sk, card)
      } else {
        publishCardOnRelays(pool, key.sk, card)
      }
    }
  }, [])

  return useMemo(
    () => ({ feedCards, remainingById, status, publish, close, remove, backfill }),
    [backfill, close, feedCards, publish, remainingById, remove, status],
  )
}

export type Feed = ReturnType<typeof useFeed>
