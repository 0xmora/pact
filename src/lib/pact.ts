/**
 * Card payload construction and validation.
 *
 * The signed payload is a canonical JSON string built with a fixed key order.
 * Verification re-derives the payload from the card fields and requires an
 * exact string match before checking the ECDSA signature, so no field on an
 * imported card can differ from what the creator signed.
 */
import type { PactCard, PactCreator, PactType, TokenAmount } from './types'
import { isValidBaseUnits } from './amounts'
import { isValidCompressedPubkey, isValidSignatureFormat, verifySignedMessage } from './verify'

export const PACT_NETWORK_ID = 4 // Unicity testnet2
/** Current signed-payload version for newly created cards. */
export const PACT_VERSION = '2' as const

export const LIMITS = {
  title: 80,
  condition: 240,
  nametag: 40,
  symbol: 16,
  proof: 600,
  message: 600,
  secret: 1200,
  maxWinners: 1000,
  maxDecimals: 18,
} as const

const COIN_ID_HEX = /^[0-9a-f]{64}$/
const NAMETAG_SAFE = /^@?[\p{L}\p{N}_.-]{1,40}$/u
const UUID_LIKE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export function isPactType(value: unknown): value is PactType {
  return value === 'drop' || value === 'gate' || value === 'vault' || value === 'attest'
}

export type PactDraft = {
  id: string
  type: PactType
  title: string
  condition: string
  stake: TokenAmount | null
  template?: string
  winners?: number
  expiresAt: string | null
  createdAt: string
  creator: PactCreator
}

function serializeStake(stake: TokenAmount | null) {
  if (!stake) {
    return null
  }

  return {
    coinId: stake.coinId,
    amount: stake.amount,
    symbol: stake.symbol,
    decimals: stake.decimals,
  }
}

/**
 * Canonical string signed by the creator's wallet. Field order is fixed.
 * Version '1' (the original three mechanics) must keep byte-identical output
 * so existing cards continue to verify; version '2' adds `template` and
 * allows a null stake for attest cards.
 */
export function buildSignedPayload(draft: PactDraft, version: '1' | '2' = PACT_VERSION): string {
  if (version === '1') {
    return JSON.stringify({
      app: 'pact',
      version: '1',
      network: PACT_NETWORK_ID,
      action: 'create_pact',
      id: draft.id,
      type: draft.type,
      title: draft.title,
      condition: draft.condition,
      stake: serializeStake(draft.stake),
      winners: draft.winners ?? null,
      expiresAt: draft.expiresAt,
      createdAt: draft.createdAt,
      creator: {
        chainPubkey: draft.creator.chainPubkey,
        nametag: draft.creator.nametag ?? null,
      },
    })
  }

  return JSON.stringify({
    app: 'pact',
    version: '2',
    network: PACT_NETWORK_ID,
    action: 'create_pact',
    id: draft.id,
    type: draft.type,
    template: draft.template ?? null,
    title: draft.title,
    condition: draft.condition,
    stake: serializeStake(draft.stake),
    winners: draft.winners ?? null,
    expiresAt: draft.expiresAt,
    createdAt: draft.createdAt,
    creator: {
      chainPubkey: draft.creator.chainPubkey,
      nametag: draft.creator.nametag ?? null,
    },
  })
}

function isValidTokenAmount(value: unknown): value is TokenAmount {
  if (typeof value !== 'object' || value === null) {
    return false
  }

  const candidate = value as Record<string, unknown>
  return (
    typeof candidate.coinId === 'string' &&
    COIN_ID_HEX.test(candidate.coinId) &&
    typeof candidate.amount === 'string' &&
    isValidBaseUnits(candidate.amount) &&
    typeof candidate.symbol === 'string' &&
    candidate.symbol.length > 0 &&
    candidate.symbol.length <= LIMITS.symbol &&
    typeof candidate.decimals === 'number' &&
    Number.isInteger(candidate.decimals) &&
    candidate.decimals >= 0 &&
    candidate.decimals <= LIMITS.maxDecimals
  )
}

function isValidIsoDate(value: string): boolean {
  const time = Date.parse(value)
  // Sanity range: 2020..2100.
  return Number.isFinite(time) && time > 1_577_836_800_000 && time < 4_102_444_800_000
}

export function isValidNametag(value: string): boolean {
  return NAMETAG_SAFE.test(value)
}

/**
 * Structural validation of an untrusted card object (from storage or a share
 * link). Returns a clean card or null. Does not check the signature — call
 * verifyCard for that.
 */
export function parsePactCard(value: unknown): PactCard | null {
  if (typeof value !== 'object' || value === null) {
    return null
  }

  const candidate = value as Record<string, unknown>
  const creator = candidate.creator as Record<string, unknown> | undefined
  const version = candidate.version

  if (version !== '1' && version !== '2') {
    return null
  }

  if (
    typeof candidate.id !== 'string' ||
    !UUID_LIKE.test(candidate.id) ||
    candidate.network !== PACT_NETWORK_ID ||
    !isPactType(candidate.type) ||
    typeof candidate.title !== 'string' ||
    candidate.title.length === 0 ||
    candidate.title.length > LIMITS.title ||
    typeof candidate.condition !== 'string' ||
    candidate.condition.length === 0 ||
    candidate.condition.length > LIMITS.condition ||
    typeof candidate.createdAt !== 'string' ||
    !isValidIsoDate(candidate.createdAt) ||
    typeof candidate.signedPayload !== 'string' ||
    candidate.signedPayload.length > 4096 ||
    typeof candidate.signature !== 'string' ||
    !isValidSignatureFormat(candidate.signature) ||
    typeof creator !== 'object' ||
    creator === null ||
    typeof creator.chainPubkey !== 'string' ||
    !isValidCompressedPubkey(creator.chainPubkey)
  ) {
    return null
  }

  // attest is a v2-only mechanic and is the only mechanic with no stake.
  if (candidate.type === 'attest') {
    if (version !== '2' || (candidate.stake !== null && candidate.stake !== undefined)) {
      return null
    }
  } else if (!isValidTokenAmount(candidate.stake)) {
    return null
  }

  let template: string | undefined

  if (candidate.template !== undefined && candidate.template !== null) {
    // Known registry ids AND custom blank-builder labels (sanitized slugs)
    // are both valid — the label is display-only and always signed.
    if (
      version !== '2' ||
      typeof candidate.template !== 'string' ||
      !/^[a-z0-9-]{1,24}$/.test(candidate.template)
    ) {
      return null
    }

    template = candidate.template
  }

  if (candidate.expiresAt !== null && typeof candidate.expiresAt !== 'string') {
    return null
  }

  if (typeof candidate.expiresAt === 'string' && !isValidIsoDate(candidate.expiresAt)) {
    return null
  }

  if (creator.nametag !== undefined && creator.nametag !== null) {
    if (typeof creator.nametag !== 'string' || !isValidNametag(creator.nametag)) {
      return null
    }
  }

  let winners: number | undefined

  if (candidate.winners !== undefined && candidate.winners !== null) {
    if (
      typeof candidate.winners !== 'number' ||
      !Number.isInteger(candidate.winners) ||
      candidate.winners < 1 ||
      candidate.winners > LIMITS.maxWinners
    ) {
      return null
    }

    winners = candidate.winners
  }

  if (candidate.type === 'drop' && winners === undefined) {
    return null
  }

  const stake =
    candidate.type === 'attest'
      ? null
      : {
          coinId: (candidate.stake as TokenAmount).coinId,
          amount: (candidate.stake as TokenAmount).amount,
          symbol: (candidate.stake as TokenAmount).symbol,
          decimals: (candidate.stake as TokenAmount).decimals,
        }

  return {
    id: candidate.id,
    version,
    network: PACT_NETWORK_ID,
    type: candidate.type,
    template,
    title: candidate.title,
    condition: candidate.condition,
    stake,
    winners,
    expiresAt: candidate.expiresAt,
    createdAt: candidate.createdAt,
    creator: {
      chainPubkey: creator.chainPubkey,
      nametag: typeof creator.nametag === 'string' ? creator.nametag : undefined,
    },
    signedPayload: candidate.signedPayload,
    signature: candidate.signature,
    archived: candidate.archived === true,
    archivedAt: typeof candidate.archivedAt === 'string' ? candidate.archivedAt : undefined,
  }
}

/**
 * Full verification: the stored signed payload must re-derive byte-for-byte
 * from the card fields (using the card's own payload version), and the
 * signature must recover to the creator key.
 */
export function verifyCard(card: PactCard): boolean {
  const expectedPayload = buildSignedPayload(
    {
      id: card.id,
      type: card.type,
      title: card.title,
      condition: card.condition,
      stake: card.stake,
      template: card.template,
      winners: card.winners,
      expiresAt: card.expiresAt,
      createdAt: card.createdAt,
      creator: card.creator,
    },
    card.version,
  )

  if (expectedPayload !== card.signedPayload) {
    return false
  }

  return verifySignedMessage(card.signedPayload, card.signature, card.creator.chainPubkey)
}

/**
 * The public, shareable form of a card: signed fields only, never local state
 * (archived flags) or vault content. Used for share links and the Nostr feed.
 */
export function publicCard(card: PactCard) {
  return {
    id: card.id,
    version: card.version,
    network: card.network,
    type: card.type,
    template: card.template ?? null,
    title: card.title,
    condition: card.condition,
    stake: card.stake,
    winners: card.winners ?? null,
    expiresAt: card.expiresAt,
    createdAt: card.createdAt,
    creator: {
      chainPubkey: card.creator.chainPubkey,
      nametag: card.creator.nametag ?? null,
    },
    signedPayload: card.signedPayload,
    signature: card.signature,
  }
}

export function isCardExpired(card: PactCard, now = Date.now()): boolean {
  if (!card.expiresAt) {
    return false
  }

  return Date.parse(card.expiresAt) <= now
}

/** Human countdown: "3d 4h left", "2h 10m left", "closed", "open-ended". */
export function formatTimeLeft(card: PactCard, now = Date.now()): string {
  if (!card.expiresAt) {
    return 'open-ended'
  }

  const remaining = Date.parse(card.expiresAt) - now

  if (remaining <= 0) {
    return 'closed'
  }

  const minutes = Math.floor(remaining / 60_000)
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  const mins = minutes % 60

  if (days > 0) {
    return `${days}d ${hours}h left`
  }

  if (hours > 0) {
    return `${hours}h ${mins}m left`
  }

  return `${Math.max(mins, 1)}m left`
}

export function shortenKey(pubkey: string): string {
  if (pubkey.length <= 14) {
    return pubkey
  }

  return `${pubkey.slice(0, 6)}…${pubkey.slice(-6)}`
}

export function displayCreator(creator: PactCreator): string {
  if (creator.nametag) {
    return creator.nametag.startsWith('@') ? creator.nametag : `@${creator.nametag}`
  }

  return shortenKey(creator.chainPubkey)
}

/** Memo attached to Sphere sends so payments are attributable to a card. */
export function buildPactMemo(card: PactCard, kind: 'stake' | 'unlock' | 'reward'): string {
  return `pact:${card.type}:${kind}:${card.id}`
}

export type ParsedPactMemo = {
  type: PactType
  kind: 'stake' | 'unlock' | 'reward'
  pactId: string
}

export function parsePactMemo(memo: string): ParsedPactMemo | null {
  const match = /^pact:(drop|gate|vault):(stake|unlock|reward):([0-9a-f-]{36})$/.exec(memo)

  if (!match) {
    return null
  }

  return {
    type: match[1] as PactType,
    kind: match[2] as 'stake' | 'unlock' | 'reward',
    pactId: match[3],
  }
}
