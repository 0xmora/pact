/**
 * Code-first classification of Sphere Connect failures.
 *
 * Connect 2.1 deprecates matching on error text: wallet messages change
 * between releases, numeric codes do not. Every wallet-facing flow funnels
 * its rejections through here, so one table decides what the user is told
 * and — critically — whether retrying is safe at all.
 *
 * `instanceof ConnectError` is deliberately never used: a bundled second copy
 * of the SDK would break it silently. The numeric `code` is the contract.
 */
import { ConnectError, ERROR_CODES } from '@unicitylabs/sphere-sdk/connect'

/** The numeric Connect error code carried by a rejection, when it has one. */
export function sphereErrorCode(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) {
    return undefined
  }

  const code = (error as { code?: unknown }).code

  return typeof code === 'number' ? code : undefined
}

/**
 * The wallet is locked and the session is still alive (4009). The dApp stays
 * connected and the request becomes valid again after `wallet:unlocked` — so
 * this is the one refusal that is genuinely safe to retry.
 */
export function isWalletLockedError(error: unknown): boolean {
  return sphereErrorCode(error) === ERROR_CODES.WALLET_LOCKED
}

/**
 * The intent reached the wallet and the answer was lost (4201): a host
 * deadline fired, or the wallet locked mid-confirmation. The action MAY have
 * executed. Never re-send a payment on this — reconcile against wallet
 * history first, then let the user decide.
 */
export function isOutcomeUnknownError(error: unknown): boolean {
  return sphereErrorCode(error) === ERROR_CODES.INTENT_OUTCOME_UNKNOWN
}

/** The user declined the request in the wallet, and nothing happened. */
export function isUserRejectedError(error: unknown): boolean {
  const code = sphereErrorCode(error)

  if (code === ERROR_CODES.INTENT_CANCELLED || code === ERROR_CODES.USER_REJECTED) {
    return true
  }

  // Pre-2.1 wallets rejected without a usable code on some paths.
  const message = error instanceof Error ? error.message.toLowerCase() : ''

  return (
    code === undefined &&
    (message.includes('reject') || message.includes('cancel') || message.includes('denied'))
  )
}

/** Pact's own "no live connection" rejection, coded so it classifies like the rest. */
export function notConnectedError(): ConnectError {
  return new ConnectError('Not connected', ERROR_CODES.NOT_CONNECTED)
}

/**
 * One sentence a user can act on. Ordered by how much the wording matters:
 * an unknown outcome must never read as "try again", because trying again is
 * exactly how a paid-twice order happens.
 */
export function friendlyIntentError(error: unknown): string {
  const code = sphereErrorCode(error)

  switch (code) {
    case ERROR_CODES.INTENT_OUTCOME_UNKNOWN:
      return 'Sphere lost track of this request and it may already have gone through. Check your Sphere history before trying again.'
    case ERROR_CODES.WALLET_LOCKED:
      return 'Sphere is locked. Unlock your wallet and try again.'
    case ERROR_CODES.NOT_CONNECTED:
      return 'Connect Sphere first.'
    case ERROR_CODES.SESSION_EXPIRED:
      return 'The Sphere session expired. Reconnect and try again.'
    case ERROR_CODES.INSUFFICIENT_BALANCE:
      return 'Not enough balance for this send.'
    case ERROR_CODES.INVALID_RECIPIENT:
      return 'The recipient could not be resolved.'
    case ERROR_CODES.TRANSFER_FAILED:
      return 'Sphere could not complete the transfer. Nothing was sent.'
    case ERROR_CODES.INCOMPATIBLE_NETWORK:
      return 'Sphere is on a different network. Switch to testnet2 and try again.'
    case ERROR_CODES.PERMISSION_DENIED:
      return 'Sphere did not grant Pact permission for that action.'
    case ERROR_CODES.RATE_LIMITED:
      return 'Too many requests to Sphere. Wait a moment and try again.'
    case ERROR_CODES.INTENT_CANCELLED:
      return 'The request was not approved in Sphere.'
    default:
      break
  }

  if (isUserRejectedError(error)) {
    return 'The request was not approved in Sphere.'
  }

  return 'Sphere did not complete the request. Try again.'
}
