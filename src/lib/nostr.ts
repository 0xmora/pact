/**
 * A tiny, dependency-free Nostr client — just enough for Pact's discovery feed.
 *
 * Nostr is the same transport Unicity uses to move token files between wallets.
 * Pact uses it as a public bulletin board: signed cards are published as events
 * and anyone can subscribe to the feed. Relays are dumb pipes — they can't forge
 * or tamper, because every Pact card carries its creator's secp256k1 Sphere
 * signature, which the client re-verifies before trusting anything (see feed.ts).
 *
 * The Nostr keypair here is transport-only. It signs the event envelope so relays
 * accept and can replace/delete it. It holds no funds and grants no authority —
 * losing it just means republishing under a new transport pubkey.
 */
import { schnorr } from '@noble/curves/secp256k1.js'
import { sha256 } from '@noble/hashes/sha2.js'

const SK_STORAGE_KEY = 'pact.nostr.sk.v1'

const MAX_EVENT_BYTES = 16_384
const MAX_CONTENT_BYTES = 12_288
const RECONNECT_BASE_MS = 1_500
const RECONNECT_MAX_MS = 30_000

export type NostrEvent = {
  id: string
  pubkey: string
  created_at: number
  kind: number
  tags: string[][]
  content: string
  sig: string
}

export type UnsignedEvent = Omit<NostrEvent, 'id' | 'pubkey' | 'sig'>

export type NostrFilter = {
  kinds?: number[]
  authors?: string[]
  '#t'?: string[]
  '#d'?: string[]
  limit?: number
  since?: number
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = ''

  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, '0')
  }

  return hex
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2)

  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  }

  return bytes
}

/** Load or create this device's transport keypair (32-byte secret, x-only pub). */
export function loadOrCreateKeypair(): { sk: Uint8Array; pk: string } {
  let hex = ''

  try {
    hex = window.localStorage.getItem(SK_STORAGE_KEY) ?? ''
  } catch {
    hex = ''
  }

  let sk: Uint8Array

  if (/^[0-9a-f]{64}$/.test(hex)) {
    sk = hexToBytes(hex)
  } else {
    sk = crypto.getRandomValues(new Uint8Array(32))

    try {
      window.localStorage.setItem(SK_STORAGE_KEY, bytesToHex(sk))
    } catch {
      // Non-persistent key still works for this session.
    }
  }

  return { sk, pk: bytesToHex(schnorr.getPublicKey(sk)) }
}

/** Canonical Nostr event id: sha256 of the serialized [0,pk,ts,kind,tags,content]. */
function computeEventId(event: {
  pubkey: string
  created_at: number
  kind: number
  tags: string[][]
  content: string
}): string {
  const serialized = JSON.stringify([
    0,
    event.pubkey,
    event.created_at,
    event.kind,
    event.tags,
    event.content,
  ])
  return bytesToHex(sha256(new TextEncoder().encode(serialized)))
}

export function signEvent(unsigned: UnsignedEvent, sk: Uint8Array): NostrEvent {
  const pubkey = bytesToHex(schnorr.getPublicKey(sk))
  const base = { ...unsigned, pubkey }
  const id = computeEventId(base)
  const sig = bytesToHex(schnorr.sign(hexToBytes(id), sk))
  return { ...base, id, sig }
}

/** Full verification: id recomputes and the schnorr signature checks out. */
export function verifyEvent(event: NostrEvent): boolean {
  if (
    typeof event.id !== 'string' ||
    typeof event.pubkey !== 'string' ||
    typeof event.sig !== 'string' ||
    !/^[0-9a-f]{64}$/.test(event.id) ||
    !/^[0-9a-f]{64}$/.test(event.pubkey) ||
    !/^[0-9a-f]{128}$/.test(event.sig) ||
    typeof event.content !== 'string' ||
    event.content.length > MAX_CONTENT_BYTES ||
    !Array.isArray(event.tags)
  ) {
    return false
  }

  if (computeEventId(event) !== event.id) {
    return false
  }

  try {
    return schnorr.verify(hexToBytes(event.sig), hexToBytes(event.id), hexToBytes(event.pubkey))
  } catch {
    return false
  }
}

export type RelayStatus = 'connecting' | 'live' | 'offline'

type Subscription = {
  id: string
  filters: NostrFilter[]
  onEvent: (event: NostrEvent) => void
}

/**
 * A small pool over several relays. Publishes to all, merges subscription
 * results, reconnects with backoff, and never throws into the UI.
 */
export class RelayPool {
  private readonly urls: string[]
  private sockets = new Map<string, WebSocket>()
  private backoff = new Map<string, number>()
  private timers = new Map<string, number>()
  private subscriptions = new Map<string, Subscription>()
  private seenEventIds = new Set<string>()
  private outbox: string[] = []
  private closed = false
  private statusListener: ((status: RelayStatus) => void) | null = null

  constructor(urls: string[]) {
    this.urls = urls
  }

  onStatus(listener: (status: RelayStatus) => void): void {
    this.statusListener = listener
    this.emitStatus()
  }

  connect(): void {
    this.closed = false

    for (const url of this.urls) {
      this.openSocket(url)
    }
  }

  private emitStatus(): void {
    if (!this.statusListener) {
      return
    }

    let anyOpen = false
    let anyConnecting = false

    for (const socket of this.sockets.values()) {
      if (socket.readyState === WebSocket.OPEN) {
        anyOpen = true
      } else if (socket.readyState === WebSocket.CONNECTING) {
        anyConnecting = true
      }
    }

    this.statusListener(anyOpen ? 'live' : anyConnecting ? 'connecting' : 'offline')
  }

  private openSocket(url: string): void {
    if (this.closed) {
      return
    }

    let socket: WebSocket

    try {
      socket = new WebSocket(url)
    } catch {
      this.scheduleReconnect(url)
      return
    }

    this.sockets.set(url, socket)
    this.emitStatus()

    socket.onopen = () => {
      this.backoff.set(url, 0)
      this.emitStatus()

      // (Re)send active subscriptions and flush the outbox.
      for (const sub of this.subscriptions.values()) {
        this.send(socket, ['REQ', sub.id, ...sub.filters])
      }

      for (const message of this.outbox) {
        try {
          socket.send(message)
        } catch {
          // Dropped sends retry on the next open.
        }
      }
    }

    socket.onmessage = (event) => {
      this.handleMessage(event.data)
    }

    socket.onerror = () => {
      try {
        socket.close()
      } catch {
        // ignore
      }
    }

    socket.onclose = () => {
      this.sockets.delete(url)
      this.emitStatus()
      this.scheduleReconnect(url)
    }
  }

  private scheduleReconnect(url: string): void {
    if (this.closed) {
      return
    }

    const previous = this.backoff.get(url) ?? 0
    const next = previous === 0 ? RECONNECT_BASE_MS : Math.min(previous * 2, RECONNECT_MAX_MS)
    this.backoff.set(url, next)

    const existing = this.timers.get(url)

    if (existing) {
      window.clearTimeout(existing)
    }

    const timer = window.setTimeout(() => this.openSocket(url), next)
    this.timers.set(url, timer)
  }

  private handleMessage(raw: unknown): void {
    if (typeof raw !== 'string' || raw.length > MAX_EVENT_BYTES) {
      return
    }

    let parsed: unknown

    try {
      parsed = JSON.parse(raw)
    } catch {
      return
    }

    if (!Array.isArray(parsed) || parsed[0] !== 'EVENT') {
      return
    }

    const subId = parsed[1]
    const event = parsed[2]

    if (typeof subId !== 'string' || typeof event !== 'object' || event === null) {
      return
    }

    const candidate = event as NostrEvent

    if (this.seenEventIds.has(candidate.id)) {
      return
    }

    if (!verifyEvent(candidate)) {
      return
    }

    this.seenEventIds.add(candidate.id)

    if (this.seenEventIds.size > 5_000) {
      // Keep the set bounded.
      this.seenEventIds = new Set([...this.seenEventIds].slice(-2_500))
    }

    const sub = this.subscriptions.get(subId)
    sub?.onEvent(candidate)
  }

  private send(socket: WebSocket, message: unknown[]): void {
    try {
      socket.send(JSON.stringify(message))
    } catch {
      // ignore
    }
  }

  subscribe(id: string, filters: NostrFilter[], onEvent: (event: NostrEvent) => void): void {
    this.subscriptions.set(id, { id, filters, onEvent })

    for (const socket of this.sockets.values()) {
      if (socket.readyState === WebSocket.OPEN) {
        this.send(socket, ['REQ', id, ...filters])
      }
    }
  }

  publish(event: NostrEvent): void {
    const message = JSON.stringify(['EVENT', event])

    if (message.length > MAX_EVENT_BYTES) {
      return
    }

    this.outbox.push(message)

    if (this.outbox.length > 200) {
      this.outbox = this.outbox.slice(-100)
    }

    for (const socket of this.sockets.values()) {
      if (socket.readyState === WebSocket.OPEN) {
        try {
          socket.send(message)
        } catch {
          // Retries on next open via the outbox.
        }
      }
    }
  }

  close(): void {
    this.closed = true

    for (const timer of this.timers.values()) {
      window.clearTimeout(timer)
    }

    this.timers.clear()

    for (const socket of this.sockets.values()) {
      try {
        socket.close()
      } catch {
        // ignore
      }
    }

    this.sockets.clear()
  }
}
