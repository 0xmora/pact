/**
 * Unlock-payment reconciliation from the wallet's own transfer history.
 *
 * Auto-deliver used to react only to the live `transfer:incoming` event, so a
 * payment that landed while the creator's app was closed (or whose event was
 * missed) was never delivered. `sphere_getHistory` is the authoritative,
 * persistent record of transfers the wallet actually received — real payments
 * only, nothing forgeable — so scanning it lets us catch every paid unlock and
 * feed it into the same delivery pipeline the moment the creator reopens Pact.
 *
 * Only `RECEIVED` entries whose memo is `pact:vault:unlock:<id>` for a vault I
 * own become delivery-pending records. One record per (card, buyer): a buyer is
 * owed one code per card, and this keeps the live event and the history scan
 * from ever delivering to the same buyer twice.
 */
import { parsePactMemo } from './pact'
import type { IncomingRecord } from './types'

type QueryFn = <T = unknown>(method: string, params?: Record<string, unknown>) => Promise<T>

const MAX_HISTORY = 800

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** Stable per-buyer key so the same paid unlock is never counted twice. */
export function unlockKey(pactId: string, senderPubkey: string): string {
  return `unlock::${pactId}::${senderPubkey.toLowerCase()}`
}

/**
 * Scan the wallet's transfer history for paid unlocks of vaults I own.
 * `myVaultIds` must contain only vault cards whose creator is me.
 */
export async function collectUnlockPayments(
  query: QueryFn,
  myVaultIds: Set<string>,
): Promise<IncomingRecord[]> {
  if (myVaultIds.size === 0) {
    return []
  }

  const result = await query<unknown>('sphere_getHistory')

  // The RPC returns a bare array; tolerate a wrapped shape just in case.
  const entries: unknown[] = Array.isArray(result)
    ? result
    : isRecord(result) && Array.isArray(result.entries)
      ? result.entries
      : isRecord(result) && Array.isArray(result.history)
        ? result.history
        : []

  const byKey = new Map<string, IncomingRecord>()

  for (const entry of entries.slice(0, MAX_HISTORY)) {
    if (!isRecord(entry) || entry.type !== 'RECEIVED' || typeof entry.memo !== 'string') {
      continue
    }

    const memo = parsePactMemo(entry.memo)

    if (!memo || memo.kind !== 'unlock' || memo.type !== 'vault' || !myVaultIds.has(memo.pactId)) {
      continue
    }

    if (typeof entry.senderPubkey !== 'string' || entry.senderPubkey.length === 0) {
      continue
    }

    const key = unlockKey(memo.pactId, entry.senderPubkey)

    // Newest-first history: the first entry we see for a buyer is the latest.
    if (byKey.has(key)) {
      continue
    }

    const timestamp = typeof entry.timestamp === 'number' && entry.timestamp > 0 ? entry.timestamp : Date.now()

    byKey.set(key, {
      id: `hist:${key}`,
      pactId: memo.pactId,
      pactType: 'vault',
      senderPubkey: entry.senderPubkey,
      senderNametag:
        typeof entry.senderNametag === 'string' ? entry.senderNametag.slice(0, 40) : undefined,
      memo: entry.memo,
      receivedAt: new Date(timestamp).toISOString(),
      coinId: typeof entry.coinId === 'string' ? entry.coinId : undefined,
      amount: typeof entry.amount === 'string' && /^\d+$/.test(entry.amount) ? entry.amount : undefined,
    })
  }

  return [...byKey.values()]
}

/**
 * Merge freshly reconciled payments into the stored incoming list. Existing
 * records win, so a delivered payment keeps its `secretSentAt` and is never
 * re-delivered. Unlock payments are deduped per (card, buyer); every other
 * incoming kind (gate stakes, etc.) is kept as-is under its own id.
 */
export function mergeIncoming(
  existing: IncomingRecord[],
  reconciled: IncomingRecord[],
): IncomingRecord[] {
  const keyFor = (record: IncomingRecord): string => {
    const memo = parsePactMemo(record.memo)

    return memo && memo.kind === 'unlock'
      ? unlockKey(record.pactId, record.senderPubkey)
      : `id::${record.id}`
  }

  const byKey = new Map<string, IncomingRecord>()

  for (const record of existing) {
    byKey.set(keyFor(record), record)
  }

  for (const record of reconciled) {
    const key = keyFor(record)

    if (!byKey.has(key)) {
      byKey.set(key, record)
    }
  }

  return [...byKey.values()].sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt))
}
