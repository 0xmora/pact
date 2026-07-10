/**
 * Local persistence. Everything read back from localStorage is treated as
 * untrusted input and re-validated field by field. Vault secrets live in a
 * separate creator-only store and are never mixed into cards or share links.
 */
import type {
  AttestRecord,
  ClaimRecord,
  IncomingRecord,
  PactAction,
  PactCard,
  VaultContent,
  VaultSlot,
} from './types'
import { isPactType, parsePactCard } from './pact'
import { parseDrawRecord, type DrawRecord } from './draw'
import { parseAttestRecord, MAX_ATTESTATIONS } from './attest'
import { parseClaimRecord, MAX_CLAIMS } from './claims'

const CARDS_KEY = 'pact.cards.v2'
const ACTIONS_KEY = 'pact.actions.v2'
const SECRETS_KEY = 'pact.secrets.v2'
const INCOMING_KEY = 'pact.incoming.v2'
const DRAWS_KEY = 'pact.draws.v2'
const ATTESTS_KEY = 'pact.attests.v2'
const CLAIMS_KEY = 'pact.claims.v2'
const AUTODELIVER_KEY = 'pact.autodeliver.v1'

const MAX_SLOTS = 200
const MAX_SLOT_CODE = 120

const MAX_CARDS = 400
const MAX_ACTIONS = 1000
const MAX_INCOMING = 500

function readJson(key: string): unknown {
  if (typeof window === 'undefined') {
    return null
  }

  const raw = window.localStorage.getItem(key)

  if (!raw) {
    return null
  }

  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Quota exceeded or storage disabled — the in-memory state stays correct.
  }
}

export function loadCards(): PactCard[] {
  const parsed = readJson(CARDS_KEY)

  if (!Array.isArray(parsed)) {
    return []
  }

  return parsed
    .map((entry) => parsePactCard(entry))
    .filter((card): card is PactCard => card !== null)
    .slice(0, MAX_CARDS)
}

export function saveCards(cards: PactCard[]): void {
  writeJson(CARDS_KEY, cards.slice(0, MAX_CARDS))
}

const ACTION_KINDS = [
  'proof_sent',
  'stake_sent',
  'unlock_paid',
  'reward_sent',
  'refund_sent',
  'secret_sent',
  'attested',
]

function parseAction(value: unknown): PactAction | null {
  if (typeof value !== 'object' || value === null) {
    return null
  }

  const candidate = value as Record<string, unknown>

  if (
    typeof candidate.id !== 'string' ||
    typeof candidate.pactId !== 'string' ||
    !isPactType(candidate.pactType) ||
    typeof candidate.kind !== 'string' ||
    !ACTION_KINDS.includes(candidate.kind) ||
    typeof candidate.createdAt !== 'string'
  ) {
    return null
  }

  const amount = candidate.amount as Record<string, unknown> | undefined
  const validAmount =
    typeof amount === 'object' &&
    amount !== null &&
    typeof amount.coinId === 'string' &&
    typeof amount.amount === 'string' &&
    typeof amount.symbol === 'string' &&
    typeof amount.decimals === 'number'

  return {
    id: candidate.id,
    pactId: candidate.pactId,
    pactType: candidate.pactType,
    kind: candidate.kind as PactAction['kind'],
    createdAt: candidate.createdAt,
    actorPubkey: typeof candidate.actorPubkey === 'string' ? candidate.actorPubkey : undefined,
    actorNametag: typeof candidate.actorNametag === 'string' ? candidate.actorNametag : undefined,
    text: typeof candidate.text === 'string' ? candidate.text.slice(0, 2000) : undefined,
    counterparty:
      typeof candidate.counterparty === 'string' ? candidate.counterparty : undefined,
    amount: validAmount
      ? {
          coinId: amount.coinId as string,
          amount: amount.amount as string,
          symbol: amount.symbol as string,
          decimals: amount.decimals as number,
        }
      : undefined,
    transferRef:
      typeof candidate.transferRef === 'string' ? candidate.transferRef.slice(0, 200) : undefined,
  }
}

export function loadActions(): PactAction[] {
  const parsed = readJson(ACTIONS_KEY)

  if (!Array.isArray(parsed)) {
    return []
  }

  return parsed
    .map((entry) => parseAction(entry))
    .filter((action): action is PactAction => action !== null)
    .slice(0, MAX_ACTIONS)
}

export function saveActions(actions: PactAction[]): void {
  writeJson(ACTIONS_KEY, actions.slice(0, MAX_ACTIONS))
}

function parseVaultSlot(value: unknown): VaultSlot | null {
  if (typeof value !== 'object' || value === null) {
    return null
  }

  const candidate = value as Record<string, unknown>

  if (
    typeof candidate.code !== 'string' ||
    candidate.code.length === 0 ||
    candidate.code.length > MAX_SLOT_CODE
  ) {
    return null
  }

  return {
    code: candidate.code,
    deliveredTo:
      typeof candidate.deliveredTo === 'string'
        ? candidate.deliveredTo.slice(0, 70)
        : undefined,
    deliveredAt:
      typeof candidate.deliveredAt === 'string' ? candidate.deliveredAt : undefined,
  }
}

function parseVaultContent(value: unknown): VaultContent | null {
  // Legacy shape: a plain string (pre-slots releases).
  if (typeof value === 'string' && value.length > 0 && value.length <= 4000) {
    return { kind: 'single', content: value }
  }

  if (typeof value !== 'object' || value === null) {
    return null
  }

  const candidate = value as Record<string, unknown>

  if (candidate.kind === 'single' && typeof candidate.content === 'string') {
    if (candidate.content.length === 0 || candidate.content.length > 4000) {
      return null
    }

    return { kind: 'single', content: candidate.content }
  }

  if (candidate.kind === 'slots' && Array.isArray(candidate.items)) {
    const items = candidate.items
      .slice(0, MAX_SLOTS)
      .map((item) => parseVaultSlot(item))
      .filter((item): item is VaultSlot => item !== null)

    if (items.length === 0) {
      return null
    }

    return { kind: 'slots', items }
  }

  return null
}

/** Vault content, keyed by card id. Creator-local only. */
export function loadSecrets(): Record<string, VaultContent> {
  const parsed = readJson(SECRETS_KEY)

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return {}
  }

  const secrets: Record<string, VaultContent> = {}

  for (const [key, value] of Object.entries(parsed)) {
    const content = parseVaultContent(value)

    if (content) {
      secrets[key] = content
    }
  }

  return secrets
}

export function saveSecrets(secrets: Record<string, VaultContent>): void {
  writeJson(SECRETS_KEY, secrets)
}

/** Claims (content this user received). Survives card deletion by design. */
export function loadClaims(): ClaimRecord[] {
  const parsed = readJson(CLAIMS_KEY)

  if (!Array.isArray(parsed)) {
    return []
  }

  return parsed
    .map((entry) => parseClaimRecord(entry))
    .filter((claim): claim is ClaimRecord => claim !== null)
    .slice(0, MAX_CLAIMS)
}

export function saveClaims(claims: ClaimRecord[]): void {
  writeJson(CLAIMS_KEY, claims.slice(0, MAX_CLAIMS))
}

/** Per-card "deliver codes automatically on payment" preference (creator-local). */
export function loadAutoDeliver(): Record<string, boolean> {
  const parsed = readJson(AUTODELIVER_KEY)

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return {}
  }

  const map: Record<string, boolean> = {}

  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value === 'boolean') {
      map[key] = value
    }
  }

  return map
}

export function saveAutoDeliver(map: Record<string, boolean>): void {
  writeJson(AUTODELIVER_KEY, map)
}

function parseIncoming(value: unknown): IncomingRecord | null {
  if (typeof value !== 'object' || value === null) {
    return null
  }

  const candidate = value as Record<string, unknown>

  if (
    typeof candidate.id !== 'string' ||
    typeof candidate.pactId !== 'string' ||
    !isPactType(candidate.pactType) ||
    typeof candidate.senderPubkey !== 'string' ||
    candidate.senderPubkey.length > 70 ||
    typeof candidate.memo !== 'string' ||
    typeof candidate.receivedAt !== 'string'
  ) {
    return null
  }

  return {
    id: candidate.id,
    pactId: candidate.pactId,
    pactType: candidate.pactType,
    senderPubkey: candidate.senderPubkey,
    senderNametag:
      typeof candidate.senderNametag === 'string'
        ? candidate.senderNametag.slice(0, 40)
        : undefined,
    memo: candidate.memo.slice(0, 200),
    receivedAt: candidate.receivedAt,
    coinId:
      typeof candidate.coinId === 'string' ? candidate.coinId.slice(0, 80) : undefined,
    amount:
      typeof candidate.amount === 'string' && /^\d+$/.test(candidate.amount)
        ? candidate.amount
        : undefined,
    secretSentAt:
      typeof candidate.secretSentAt === 'string' ? candidate.secretSentAt : undefined,
  }
}

export function loadIncoming(): IncomingRecord[] {
  const parsed = readJson(INCOMING_KEY)

  if (!Array.isArray(parsed)) {
    return []
  }

  return parsed
    .map((entry) => parseIncoming(entry))
    .filter((record): record is IncomingRecord => record !== null)
    .slice(0, MAX_INCOMING)
}

export function saveIncoming(records: IncomingRecord[]): void {
  writeJson(INCOMING_KEY, records.slice(0, MAX_INCOMING))
}

/** Draw records, keyed by card id. Creator-local. */
export function loadDraws(): Record<string, DrawRecord> {
  const parsed = readJson(DRAWS_KEY)

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return {}
  }

  const draws: Record<string, DrawRecord> = {}

  for (const [key, value] of Object.entries(parsed)) {
    const record = parseDrawRecord(value)

    if (record && record.pactId === key) {
      draws[key] = record
    }
  }

  return draws
}

export function saveDraws(draws: Record<string, DrawRecord>): void {
  writeJson(DRAWS_KEY, draws)
}

/** Verified co-signatures, keyed by card id. Creator-local. */
export function loadAttests(): Record<string, AttestRecord[]> {
  const parsed = readJson(ATTESTS_KEY)

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return {}
  }

  const attests: Record<string, AttestRecord[]> = {}

  for (const [key, value] of Object.entries(parsed)) {
    if (!Array.isArray(value)) {
      continue
    }

    const records = value
      .map((entry) => parseAttestRecord(entry))
      .filter((record): record is AttestRecord => record !== null && record.pactId === key)
      .slice(0, MAX_ATTESTATIONS)

    if (records.length > 0) {
      attests[key] = records
    }
  }

  return attests
}

export function saveAttests(attests: Record<string, AttestRecord[]>): void {
  writeJson(ATTESTS_KEY, attests)
}
