/**
 * Pure helpers for delivering vault content — shared by the detail modal
 * (manual "Deliver") and the App-level auto-delivery on payment.
 *
 * "Delivering" means picking what a buyer should receive next: for a single
 * secret it's always the same content; for a slot vault it's the next code
 * that hasn't gone out yet. Codes never leave the creator's device except as
 * the DM they choose (or auto-choose) to send.
 */
import type { VaultContent } from './types'

export type Deliverable = {
  content: string
  /** Index of the slot consumed, or null for single-content vaults. */
  slotIndex: number | null
}

/** The next thing to deliver, or null when there's nothing left / no secret. */
export function nextDeliverable(secret: VaultContent | null): Deliverable | null {
  if (!secret) {
    return null
  }

  if (secret.kind === 'single') {
    return { content: secret.content, slotIndex: null }
  }

  const index = secret.items.findIndex((slot) => !slot.deliveredTo)

  if (index === -1) {
    return null
  }

  return { content: secret.items[index].code, slotIndex: index }
}

/** Codes still available in a slot vault (0 for single-content or missing). */
export function slotsLeft(secret: VaultContent | null): number {
  if (!secret || secret.kind !== 'slots') {
    return 0
  }

  return secret.items.filter((slot) => !slot.deliveredTo).length
}
