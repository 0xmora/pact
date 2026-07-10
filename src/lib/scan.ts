/**
 * Shared, fault-tolerant Sphere inbox walker.
 *
 * Claims, attestations, and draw entrants all scan the same way: list
 * conversations, then page each peer's messages. A creator with many buyers
 * fires hundreds of queries, and Sphere Connect rate-limits a session at
 * ~20 requests/second, so a naive sequential scan gets throttled mid-way and
 * used to abort the whole sync with an error. This walker fixes that at the
 * root for every scanner:
 *
 *  - queries are spaced out (~11/s) through one app-wide queue, staying well
 *    under the session limit even when two scans overlap;
 *  - a failed query is retried once after a pause; a peer that still fails is
 *    skipped instead of killing the scan;
 *  - a time budget returns partial results instead of running forever — the
 *    periodic auto-sync picks up whatever a partial pass missed.
 */

export type QueryFn = <T = unknown>(method: string, params?: Record<string, unknown>) => Promise<T>

export type InboxPeer = { pubkey: string; nametag?: string }
export type InboxMessage = { content: string; senderPubkey: string; timestamp: number }

const THROTTLE_MS = 90
const RETRY_DELAY_MS = 600
const BUDGET_MS = 20_000
const MAX_CONVERSATIONS = 300
const MAX_PAGES_PER_PEER = 12
const PAGE_SIZE = 50

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// One queue for the whole app: concurrent scans interleave politely instead
// of both hammering the same rate-limited session.
let queryChain: Promise<unknown> = Promise.resolve()
let lastQueryAt = 0

/** Throttled query with one retry. Rejects only when both attempts fail. */
export function politeQuery<T = unknown>(
  query: QueryFn,
  method: string,
  params?: Record<string, unknown>,
): Promise<T> {
  const run = async (): Promise<T> => {
    const wait = lastQueryAt + THROTTLE_MS - Date.now()

    if (wait > 0) {
      await sleep(wait)
    }

    lastQueryAt = Date.now()

    try {
      return await query<T>(method, params)
    } catch {
      await sleep(RETRY_DELAY_MS)
      lastQueryAt = Date.now()
      return await query<T>(method, params)
    }
  }

  const result = queryChain.then(run, run)
  queryChain = result.then(
    () => undefined,
    () => undefined,
  )
  return result
}

export type ScanHandlers = {
  /** Called for every well-formed message a peer sent to me. */
  onMessage: (peer: InboxPeer, message: InboxMessage) => void
  /** Stop paging THIS peer once the page's oldest timestamp is this old. */
  stopPeerBefore?: number
  /** Stop the whole scan early (e.g. enough results collected). */
  shouldStop?: () => boolean
}

export type ScanResult = {
  /** False when the time budget ran out or peers had to be skipped. */
  complete: boolean
}

/**
 * Walk the inbox, invoking `onMessage` for each message sent BY a peer to me.
 * Throws only when the conversation list itself cannot be fetched (a real
 * connection problem); individual peer failures are skipped.
 */
export async function scanInbox(query: QueryFn, handlers: ScanHandlers): Promise<ScanResult> {
  const startedAt = Date.now()
  const conversationsResult = await politeQuery<unknown>(query, 'sphere_getConversations')

  if (!Array.isArray(conversationsResult)) {
    return { complete: true }
  }

  let complete = true
  const conversations = conversationsResult.slice(0, MAX_CONVERSATIONS)

  for (const conversation of conversations) {
    if (!isRecord(conversation) || typeof conversation.peerPubkey !== 'string') {
      continue
    }

    if (handlers.shouldStop?.()) {
      break
    }

    if (Date.now() - startedAt > BUDGET_MS) {
      complete = false
      break
    }

    const peer: InboxPeer = {
      pubkey: conversation.peerPubkey,
      nametag:
        typeof conversation.peerNametag === 'string'
          ? conversation.peerNametag.slice(0, 40)
          : undefined,
    }

    let before: number | undefined

    for (let page = 0; page < MAX_PAGES_PER_PEER; page += 1) {
      if (Date.now() - startedAt > BUDGET_MS) {
        complete = false
        break
      }

      let pageResult: unknown

      try {
        pageResult = await politeQuery<unknown>(query, 'sphere_getMessages', {
          peerPubkey: peer.pubkey,
          limit: PAGE_SIZE,
          ...(before !== undefined ? { before } : {}),
        })
      } catch {
        // This peer is misbehaving right now — move on, keep the rest.
        complete = false
        break
      }

      if (!isRecord(pageResult) || !Array.isArray(pageResult.messages)) {
        break
      }

      for (const message of pageResult.messages) {
        if (!isRecord(message)) {
          continue
        }

        const content = typeof message.content === 'string' ? message.content : ''
        const sender = typeof message.senderPubkey === 'string' ? message.senderPubkey : ''
        const timestamp = typeof message.timestamp === 'number' ? message.timestamp : 0

        // Only messages the PEER sent to me matter to any scanner.
        if (sender !== peer.pubkey) {
          continue
        }

        handlers.onMessage(peer, { content, senderPubkey: sender, timestamp })
      }

      const hasMore = pageResult.hasMore === true
      const oldest =
        typeof pageResult.oldestTimestamp === 'number' ? pageResult.oldestTimestamp : null

      if (!hasMore || oldest === null) {
        break
      }

      if (handlers.stopPeerBefore !== undefined && oldest < handlers.stopPeerBefore) {
        break
      }

      before = oldest
    }
  }

  return { complete }
}
