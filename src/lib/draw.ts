/**
 * Fair winner draw for expired Drops — no server, no trusted randomness.
 *
 * How it stays fair:
 *  1. Entrants are collected from the creator's own Sphere inbox: every DM
 *     that matches the Pact proof format and arrived before the deadline.
 *  2. The entrant list is sorted and embedded in a canonical draw payload.
 *  3. The creator signs that payload with their Sphere wallet. ECDSA signing
 *     in the Sphere SDK is deterministic (RFC 6979), so the creator gets
 *     exactly one possible signature — there is nothing to re-roll.
 *  4. The winners are derived from SHA-256 of that signature. Anyone holding
 *     the draw record can re-verify the signature against the creator's
 *     public key and recompute the same winners.
 */
import { sha256 } from '@noble/hashes/sha2.js'
import type { PactCard } from './types'
import { scanInbox, type QueryFn } from './scan'
import { verifySignedMessage } from './verify'

export type DrawEntrant = {
  /** Transport pubkey of the DM sender (stable identity for the draw). */
  pubkey: string
  nametag?: string
  /** Timestamp (ms) of the earliest qualifying proof message. */
  firstProofAt: number
}

export type DrawRecord = {
  pactId: string
  drawnAt: string
  /** Canonical payload that was signed to seed the draw. */
  payload: string
  /** Creator's wallet signature over the payload (130-hex). */
  signature: string
  entrants: DrawEntrant[]
  /** Winner pubkeys, in draw order. */
  winners: string[]
  /** Winners that already received their reward. */
  rewarded: string[]
}

export const MAX_ENTRANTS = 500

const PROOF_PREFIX = 'Pact proof'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/**
 * Scan the creator's Sphere conversations for qualifying proof DMs.
 * A message qualifies when it was sent BY the peer, matches the Pact proof
 * format for this card, and arrived inside the card's open window.
 */
export async function collectEntrants(query: QueryFn, card: PactCard): Promise<DrawEntrant[]> {
  const marker = `Pact ID: ${card.id}`
  const openedAt = Date.parse(card.createdAt)
  const closedAt = card.expiresAt ? Date.parse(card.expiresAt) : Number.POSITIVE_INFINITY
  const entrants = new Map<string, DrawEntrant>()

  await scanInbox(query, {
    // Everything older than the card cannot qualify — stop paging early.
    stopPeerBefore: openedAt,
    shouldStop: () => entrants.size >= MAX_ENTRANTS,
    onMessage: (peer, message) => {
      const isQualifyingProof =
        message.content.startsWith(PROOF_PREFIX) &&
        message.content.includes(marker) &&
        message.timestamp >= openedAt &&
        message.timestamp <= closedAt

      if (!isQualifyingProof) {
        return
      }

      const existing = entrants.get(peer.pubkey)

      if (!existing || message.timestamp < existing.firstProofAt) {
        entrants.set(peer.pubkey, {
          pubkey: peer.pubkey,
          nametag: existing?.nametag ?? peer.nametag,
          firstProofAt: message.timestamp,
        })
      }
    },
  })

  return [...entrants.values()].sort((a, b) => a.pubkey.localeCompare(b.pubkey))
}

/** Canonical payload signed by the creator to seed the draw. */
export function buildDrawPayload(card: PactCard, entrants: DrawEntrant[]): string {
  return JSON.stringify({
    app: 'pact',
    version: '1',
    action: 'draw_winners',
    pactId: card.id,
    winners: card.winners ?? 1,
    expiresAt: card.expiresAt,
    entrants: entrants.map((entrant) => entrant.pubkey),
  })
}

function bigIntFromBytes(bytes: Uint8Array): bigint {
  let value = 0n

  for (const byte of bytes) {
    value = (value << 8n) | BigInt(byte)
  }

  return value
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2)

  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  }

  return bytes
}

/**
 * Deterministic winner selection. The seed is SHA-256 of the signature; each
 * pick hashes seed || round-index and reduces into the remaining pool.
 */
export function computeWinners(
  signature: string,
  sortedEntrantPubkeys: string[],
  winnerCount: number,
): string[] {
  const pool = [...sortedEntrantPubkeys]
  const winners: string[] = []
  const seed = sha256(hexToBytes(signature))
  const picks = Math.min(winnerCount, pool.length)

  for (let round = 0; round < picks; round += 1) {
    const roundInput = new Uint8Array(seed.length + 4)
    roundInput.set(seed, 0)
    roundInput[seed.length] = (round >>> 24) & 0xff
    roundInput[seed.length + 1] = (round >>> 16) & 0xff
    roundInput[seed.length + 2] = (round >>> 8) & 0xff
    roundInput[seed.length + 3] = round & 0xff

    const digest = sha256(roundInput)
    const index = Number(bigIntFromBytes(digest.subarray(0, 8)) % BigInt(pool.length))
    winners.push(pool[index])
    pool.splice(index, 1)
  }

  return winners
}

/**
 * Re-verify a draw record: signature must match the creator key, the payload
 * must re-derive from the entrant list, and the winners must recompute.
 */
export function verifyDrawRecord(record: DrawRecord, card: PactCard): boolean {
  const sortedPubkeys = record.entrants.map((entrant) => entrant.pubkey)
  const expectedPayload = JSON.stringify({
    app: 'pact',
    version: '1',
    action: 'draw_winners',
    pactId: card.id,
    winners: card.winners ?? 1,
    expiresAt: card.expiresAt,
    entrants: sortedPubkeys,
  })

  if (expectedPayload !== record.payload) {
    return false
  }

  if (!verifySignedMessage(record.payload, record.signature, card.creator.chainPubkey)) {
    return false
  }

  const expectedWinners = computeWinners(record.signature, sortedPubkeys, card.winners ?? 1)
  return (
    expectedWinners.length === record.winners.length &&
    expectedWinners.every((winner, index) => winner === record.winners[index])
  )
}

/** Structural validation for draw records read from localStorage. */
export function parseDrawRecord(value: unknown): DrawRecord | null {
  if (!isRecord(value)) {
    return null
  }

  if (
    typeof value.pactId !== 'string' ||
    typeof value.drawnAt !== 'string' ||
    typeof value.payload !== 'string' ||
    value.payload.length > 100_000 ||
    typeof value.signature !== 'string' ||
    !/^[0-9a-f]{130}$/.test(value.signature) ||
    !Array.isArray(value.entrants) ||
    !Array.isArray(value.winners) ||
    !Array.isArray(value.rewarded)
  ) {
    return null
  }

  const entrants: DrawEntrant[] = []

  for (const entry of value.entrants.slice(0, MAX_ENTRANTS)) {
    if (!isRecord(entry) || typeof entry.pubkey !== 'string' || entry.pubkey.length > 70) {
      return null
    }

    entrants.push({
      pubkey: entry.pubkey,
      nametag: typeof entry.nametag === 'string' ? entry.nametag.slice(0, 40) : undefined,
      firstProofAt: typeof entry.firstProofAt === 'number' ? entry.firstProofAt : 0,
    })
  }

  const winners = value.winners.filter((winner): winner is string => typeof winner === 'string')
  const rewarded = value.rewarded.filter(
    (pubkey): pubkey is string => typeof pubkey === 'string',
  )

  return {
    pactId: value.pactId,
    drawnAt: value.drawnAt,
    payload: value.payload,
    signature: value.signature,
    entrants,
    winners,
    rewarded,
  }
}
