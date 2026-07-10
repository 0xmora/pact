/**
 * Attestations — the Unicity-native mechanic with no tokens at all.
 *
 * A co-signer's wallet signs a canonical payload bound to the exact card
 * (via SHA-256 of the card's signed payload), and the signature travels to
 * the creator as a plain Sphere DM. The creator's app then verifies every
 * received signature locally — recover the key, compare, done. No indexer,
 * no contract, no trusted third party: the same "verify it yourself" model
 * Unicity uses for cash, applied to statements.
 */
import { sha256 } from '@noble/hashes/sha2.js'
import type { AttestRecord, PactCard } from './types'
import { scanInbox, type QueryFn } from './scan'
import { verifySignedMessage } from './verify'

const ATTEST_DM_PREFIX = 'Pact attestation'
export const MAX_ATTESTATIONS = 1000

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = ''

  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, '0')
  }

  return hex
}

/** SHA-256 of the card's signed payload — binds a co-signature to one card. */
export function statementHash(card: PactCard): string {
  return bytesToHex(sha256(new TextEncoder().encode(card.signedPayload)))
}

/** Canonical payload a co-signer's wallet signs. Field order is fixed. */
export function buildAttestPayload(
  card: PactCard,
  signerPubkey: string,
  signedAt: string,
): string {
  return JSON.stringify({
    app: 'pact',
    version: '2',
    action: 'attest',
    pactId: card.id,
    statementHash: statementHash(card),
    signer: signerPubkey,
    signedAt,
  })
}

/** DM body that carries a co-signature to the creator. */
export function buildAttestDm(
  card: PactCard,
  signerPubkey: string,
  signedAt: string,
  signature: string,
): string {
  return [
    `${ATTEST_DM_PREFIX}: "${card.title}"`,
    `Pact ID: ${card.id}`,
    `Signer: ${signerPubkey}`,
    `Signed at: ${signedAt}`,
    `Signature: ${signature}`,
  ].join('\n')
}

type ParsedAttestDm = {
  signerPubkey: string
  signedAt: string
  signature: string
}

function parseAttestDm(content: string, pactId: string): ParsedAttestDm | null {
  if (!content.startsWith(ATTEST_DM_PREFIX) || !content.includes(`Pact ID: ${pactId}`)) {
    return null
  }

  const signer = /^Signer: (0[23][0-9a-f]{64})$/m.exec(content)
  const signedAt = /^Signed at: (\d{4}-\d{2}-\d{2}T[\d:.]+Z)$/m.exec(content)
  const signature = /^Signature: ([0-9a-f]{130})$/m.exec(content)

  if (!signer || !signedAt || !signature) {
    return null
  }

  return {
    signerPubkey: signer[1],
    signedAt: signedAt[1],
    signature: signature[1],
  }
}

/**
 * Scan the creator's Sphere inbox for co-signatures on this card and verify
 * each one cryptographically. Only signatures that recover to their claimed
 * signer key are returned. Deduped by signer, earliest signature wins.
 */
export async function collectAttestations(
  query: QueryFn,
  card: PactCard,
): Promise<AttestRecord[]> {
  const openedAt = Date.parse(card.createdAt)
  const closedAt = card.expiresAt ? Date.parse(card.expiresAt) : Number.POSITIVE_INFINITY
  const verified = new Map<string, AttestRecord>()

  await scanInbox(query, {
    stopPeerBefore: openedAt,
    shouldStop: () => verified.size >= MAX_ATTESTATIONS,
    onMessage: (peer, message) => {
      const parsed = parseAttestDm(message.content, card.id)

      if (!parsed) {
        return
      }

      const signedTime = Date.parse(parsed.signedAt)

      if (!Number.isFinite(signedTime) || signedTime < openedAt || signedTime > closedAt) {
        return
      }

      const payload = buildAttestPayload(card, parsed.signerPubkey, parsed.signedAt)

      if (!verifySignedMessage(payload, parsed.signature, parsed.signerPubkey)) {
        return
      }

      const existing = verified.get(parsed.signerPubkey)

      if (!existing || Date.parse(existing.signedAt) > signedTime) {
        verified.set(parsed.signerPubkey, {
          pactId: card.id,
          signerPubkey: parsed.signerPubkey,
          signerNametag: peer.nametag,
          signedAt: parsed.signedAt,
          signature: parsed.signature,
          verifiedAt: new Date().toISOString(),
        })
      }
    },
  })

  return [...verified.values()].sort(
    (a, b) => Date.parse(a.signedAt) - Date.parse(b.signedAt),
  )
}

/** Structural validation for attest records read from localStorage. */
export function parseAttestRecord(value: unknown): AttestRecord | null {
  if (!isRecord(value)) {
    return null
  }

  if (
    typeof value.pactId !== 'string' ||
    typeof value.signerPubkey !== 'string' ||
    !/^0[23][0-9a-f]{64}$/.test(value.signerPubkey) ||
    typeof value.signedAt !== 'string' ||
    typeof value.signature !== 'string' ||
    !/^[0-9a-f]{130}$/.test(value.signature) ||
    typeof value.verifiedAt !== 'string'
  ) {
    return null
  }

  return {
    pactId: value.pactId,
    signerPubkey: value.signerPubkey,
    signerNametag:
      typeof value.signerNametag === 'string' ? value.signerNametag.slice(0, 40) : undefined,
    signedAt: value.signedAt,
    signature: value.signature,
    verifiedAt: value.verifiedAt,
  }
}
