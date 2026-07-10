import { useCallback, useEffect, useRef, useState } from 'react'
import type { SphereConnect } from '../hooks/useSphereConnect'
import type { ClaimRecord, PactAction, PactCard } from '../lib/types'
import { collectClaims } from '../lib/claims'
import { isBareLink } from '../lib/linkify'
import { shortenKey } from '../lib/pact'
import { Avatar } from './Avatar'

const AUTO_SYNC_MS = 30_000

type ProfileProps = {
  sphere: SphereConnect
  cards: PactCard[]
  actions: PactAction[]
  claims: ClaimRecord[]
  onMergeClaims: (incoming: ClaimRecord[]) => void
  onOpenCard: (pactId: string) => void
  onToast: (message: string) => void
}

function formatDate(iso: string): string {
  const date = new Date(iso)

  if (Number.isNaN(date.getTime())) {
    return ''
  }

  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date)
}

export function Profile(props: ProfileProps) {
  const { sphere, cards, actions, claims, onMergeClaims, onOpenCard, onToast } = props
  const [isSyncing, setIsSyncing] = useState(false)
  const syncingRef = useRef(false)
  const isLive = sphere.isConnected && !!sphere.identity

  /** Scan the inbox for deliveries. Silent runs (auto) stay toast-free. */
  const runSync = useCallback(
    async (silent: boolean) => {
      if (syncingRef.current || !sphere.isConnected) {
        return
      }

      syncingRef.current = true
      setIsSyncing(true)

      try {
        const found = await collectClaims(sphere.query)
        onMergeClaims(found)

        if (!silent) {
          onToast(
            found.length === 0
              ? 'No deliveries found in your Sphere inbox yet.'
              : `${found.length} deliver${found.length === 1 ? 'y' : 'ies'} synced from your inbox.`,
          )
        }
      } catch {
        if (!silent) {
          onToast('Inbox scan did not complete. Sphere may be reconnecting.')
        }
      } finally {
        syncingRef.current = false
        setIsSyncing(false)
      }
    },
    [sphere, onMergeClaims, onToast],
  )

  // Auto-sync every 30s while the Profile is open and Sphere is connected.
  useEffect(() => {
    if (!isLive) {
      return
    }

    const timer = window.setInterval(() => void runSync(true), AUTO_SYNC_MS)
    return () => window.clearInterval(timer)
  }, [isLive, runSync])

  if (!sphere.isConnected || !sphere.identity) {
    return (
      <div className="empty-state">
        <img alt="" className="hero-seal" src="/pact-logo.svg" />
        <strong>Your profile lives in your wallet</strong>
        <p>
          Connect Sphere to see your identity, everything you've claimed, and everything
          you've signed.
        </p>
        <button
          className="connect-button"
          disabled={sphere.isConnecting || sphere.isAutoConnecting}
          type="button"
          onClick={() => void sphere.connect()}
        >
          {sphere.isConnecting ? 'Connecting…' : 'Connect Sphere'}
        </button>
      </div>
    )
  }

  const myPubkey = sphere.identity.chainPubkey.toLowerCase()
  const myCards = cards.filter((card) => card.creator.chainPubkey === myPubkey)
  const myCoSigns = actions.filter(
    (action) => action.kind === 'attested' && action.actorPubkey?.toLowerCase() === myPubkey,
  )
  const rewardsSent = actions.filter(
    (action) =>
      (action.kind === 'reward_sent' || action.kind === 'refund_sent') &&
      action.actorPubkey?.toLowerCase() === myPubkey,
  )
  const cardById = new Map(cards.map((card) => [card.id, card]))

  async function copyText(text: string, message: string) {
    try {
      await navigator.clipboard.writeText(text)
      onToast(message)
    } catch {
      onToast('Could not access the clipboard.')
    }
  }

  return (
    <div className="profile">
      {/* ── Identity ─────────────────────────────────────────────────── */}
      <section className="profile-identity">
        <Avatar
          className="profile-avatar"
          nametag={sphere.identity.nametag}
          pubkey={sphere.identity.chainPubkey}
          size={72}
        />
        <div className="profile-who">
          <h1>
            {sphere.identity.nametag
              ? `@${sphere.identity.nametag.replace(/^@/, '')}`
              : shortenKey(sphere.identity.chainPubkey)}
          </h1>
          <button
            className="pubkey-chip"
            title="Copy public key"
            type="button"
            onClick={() =>
              void copyText(sphere.identity?.chainPubkey ?? '', 'Public key copied.')
            }
          >
            {shortenKey(sphere.identity.chainPubkey)} ⧉
          </button>
          <div className="profile-conn">
            <span className={sphere.isConnected ? 'sphere-dot live' : 'sphere-dot'} aria-hidden="true" />
            <span className="network-tag">
              {sphere.isConnected ? 'Sphere connected' : 'Reconnecting…'} · Unicity testnet2
            </span>
            <button
              className="conn-refresh"
              disabled={isSyncing}
              title="Refresh from your Sphere inbox"
              type="button"
              onClick={() => void runSync(false)}
            >
              {isSyncing ? 'Syncing…' : '⟳ Refresh'}
            </button>
          </div>
        </div>
        <div className="profile-stats">
          <div>
            <strong>{myCards.length}</strong>
            <span>pacts created</span>
          </div>
          <div>
            <strong>{claims.length}</strong>
            <span>claims</span>
          </div>
          <div>
            <strong>{myCoSigns.length}</strong>
            <span>co-signed</span>
          </div>
          <div>
            <strong>{rewardsSent.length}</strong>
            <span>payouts sent</span>
          </div>
        </div>
      </section>

      {/* ── Claims ───────────────────────────────────────────────────── */}
      <section className="profile-section">
        <div className="profile-section-head">
          <div>
            <h2>Claimed</h2>
            <p>
              Codes and content delivered to you. Kept on this device and re-buildable from
              your own Sphere inbox, even if the original card is long gone.
            </p>
          </div>
          <button
            className="secondary-button"
            disabled={isSyncing}
            type="button"
            onClick={() => void runSync(false)}
          >
            {isSyncing ? 'Scanning inbox…' : 'Sync from inbox'}
          </button>
        </div>

        {claims.length > 0 ? (
          <ul className="claim-list">
            {claims.map((claim) => (
              <li className="claim-row" key={claim.id}>
                <div className="claim-head">
                  <strong>{claim.title}</strong>
                  <span>
                    from{' '}
                    {claim.fromNametag
                      ? `@${claim.fromNametag.replace(/^@/, '')}`
                      : shortenKey(claim.fromPubkey)}{' '}
                    · {formatDate(claim.receivedAt)}
                  </span>
                </div>
                <div className="claim-content">
                  <code>{claim.content}</code>
                  {isBareLink(claim.content) ? (
                    <a
                      className="secondary-button claim-open"
                      href={claim.content.trim()}
                      rel="noopener noreferrer"
                      target="_blank"
                    >
                      Open ↗
                    </a>
                  ) : null}
                  <button
                    className="secondary-button"
                    type="button"
                    onClick={() => void copyText(claim.content, 'Copied.')}
                  >
                    Copy
                  </button>
                </div>
                {cardById.has(claim.pactId) ? (
                  <button
                    className="blank-link"
                    type="button"
                    onClick={() => onOpenCard(claim.pactId)}
                  >
                    open the card →
                  </button>
                ) : (
                  <span className="claim-gone">original card no longer here, your claim stays</span>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="profile-empty">
            Nothing claimed yet. When a creator delivers a code or content to you, sync it
            here from your inbox.
          </p>
        )}
      </section>

      {/* ── Co-signatures ────────────────────────────────────────────── */}
      <section className="profile-section">
        <div className="profile-section-head">
          <div>
            <h2>Co-signatures</h2>
            <p>Statements you signed with your wallet key. Signatures don't expire.</p>
          </div>
        </div>

        {myCoSigns.length > 0 ? (
          <ul className="claim-list">
            {myCoSigns.map((action) => {
              const card = cardById.get(action.pactId)

              return (
                <li className="claim-row slim" key={action.id}>
                  <div className="claim-head">
                    <strong>✍ {card ? card.title : 'Card removed'}</strong>
                    <span>
                      {action.counterparty ? `by ${action.counterparty} · ` : ''}
                      {formatDate(action.createdAt)}
                    </span>
                  </div>
                  {card ? (
                    <button
                      className="blank-link"
                      type="button"
                      onClick={() => onOpenCard(card.id)}
                    >
                      open the card →
                    </button>
                  ) : null}
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="profile-empty">
            No co-signatures yet. Open an Attestation card and put your key where your mouth is.
          </p>
        )}
      </section>
    </div>
  )
}
