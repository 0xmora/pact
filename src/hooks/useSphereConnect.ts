import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  SPHERE_NETWORKS,
  WALLET_EVENTS,
  type PermissionScope,
  type PublicIdentity,
} from '@unicitylabs/sphere-sdk/connect'
import {
  autoConnect,
  detectTransport,
  type AutoConnectResult,
  type DetectedTransport,
} from '@unicitylabs/sphere-sdk/connect/browser'
import type { WalletAsset } from '../lib/types'

const WALLET_URL = 'https://sphere.unicity.network'
const SESSION_STORAGE_KEY = 'pact.sphere.session.v1'
const USER_CONNECT_TIMEOUT_MS = 20_000
const USER_CONNECT_TIMEOUT_MESSAGE =
  'Sphere did not respond. If you are testing locally, use the Sphere extension or open Pact through Sphere Preview on HTTPS.'
const LOCAL_POPUP_ERROR_MESSAGE =
  'Local popup connection failed. Use the Sphere extension, or deploy to HTTPS and open Pact through Sphere Preview.'

/**
 * Least-privilege permission set. Pact reads identity, balances, and the
 * user's own inbox (to collect Drop entrants for the fair draw), resolves
 * peers, subscribes to incoming transfers, and asks the wallet to approve
 * sends, DMs, and message signatures. Nothing else is requested.
 */
const permissions: PermissionScope[] = [
  'identity:read',
  'balance:read',
  'dm:read',
  'events:subscribe',
  'resolve:peer',
  'transfer:request',
  'dm:request',
  'sign:request',
]

export type PendingIntentKind = 'sign' | 'send' | 'dm' | null

type SphereConnectionError = {
  message: string
}

type IdentityChangeEvent = {
  identity?: PublicIdentity
}

type ErrorContext = {
  isLocalPopup: boolean
  didTimeout: boolean
}

export type ResolvedPeer = {
  chainPubkey: string
  nametag?: string
}

export type IncomingTransferEvent = {
  senderPubkey: string
  senderNametag?: string
  memo?: string
  /** Coin and total base-unit amount received, summed across the transfer's
   *  tokens, so the app can confirm a paid unlock covers the vault price. */
  coinId?: string
  amount?: string
}

export type SignMessageResult = {
  signature: string
  publicKey: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isPublicIdentity(value: unknown): value is PublicIdentity {
  return (
    isRecord(value) &&
    typeof value.chainPubkey === 'string' &&
    (value.directAddress === undefined || typeof value.directAddress === 'string') &&
    (value.nametag === undefined || typeof value.nametag === 'string')
  )
}

function isLocalHostname(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1'
}

function parseWalletAssets(result: unknown): WalletAsset[] {
  if (!Array.isArray(result)) {
    return []
  }

  const assets: WalletAsset[] = []

  for (const entry of result) {
    if (!isRecord(entry)) {
      continue
    }

    if (
      typeof entry.coinId === 'string' &&
      /^[0-9a-f]{64}$/.test(entry.coinId) &&
      typeof entry.symbol === 'string' &&
      typeof entry.decimals === 'number' &&
      Number.isInteger(entry.decimals) &&
      entry.decimals >= 0 &&
      entry.decimals <= 18 &&
      typeof entry.totalAmount === 'string' &&
      /^\d+$/.test(entry.totalAmount)
    ) {
      assets.push({
        coinId: entry.coinId,
        symbol: entry.symbol.slice(0, 16),
        name: typeof entry.name === 'string' ? entry.name.slice(0, 48) : entry.symbol,
        decimals: entry.decimals,
        iconUrl:
          typeof entry.iconUrl === 'string' && /^https:\/\//.test(entry.iconUrl)
            ? entry.iconUrl
            : undefined,
        totalAmount: entry.totalAmount,
        fiatValueUsd:
          typeof entry.fiatValueUsd === 'number' && Number.isFinite(entry.fiatValueUsd)
            ? entry.fiatValueUsd
            : undefined,
        priceUsd:
          typeof entry.priceUsd === 'number' && Number.isFinite(entry.priceUsd)
            ? entry.priceUsd
            : undefined,
      })
    }
  }

  return assets
}

function parseIncomingTransfer(data: unknown): IncomingTransferEvent | null {
  if (!isRecord(data)) {
    return null
  }

  if (typeof data.senderPubkey !== 'string') {
    return null
  }

  // Sum the transfer's tokens for a single coin so the amount can be checked
  // against the vault price. Mixed-coin transfers are left unsummed (rare, and
  // an unlock is always a single-coin payment).
  let coinId: string | undefined
  let total = 0n
  let mixed = false

  if (Array.isArray(data.tokens)) {
    for (const token of data.tokens) {
      if (!isRecord(token) || typeof token.coinId !== 'string' || typeof token.amount !== 'string') {
        continue
      }

      if (!/^\d+$/.test(token.amount)) {
        continue
      }

      if (coinId === undefined) {
        coinId = token.coinId
      } else if (coinId !== token.coinId) {
        mixed = true
        break
      }

      total += BigInt(token.amount)
    }
  }

  return {
    senderPubkey: data.senderPubkey,
    senderNametag: typeof data.senderNametag === 'string' ? data.senderNametag : undefined,
    memo: typeof data.memo === 'string' ? data.memo : undefined,
    coinId: mixed ? undefined : coinId,
    amount: mixed || coinId === undefined ? undefined : total.toString(),
  }
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timeoutId = window.setTimeout(() => {
      reject(new Error(USER_CONNECT_TIMEOUT_MESSAGE))
    }, timeoutMs)

    promise
      .then(resolve)
      .catch(reject)
      .finally(() => window.clearTimeout(timeoutId))
  })
}

function getErrorMessage(error: unknown, silent: boolean, context: ErrorContext): string {
  if (silent) {
    return ''
  }

  if (context.isLocalPopup) {
    return LOCAL_POPUP_ERROR_MESSAGE
  }

  if (context.didTimeout) {
    return USER_CONNECT_TIMEOUT_MESSAGE
  }

  const message =
    error instanceof Error
      ? error.message
      : isRecord(error) && typeof error.message === 'string'
        ? error.message
        : ''

  const lowerMessage = message.toLowerCase()

  if (lowerMessage.includes('popup') && lowerMessage.includes('blocked')) {
    return 'Sphere popup was blocked. Allow popups for this site and try again.'
  }

  if (
    lowerMessage.includes('rejected') ||
    lowerMessage.includes('denied') ||
    lowerMessage.includes('cancelled') ||
    lowerMessage.includes('canceled')
  ) {
    return 'Sphere connection was not approved.'
  }

  if (lowerMessage.includes('network')) {
    return 'Sphere is on a different network. Switch to testnet2 and try again.'
  }

  if (
    lowerMessage.includes('timeout') ||
    lowerMessage.includes('respond') ||
    lowerMessage.includes('host ready') ||
    lowerMessage.includes('closed before connecting') ||
    lowerMessage.includes('403') ||
    lowerMessage.includes('cloudfront')
  ) {
    return USER_CONNECT_TIMEOUT_MESSAGE
  }

  return 'Could not connect to Sphere. Try again when your wallet is ready.'
}

function getSessionId(): string | undefined {
  const sessionId = window.localStorage.getItem(SESSION_STORAGE_KEY)
  return sessionId ?? undefined
}

export function useSphereConnect(onIncomingTransfer?: (event: IncomingTransferEvent) => void) {
  const [connection, setConnection] = useState<AutoConnectResult | null>(null)
  const [identity, setIdentity] = useState<PublicIdentity | null>(null)
  const [transport, setTransport] = useState<DetectedTransport | null>(null)
  const [assets, setAssets] = useState<WalletAsset[]>([])
  const [isConnecting, setIsConnecting] = useState(false)
  const [isAutoConnecting, setIsAutoConnecting] = useState(false)
  const [pendingIntent, setPendingIntent] = useState<PendingIntentKind>(null)
  const [error, setError] = useState<SphereConnectionError | null>(null)
  const connectionRef = useRef<AutoConnectResult | null>(null)
  const incomingHandlerRef = useRef(onIncomingTransfer)
  incomingHandlerRef.current = onIncomingTransfer

  const connectConfig = useMemo(
    () => ({
      dapp: {
        name: 'Pact',
        description: 'Signed conditional cards for any Web3 action, settled on Unicity.',
        url: window.location.origin,
      },
      walletUrl: WALLET_URL,
      network: SPHERE_NETWORKS.testnet2,
      permissions,
    }),
    [],
  )

  const clearConnectionState = useCallback(() => {
    connectionRef.current = null
    setConnection(null)
    setIdentity(null)
    setTransport(null)
    setAssets([])
    window.localStorage.removeItem(SESSION_STORAGE_KEY)
  }, [])

  const refreshAssets = useCallback(async () => {
    const activeConnection = connectionRef.current

    if (!activeConnection || !activeConnection.client.isConnected) {
      return
    }

    try {
      const result = await activeConnection.client.query<unknown>('sphere_getAssets')
      setAssets(parseWalletAssets(result))
    } catch {
      // Balance display is best-effort; sends still re-check in the wallet UI.
    }
  }, [])

  const runConnect = useCallback(
    async (silent: boolean) => {
      setError(null)

      const detectedTransport = detectTransport()

      if (silent && detectedTransport === 'popup') {
        return
      }

      if (silent) {
        setIsAutoConnecting(true)
      } else {
        setIsConnecting(true)
      }

      try {
        const connectPromise = autoConnect({
          ...connectConfig,
          silent,
          forceTransport: detectedTransport,
          resumeSessionId: getSessionId(),
        })

        const nextConnection = silent
          ? await connectPromise
          : await withTimeout(connectPromise, USER_CONNECT_TIMEOUT_MS)

        connectionRef.current = nextConnection
        setConnection(nextConnection)
        setIdentity(nextConnection.connection.identity)
        setTransport(nextConnection.transport)
        window.localStorage.setItem(SESSION_STORAGE_KEY, nextConnection.connection.sessionId)

        nextConnection.client.on(WALLET_EVENTS.LOCKED, () => {
          clearConnectionState()
        })

        nextConnection.client.on(WALLET_EVENTS.IDENTITY_CHANGED, (data) => {
          if (isPublicIdentity(data)) {
            setIdentity(data)
            return
          }

          if (
            isRecord(data) &&
            'identity' in data &&
            isPublicIdentity((data as IdentityChangeEvent).identity)
          ) {
            setIdentity((data as IdentityChangeEvent).identity ?? null)
          }
        })

        nextConnection.client.on('transfer:incoming', (data) => {
          const parsed = parseIncomingTransfer(data)

          if (parsed) {
            incomingHandlerRef.current?.(parsed)
          }
        })

        try {
          await nextConnection.client.query('sphere_subscribe', { event: 'transfer:incoming' })
        } catch {
          // Live payment notices are an enhancement; core flows do not need them.
        }

        try {
          const assetsResult = await nextConnection.client.query<unknown>('sphere_getAssets')
          setAssets(parseWalletAssets(assetsResult))
        } catch {
          setAssets([])
        }
      } catch (connectError) {
        const errorMessage = connectError instanceof Error ? connectError.message : ''
        const friendlyMessage = getErrorMessage(connectError, silent, {
          isLocalPopup: isLocalHostname(window.location.hostname) && detectedTransport === 'popup',
          didTimeout: errorMessage === USER_CONNECT_TIMEOUT_MESSAGE,
        })
        clearConnectionState()

        if (friendlyMessage) {
          setError({ message: friendlyMessage })
        }
      } finally {
        setIsConnecting(false)
        setIsAutoConnecting(false)
      }
    },
    [clearConnectionState, connectConfig],
  )

  const connect = useCallback(async () => {
    await runConnect(false)
  }, [runConnect])

  const disconnect = useCallback(async () => {
    setError(null)
    const activeConnection = connectionRef.current

    if (activeConnection) {
      try {
        await activeConnection.disconnect()
      } catch {
        // The local app state should still clear even if the wallet is already gone.
      }
    }

    clearConnectionState()
  }, [clearConnectionState])

  const intent = useCallback(
    async <T = unknown,>(action: string, params: Record<string, unknown>): Promise<T> => {
      const activeConnection = connectionRef.current

      if (!activeConnection || !activeConnection.client.isConnected) {
        throw new Error('Not connected')
      }

      return activeConnection.client.intent<T>(action, params)
    },
    [],
  )

  const query = useCallback(
    async <T = unknown,>(method: string, params?: Record<string, unknown>): Promise<T> => {
      const activeConnection = connectionRef.current

      if (!activeConnection || !activeConnection.client.isConnected) {
        throw new Error('Not connected')
      }

      return activeConnection.client.query<T>(method, params)
    },
    [],
  )

  /** Resolve a @nametag, DIRECT:// address, or hex pubkey to a peer identity. */
  const resolvePeer = useCallback(
    async (identifier: string): Promise<ResolvedPeer | null> => {
      const result = await query<unknown>('sphere_resolve', { identifier })

      if (
        isRecord(result) &&
        typeof result.chainPubkey === 'string' &&
        /^0[23][0-9a-f]{64}$/.test(result.chainPubkey)
      ) {
        return {
          chainPubkey: result.chainPubkey,
          nametag: typeof result.nametag === 'string' ? result.nametag : undefined,
        }
      }

      return null
    },
    [query],
  )

  /** Wallet-approved token send. Returns a short transfer reference. */
  const sendTokens = useCallback(
    async (params: { to: string; coinId: string; amount: string; memo: string }) => {
      setPendingIntent('send')

      try {
        const result = await intent<unknown>('send', params)

        if (typeof result === 'string') {
          return result.slice(0, 160)
        }

        if (isRecord(result)) {
          for (const key of ['transferId', 'txId', 'id', 'hash']) {
            if (typeof result[key] === 'string') {
              return (result[key] as string).slice(0, 160)
            }
          }
        }

        return 'approved'
      } finally {
        setPendingIntent(null)
      }
    },
    [intent],
  )

  /** Wallet-approved direct message. */
  const sendDm = useCallback(
    async (to: string, message: string) => {
      setPendingIntent('dm')

      try {
        await intent<unknown>('dm', { to, message })
      } finally {
        setPendingIntent(null)
      }
    },
    [intent],
  )

  /** Wallet-approved message signature. */
  const signMessage = useCallback(
    async (message: string): Promise<SignMessageResult> => {
      setPendingIntent('sign')

      try {
        const result = await intent<unknown>('sign_message', { message })

        if (
          isRecord(result) &&
          typeof result.signature === 'string' &&
          typeof result.publicKey === 'string'
        ) {
          return { signature: result.signature, publicKey: result.publicKey }
        }

        if (typeof result === 'string' && /^[0-9a-f]{130}$/.test(result)) {
          return { signature: result, publicKey: '' }
        }

        throw new Error('Signature missing')
      } finally {
        setPendingIntent(null)
      }
    },
    [intent],
  )

  useEffect(() => {
    void runConnect(true)

    return () => {
      const activeConnection = connectionRef.current

      if (activeConnection) {
        void activeConnection.disconnect()
      }
    }
  }, [runConnect])

  return {
    isConnected: connection !== null && identity !== null,
    isConnecting,
    isAutoConnecting,
    pendingIntent,
    identity,
    transport,
    assets,
    error: error?.message ?? null,
    connect,
    disconnect,
    refreshAssets,
    resolvePeer,
    sendTokens,
    sendDm,
    signMessage,
    intent,
    query,
  }
}

export type SphereConnect = ReturnType<typeof useSphereConnect>
