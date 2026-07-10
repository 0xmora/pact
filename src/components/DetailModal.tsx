import { useEffect, useMemo, useState } from 'react'
import type { SphereConnect } from '../hooks/useSphereConnect'
import type {
  AttestRecord,
  IncomingRecord,
  PactAction,
  PactCard,
  VaultContent,
} from '../lib/types'
import { coversAmount, formatTokenAmount } from '../lib/amounts'
import {
  buildPactMemo,
  displayCreator,
  formatTimeLeft,
  isCardExpired,
  LIMITS,
  shortenKey,
} from '../lib/pact'
import { buildShareUrl } from '../lib/share'
import { openTweetComposer } from '../lib/social'
import { renderCardImage } from '../lib/cardImage'
import {
  buildDrawPayload,
  collectEntrants,
  computeWinners,
  type DrawRecord,
} from '../lib/draw'
import { buildAttestDm, buildAttestPayload, collectAttestations } from '../lib/attest'
import { buildDeliveryDm } from '../lib/claims'
import { nextDeliverable } from '../lib/delivery'
import { amountCaption, templateLabel } from '../lib/templates'
import { isAllowedImage, uploadScreenshot } from '../lib/upload'
import { LinkText } from './LinkText'
import { verifySignedMessage } from '../lib/verify'

type DetailModalProps = {
  card: PactCard
  sphere: SphereConnect
  isOwner: boolean
  verified: boolean
  now: number
  actions: PactAction[]
  incoming: IncomingRecord[]
  secret: VaultContent | null
  draw: DrawRecord | null
  attests: AttestRecord[]
  /** Advisory "spots left" for buyers (creator broadcast or authoritative). */
  remaining?: number
  /** Creator's auto-deliver preference for this card (default on). */
  autoDeliver: boolean
  onClose: () => void
  onAction: (action: PactAction) => void
  onSecretDelivered: (incomingId: string) => void
  onSaveSecret: (pactId: string, secret: VaultContent) => void
  onSetAutoDeliver: (pactId: string, enabled: boolean) => void
  onSlotDelivered: (pactId: string, slotIndex: number, deliveredTo: string) => void
  onSaveDraw: (record: DrawRecord) => void
  onSaveAttests: (pactId: string, records: AttestRecord[]) => void
  onWinnerRewarded: (pactId: string, winnerPubkey: string) => void
  onArchive: () => void
  onRequestDelete: () => void
  onFilterCreator: (pubkey: string, label: string) => void
  onToast: (message: string) => void
}

function friendlyIntentError(error: unknown): string {
  const message = error instanceof Error ? error.message.toLowerCase() : ''

  if (message.includes('not connected')) {
    return 'Connect Sphere first.'
  }

  if (message.includes('reject') || message.includes('cancel') || message.includes('denied')) {
    return 'The request was not approved in Sphere.'
  }

  if (message.includes('insufficient')) {
    return 'Not enough balance for this send.'
  }

  if (message.includes('recipient')) {
    return 'The recipient could not be resolved.'
  }

  return 'Sphere did not complete the request. Try again.'
}

function newActionId(): string {
  return crypto.randomUUID()
}

export function DetailModal(props: DetailModalProps) {
  const {
    card,
    sphere,
    isOwner,
    verified,
    now,
    actions,
    incoming,
    secret,
    draw,
    attests,
    remaining,
    autoDeliver,
    onClose,
    onAction,
    onSecretDelivered,
    onSaveSecret,
    onSetAutoDeliver,
    onSlotDelivered,
    onSaveDraw,
    onSaveAttests,
    onWinnerRewarded,
    onArchive,
    onRequestDelete,
    onFilterCreator,
    onToast,
  } = props

  const [text, setText] = useState('')
  const [flowError, setFlowError] = useState('')
  const [isBusy, setIsBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [winnerInput, setWinnerInput] = useState('')
  const [secretDraft, setSecretDraft] = useState('')
  const [busyIncomingId, setBusyIncomingId] = useState<string | null>(null)
  const [isDrawing, setIsDrawing] = useState(false)
  const [busyWinner, setBusyWinner] = useState<string | null>(null)
  const [imageUrl, setImageUrl] = useState<string | null>(null)
  const [imageBusy, setImageBusy] = useState(false)
  const [isVerifyingAttests, setIsVerifyingAttests] = useState(false)
  const [shotFile, setShotFile] = useState<File | null>(null)
  const [shotPreview, setShotPreview] = useState<string | null>(null)

  useEffect(() => {
    return () => {
      if (imageUrl) {
        URL.revokeObjectURL(imageUrl)
      }
    }
  }, [imageUrl])

  useEffect(() => {
    return () => {
      if (shotPreview) {
        URL.revokeObjectURL(shotPreview)
      }
    }
  }, [shotPreview])

  function pickScreenshot(file: File | null) {
    if (!file) {
      return
    }

    const problem = isAllowedImage(file)

    if (problem) {
      setFlowError(problem)
      return
    }

    setShotPreview((current) => {
      if (current) {
        URL.revokeObjectURL(current)
      }

      return URL.createObjectURL(file)
    })
    setShotFile(file)
    setFlowError('')
  }

  function clearScreenshot() {
    setShotPreview((current) => {
      if (current) {
        URL.revokeObjectURL(current)
      }

      return null
    })
    setShotFile(null)
  }

  const expired = isCardExpired(card, now)
  const amountLabel = card.stake
    ? formatTokenAmount(card.stake.amount, card.stake.decimals, card.stake.symbol)
    : 'free'
  const caption = amountCaption(card.template, card.type)
  const myProof = actions.find((action) => action.kind === 'proof_sent')
  const myStake = actions.find((action) => action.kind === 'stake_sent')
  const myUnlock = actions.find((action) => action.kind === 'unlock_paid')
  const myAttest = actions.find((action) => action.kind === 'attested')
  const rewardsSent = actions.filter((action) => action.kind === 'reward_sent')
  const walletAsset = card.stake
    ? sphere.assets.find((asset) => asset.coinId === card.stake?.coinId)
    : undefined
  const hasBalance =
    walletAsset && card.stake ? coversAmount(walletAsset.totalAmount, card.stake.amount) : false
  const canPay = sphere.isConnected && verified && !expired
  const cardIncoming = useMemo(
    () => incoming.filter((record) => record.pactId === card.id),
    [card.id, incoming],
  )

  /* ── Vault slots (unique code per buyer) ────────────────────────────── */
  const isSlotVault = card.type === 'vault' && typeof card.winners === 'number'
  const slotItems = secret?.kind === 'slots' ? secret.items : []
  const slotsLeft = slotItems.filter((slot) => !slot.deliveredTo).length

  async function copyShareLink() {
    try {
      await navigator.clipboard.writeText(buildShareUrl(card, window.location.origin))
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2500)
    } catch {
      onToast('Could not access the clipboard.')
    }
  }

  function actorFields() {
    return {
      actorPubkey: sphere.identity?.chainPubkey,
      actorNametag: sphere.identity?.nametag,
    }
  }

  async function sendProof() {
    const proof = text.trim()

    if (!proof && !shotFile) {
      setFlowError('Add your proof: a link, a short note, or a screenshot.')
      return
    }

    if (proof.length > LIMITS.proof) {
      setFlowError(`Keep the proof under ${LIMITS.proof} characters.`)
      return
    }

    setIsBusy(true)
    setFlowError('')

    // Upload the screenshot first (if any) so its link can ride along in the DM.
    // A failed upload never blocks the proof: we fall back to text-only.
    let shotUrl: string | null = null
    let uploadFailed = false

    if (shotFile) {
      try {
        shotUrl = await uploadScreenshot(shotFile)
      } catch {
        uploadFailed = true
      }
    }

    const proofBody = [proof, shotUrl ? `Screenshot: ${shotUrl}` : '']
      .filter(Boolean)
      .join('\n\n')

    if (!proofBody) {
      setFlowError('Screenshot upload failed. Add a note or link and try again.')
      setIsBusy(false)
      return
    }

    try {
      await sphere.sendDm(
        card.creator.chainPubkey,
        `Pact proof: "${card.title}"\nPact ID: ${card.id}\n\n${proofBody}`,
      )
      onAction({
        id: newActionId(),
        pactId: card.id,
        pactType: card.type,
        kind: 'proof_sent',
        createdAt: new Date().toISOString(),
        text: proofBody,
        counterparty: displayCreator(card.creator),
        ...actorFields(),
      })
      setText('')
      clearScreenshot()
      onToast(
        uploadFailed
          ? 'Proof sent, but the screenshot upload failed, so it went as text only.'
          : 'Proof delivered to the creator via Sphere DM.',
      )
    } catch (error) {
      setFlowError(friendlyIntentError(error))
    } finally {
      setIsBusy(false)
    }
  }

  async function stakeAndMessage() {
    const message = text.trim()

    if (!card.stake) {
      return
    }

    if (!message) {
      setFlowError('Write your message first.')
      return
    }

    if (message.length > LIMITS.message) {
      setFlowError(`Keep the message under ${LIMITS.message} characters.`)
      return
    }

    setIsBusy(true)
    setFlowError('')

    try {
      const transferRef = await sphere.sendTokens({
        to: card.creator.chainPubkey,
        coinId: card.stake.coinId,
        amount: card.stake.amount,
        memo: buildPactMemo(card, 'stake'),
      })

      onAction({
        id: newActionId(),
        pactId: card.id,
        pactType: card.type,
        kind: 'stake_sent',
        createdAt: new Date().toISOString(),
        text: message,
        counterparty: displayCreator(card.creator),
        amount: card.stake,
        transferRef,
        ...actorFields(),
      })

      try {
        await sphere.sendDm(
          card.creator.chainPubkey,
          `Pact gate: "${card.title}"\nPact ID: ${card.id}\nStake sent: ${amountLabel}\n\n${message}`,
        )
        onToast('Stake sent and message delivered via Sphere.')
      } catch {
        onToast('Stake sent. The message DM was not approved, you can DM the creator from Sphere.')
      }

      setText('')
    } catch (error) {
      setFlowError(friendlyIntentError(error))
    } finally {
      setIsBusy(false)
    }
  }

  async function payUnlock() {
    if (!card.stake) {
      return
    }

    setIsBusy(true)
    setFlowError('')

    try {
      const transferRef = await sphere.sendTokens({
        to: card.creator.chainPubkey,
        coinId: card.stake.coinId,
        amount: card.stake.amount,
        memo: buildPactMemo(card, 'unlock'),
      })

      onAction({
        id: newActionId(),
        pactId: card.id,
        pactType: card.type,
        kind: 'unlock_paid',
        createdAt: new Date().toISOString(),
        counterparty: displayCreator(card.creator),
        amount: card.stake,
        transferRef,
        ...actorFields(),
      })

      try {
        await sphere.sendDm(
          card.creator.chainPubkey,
          `Pact alpha unlock: "${card.title}"\nPact ID: ${card.id}\nPayment sent: ${amountLabel}\nPlease deliver the content via Sphere DM.`,
        )
      } catch {
        // Payment already recorded; the memo identifies the unlock either way.
      }

      onToast('Unlock paid. The creator delivers the content to your Sphere messages.')
    } catch (error) {
      setFlowError(friendlyIntentError(error))
    } finally {
      setIsBusy(false)
    }
  }

  async function sendReward() {
    const target = winnerInput.trim()

    if (!card.stake) {
      return
    }

    if (!target) {
      setFlowError('Enter the winner’s @nametag or public key.')
      return
    }

    setIsBusy(true)
    setFlowError('')

    try {
      const peer = await sphere.resolvePeer(target)

      if (!peer) {
        setFlowError('That identity could not be resolved on Sphere.')
        return
      }

      const transferRef = await sphere.sendTokens({
        to: peer.chainPubkey,
        coinId: card.stake.coinId,
        amount: card.stake.amount,
        memo: buildPactMemo(card, 'reward'),
      })

      onAction({
        id: newActionId(),
        pactId: card.id,
        pactType: card.type,
        kind: 'reward_sent',
        createdAt: new Date().toISOString(),
        counterparty: peer.nametag ? `@${peer.nametag.replace(/^@/, '')}` : shortenKey(peer.chainPubkey),
        amount: card.stake,
        transferRef,
        ...actorFields(),
      })
      setWinnerInput('')
      onToast(`Reward sent to ${peer.nametag ? `@${peer.nametag.replace(/^@/, '')}` : shortenKey(peer.chainPubkey)}.`)
    } catch (error) {
      setFlowError(friendlyIntentError(error))
    } finally {
      setIsBusy(false)
    }
  }

  async function deliverSecret(record: IncomingRecord) {
    const deliverable = nextDeliverable(secret)

    if (!deliverable) {
      setFlowError(
        secret?.kind === 'slots'
          ? 'All codes are delivered, this card is sold out.'
          : 'Add the content below before delivering it.',
      )
      return
    }

    setBusyIncomingId(record.id)
    setFlowError('')

    try {
      await sphere.sendDm(record.senderPubkey, buildDeliveryDm(card, deliverable.content))
      onAction({
        id: newActionId(),
        pactId: card.id,
        pactType: card.type,
        kind: 'secret_sent',
        createdAt: new Date().toISOString(),
        counterparty: record.senderNametag
          ? `@${record.senderNametag.replace(/^@/, '')}`
          : shortenKey(record.senderPubkey),
        ...actorFields(),
      })

      if (deliverable.slotIndex !== null) {
        onSlotDelivered(
          card.id,
          deliverable.slotIndex,
          record.senderNametag
            ? `@${record.senderNametag.replace(/^@/, '')}`
            : record.senderPubkey,
        )
      }

      onSecretDelivered(record.id)
      onToast(
        deliverable.slotIndex !== null
          ? `Code delivered, ${Math.max(slotsLeft - 1, 0)} left.`
          : 'Content delivered via Sphere DM.',
      )
    } catch (error) {
      setFlowError(friendlyIntentError(error))
    } finally {
      setBusyIncomingId(null)
    }
  }

  async function deliverSecretManually() {
    const target = winnerInput.trim()
    const deliverable = nextDeliverable(secret)

    if (!deliverable) {
      setFlowError(
        secret?.kind === 'slots'
          ? 'All codes are delivered, this card is sold out.'
          : 'Add the content below first.',
      )
      return
    }

    if (!target) {
      setFlowError('Enter the buyer’s @nametag or public key.')
      return
    }

    setIsBusy(true)
    setFlowError('')

    try {
      const peer = await sphere.resolvePeer(target)

      if (!peer) {
        setFlowError('That identity could not be resolved on Sphere.')
        return
      }

      const display = peer.nametag
        ? `@${peer.nametag.replace(/^@/, '')}`
        : shortenKey(peer.chainPubkey)

      await sphere.sendDm(peer.chainPubkey, buildDeliveryDm(card, deliverable.content))
      onAction({
        id: newActionId(),
        pactId: card.id,
        pactType: card.type,
        kind: 'secret_sent',
        createdAt: new Date().toISOString(),
        counterparty: display,
        ...actorFields(),
      })

      if (deliverable.slotIndex !== null) {
        onSlotDelivered(card.id, deliverable.slotIndex, display)
      }

      setWinnerInput('')
      onToast(
        deliverable.slotIndex !== null
          ? `Code delivered, ${Math.max(slotsLeft - 1, 0)} left.`
          : 'Content delivered via Sphere DM.',
      )
    } catch (error) {
      setFlowError(friendlyIntentError(error))
    } finally {
      setIsBusy(false)
    }
  }

  /** Gate creators keeping a reply-or-refund promise: send the stake back. */
  async function refundStake(record: IncomingRecord) {
    if (!card.stake) {
      return
    }

    setBusyIncomingId(record.id)
    setFlowError('')

    try {
      const peer = await sphere.resolvePeer(record.senderPubkey)

      if (!peer) {
        setFlowError('This sender could not be resolved on Sphere right now.')
        return
      }

      // Never refund more than actually arrived: if the received amount is known
      // and in the staked coin, refund exactly that (capped at the nominal
      // stake), so a spoofed-memo underpayment can't be turned into a profit.
      const refundAmount =
        record.amount &&
        record.coinId === card.stake.coinId &&
        coversAmount(card.stake.amount, record.amount)
          ? record.amount
          : card.stake.amount

      const transferRef = await sphere.sendTokens({
        to: peer.chainPubkey,
        coinId: card.stake.coinId,
        amount: refundAmount,
        memo: buildPactMemo(card, 'reward'),
      })

      onAction({
        id: newActionId(),
        pactId: card.id,
        pactType: card.type,
        kind: 'refund_sent',
        createdAt: new Date().toISOString(),
        counterparty: peer.nametag
          ? `@${peer.nametag.replace(/^@/, '')}`
          : shortenKey(peer.chainPubkey),
        amount: card.stake,
        transferRef,
        ...actorFields(),
      })
      onSecretDelivered(record.id)
      onToast('Stake refunded.')
    } catch (error) {
      setFlowError(friendlyIntentError(error))
    } finally {
      setBusyIncomingId(null)
    }
  }

  function shareOnX() {
    openTweetComposer(card, buildShareUrl(card, window.location.origin))
  }

  async function makeCardImage() {
    setImageBusy(true)
    setFlowError('')

    try {
      const blob = await renderCardImage(card)

      if (imageUrl) {
        URL.revokeObjectURL(imageUrl)
      }

      setImageUrl(URL.createObjectURL(blob))
    } catch {
      onToast('The card image could not be rendered in this browser.')
    } finally {
      setImageBusy(false)
    }
  }

  async function copyCardImage() {
    try {
      const blob = await renderCardImage(card)
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
      onToast('Card image copied, paste it into your post.')
    } catch {
      onToast('Copying images is not supported here, use Download instead.')
    }
  }

  /** Provably fair draw: entrants from proof DMs, seed from wallet signature. */
  async function runDraw() {
    setIsDrawing(true)
    setFlowError('')

    try {
      const entrants = await collectEntrants(sphere.query, card)

      if (entrants.length === 0) {
        setFlowError('No qualifying proofs found in your Sphere inbox for this Pact.')
        return
      }

      const payload = buildDrawPayload(card, entrants)
      const signResult = await sphere.signMessage(payload)
      const signature = signResult.signature.toLowerCase()

      if (!verifySignedMessage(payload, signature, card.creator.chainPubkey)) {
        setFlowError(
          'The draw must be signed with the same wallet that created this Pact. Switch accounts and try again.',
        )
        return
      }

      const winners = computeWinners(
        signature,
        entrants.map((entrant) => entrant.pubkey),
        card.winners ?? 1,
      )

      onSaveDraw({
        pactId: card.id,
        drawnAt: new Date().toISOString(),
        payload,
        signature,
        entrants,
        winners,
        rewarded: [],
      })
      onToast(`Draw complete, ${winners.length} winner${winners.length === 1 ? '' : 's'} selected.`)
    } catch (error) {
      setFlowError(friendlyIntentError(error))
    } finally {
      setIsDrawing(false)
    }
  }

  async function rewardDrawWinner(winnerPubkey: string) {
    if (!card.stake) {
      return
    }

    setBusyWinner(winnerPubkey)
    setFlowError('')

    try {
      const peer = await sphere.resolvePeer(winnerPubkey)

      if (!peer) {
        setFlowError('This winner could not be resolved on Sphere right now. Try again shortly.')
        return
      }

      const transferRef = await sphere.sendTokens({
        to: peer.chainPubkey,
        coinId: card.stake.coinId,
        amount: card.stake.amount,
        memo: buildPactMemo(card, 'reward'),
      })

      onAction({
        id: newActionId(),
        pactId: card.id,
        pactType: card.type,
        kind: 'reward_sent',
        createdAt: new Date().toISOString(),
        counterparty: peer.nametag
          ? `@${peer.nametag.replace(/^@/, '')}`
          : shortenKey(peer.chainPubkey),
        amount: card.stake,
        transferRef,
        ...actorFields(),
      })
      onWinnerRewarded(card.id, winnerPubkey)
      onToast('Reward delivered.')
    } catch (error) {
      setFlowError(friendlyIntentError(error))
    } finally {
      setBusyWinner(null)
    }
  }

  /** Participant: sign the card's statement and deliver the signature by DM. */
  async function coSign() {
    if (!sphere.identity) {
      setFlowError('Connect Sphere first.')
      return
    }

    setIsBusy(true)
    setFlowError('')

    try {
      const signerPubkey = sphere.identity.chainPubkey.toLowerCase()
      const signedAt = new Date().toISOString()
      const payload = buildAttestPayload(card, signerPubkey, signedAt)
      const signResult = await sphere.signMessage(payload)
      const signature = signResult.signature.toLowerCase()

      if (!verifySignedMessage(payload, signature, signerPubkey)) {
        setFlowError('The wallet signature could not be verified. Try again.')
        return
      }

      await sphere.sendDm(
        card.creator.chainPubkey,
        buildAttestDm(card, signerPubkey, signedAt, signature),
      )

      onAction({
        id: newActionId(),
        pactId: card.id,
        pactType: card.type,
        kind: 'attested',
        createdAt: signedAt,
        counterparty: displayCreator(card.creator),
        ...actorFields(),
      })
      onToast('Co-signed. Your signature is on its way to the creator.')
    } catch (error) {
      setFlowError(friendlyIntentError(error))
    } finally {
      setIsBusy(false)
    }
  }

  /** Owner: scan the inbox and cryptographically verify every co-signature. */
  async function verifyCoSigners() {
    setIsVerifyingAttests(true)
    setFlowError('')

    try {
      const records = await collectAttestations(sphere.query, card)
      onSaveAttests(card.id, records)
      onToast(
        records.length === 0
          ? 'No co-signatures found in your Sphere inbox yet.'
          : `${records.length} co-signature${records.length === 1 ? '' : 's'} verified.`,
      )
    } catch (error) {
      setFlowError(friendlyIntentError(error))
    } finally {
      setIsVerifyingAttests(false)
    }
  }

  async function copyAttestList() {
    try {
      await navigator.clipboard.writeText(JSON.stringify(attests, null, 2))
      onToast('Co-signer list copied, every entry is independently verifiable.')
    } catch {
      onToast('Could not access the clipboard.')
    }
  }

  async function copyDrawRecord() {
    if (!draw) {
      return
    }

    try {
      await navigator.clipboard.writeText(JSON.stringify(draw, null, 2))
      onToast('Draw record copied, anyone can re-verify it.')
    } catch {
      onToast('Could not access the clipboard.')
    }
  }

  function entrantLabel(pubkey: string): string {
    const entrant = draw?.entrants.find((entry) => entry.pubkey === pubkey)

    if (entrant?.nametag) {
      return `@${entrant.nametag.replace(/^@/, '')}`
    }

    return shortenKey(pubkey)
  }

  const balanceWarning =
    sphere.isConnected && !isOwner && !hasBalance
      ? `You need ${amountLabel} in your Sphere wallet for this.`
      : null

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <section
        aria-labelledby="pact-detail-title"
        aria-modal="true"
        className="modal-panel detail-panel"
        role="dialog"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-header">
          <div>
            <div className="detail-badges">
              <span className={`type-badge ${card.type}`}>
                {templateLabel(card.template, card.type)}
              </span>
              <span className={verified ? 'verify-badge ok' : 'verify-badge'}>
                {verified ? 'Signature verified' : 'Signature invalid'}
              </span>
              {expired ? <span className="state-badge">Closed</span> : null}
              {card.archived ? <span className="state-badge">Archived</span> : null}
            </div>
            <h2 id="pact-detail-title">{card.title}</h2>
            <LinkText className="detail-condition" text={card.condition} />
            <span className="creator-line">
              by{' '}
              <button
                className="byline-link"
                title={isOwner ? 'Show all your pacts' : `Show all pacts by ${displayCreator(card.creator)}`}
                type="button"
                onClick={() => onFilterCreator(card.creator.chainPubkey, displayCreator(card.creator))}
              >
                {isOwner ? 'you' : displayCreator(card.creator)}
              </button>{' '}
              · {formatTimeLeft(card, now)}
            </span>
          </div>
          <button aria-label="Close" className="close-button" type="button" onClick={onClose}>
            ×
          </button>
        </div>

        {verified ? (
          <img
            alt=""
            className="corner-seal detail-corner-seal"
            src="/pact-logo.svg"
            title="Wallet-signed and verified"
          />
        ) : null}

        <div className="detail-meta-grid">
          <div>
            <span>{card.type === 'attest' ? 'Co-signing' : caption}</span>
            <strong>{card.type === 'attest' ? 'free · wallet signature' : amountLabel}</strong>
          </div>
          {card.type === 'drop' ? (
            <div>
              <span>Winners</span>
              <strong>
                {isOwner ? `${rewardsSent.length} of ${card.winners ?? 0} rewarded` : card.winners}
              </strong>
            </div>
          ) : isSlotVault ? (
            <div>
              <span>Unique codes</span>
              <strong>
                {isOwner && secret?.kind === 'slots'
                  ? `${slotsLeft} of ${card.winners} left`
                  : typeof remaining === 'number' && remaining < (card.winners ?? 0)
                    ? `${remaining} of ${card.winners} left`
                    : `${card.winners} · one per buyer`}
              </strong>
            </div>
          ) : card.type === 'attest' && isOwner ? (
            <div>
              <span>Verified co-signers</span>
              <strong>{attests.length}</strong>
            </div>
          ) : (
            <div>
              <span>Creator</span>
              <strong>{displayCreator(card.creator)}</strong>
            </div>
          )}
        </div>

        {!verified ? (
          <p className="form-error" role="alert">
            This card failed cryptographic verification and cannot be used.
          </p>
        ) : null}

        {!sphere.isConnected && verified ? (
          <div className="connect-nudge">
            <p>Connect your Sphere wallet to act on this Pact.</p>
            <button
              className="primary-button"
              disabled={sphere.isConnecting}
              type="button"
              onClick={() => void sphere.connect()}
            >
              {sphere.isConnecting ? 'Connecting…' : 'Connect Sphere'}
            </button>
          </div>
        ) : null}

        {/* ── Participant flows ─────────────────────────────────────────── */}
        {!isOwner && verified ? (
          <div className="action-panel">
            {card.type === 'drop' ? (
              myProof ? (
                <div className="saved-action">
                  <strong>Proof sent via Sphere DM</strong>
                  <p>{myProof.text}</p>
                  <span>The creator reviews proofs and sends rewards straight to winners.</span>
                </div>
              ) : (
                <>
                  <label className="form-field">
                    <span>Your proof</span>
                    <textarea
                      className="detail-textarea"
                      maxLength={LIMITS.proof}
                      placeholder="Paste your post link or describe what you did…"
                      value={text}
                      onChange={(event) => {
                        setText(event.target.value)
                        setFlowError('')
                      }}
                    />
                  </label>
                  <div className="shot-field">
                    {shotPreview ? (
                      <div className="shot-preview">
                        <img alt="Screenshot proof preview" src={shotPreview} />
                        <div className="shot-preview-meta">
                          <span>{shotFile?.name ?? 'Screenshot attached'}</span>
                          <button
                            className="blank-link"
                            type="button"
                            onClick={() => clearScreenshot()}
                          >
                            remove
                          </button>
                        </div>
                      </div>
                    ) : (
                      <label className="shot-add">
                        <input
                          accept="image/png,image/jpeg,image/webp"
                          hidden
                          type="file"
                          onChange={(event) => {
                            pickScreenshot(event.target.files?.[0] ?? null)
                            event.target.value = ''
                          }}
                        />
                        <span className="shot-add-glyph" aria-hidden="true">
                          ⛶
                        </span>
                        <span>Attach a screenshot</span>
                        <em>PNG, JPG, or WEBP · up to 5 MB</em>
                      </label>
                    )}
                  </div>
                  {flowError ? <p className="form-error">{flowError}</p> : null}
                  <button
                    className="primary-button"
                    disabled={!canPay || isBusy}
                    type="button"
                    onClick={() => void sendProof()}
                  >
                    {isBusy ? 'Waiting for Sphere…' : 'Send proof via Sphere DM'}
                  </button>
                  <p className="flow-note">
                    Your proof goes directly to {displayCreator(card.creator)} as a Sphere
                    message. If you win, the reward arrives in your wallet.
                    {shotPreview ? (
                      <>
                        {' '}
                        Your screenshot is uploaded so the creator can open it, so it does leave
                        your device.
                      </>
                    ) : null}
                  </p>
                </>
              )
            ) : null}

            {card.type === 'gate' ? (
              myStake ? (
                <div className="saved-action">
                  <strong>Stake sent: {amountLabel}</strong>
                  {myStake.text ? <p>{myStake.text}</p> : null}
                  {myStake.transferRef ? <span>Transfer ref: {myStake.transferRef}</span> : null}
                  <span>Watch your Sphere messages for the reply.</span>
                </div>
              ) : (
                <>
                  <label className="form-field">
                    <span>Your message</span>
                    <textarea
                      className="detail-textarea"
                      maxLength={LIMITS.message}
                      placeholder="Why should this person hear you out?"
                      value={text}
                      onChange={(event) => {
                        setText(event.target.value)
                        setFlowError('')
                      }}
                    />
                  </label>
                  {balanceWarning ? <p className="form-warning">{balanceWarning}</p> : null}
                  {flowError ? <p className="form-error">{flowError}</p> : null}
                  <button
                    className="primary-button"
                    disabled={!canPay || isBusy || !hasBalance}
                    type="button"
                    onClick={() => void stakeAndMessage()}
                  >
                    {isBusy ? 'Waiting for Sphere…' : `Stake ${amountLabel} & send message`}
                  </button>
                  <p className="flow-note">
                    Sphere asks you to approve two things: the stake transfer and the message.
                    The stake shows you are serious.
                  </p>
                </>
              )
            ) : null}

            {card.type === 'vault' ? (
              myUnlock ? (
                <div className="saved-action">
                  <strong>Unlock paid: {amountLabel}</strong>
                  {myUnlock.transferRef ? <span>Transfer ref: {myUnlock.transferRef}</span> : null}
                  <span>
                    {isSlotVault
                      ? 'Your unique code arrives as a Sphere DM, sync it into your Profile any time.'
                      : 'The creator delivers the content to your Sphere messages. Check your wallet inbox.'}
                  </span>
                </div>
              ) : (
                <>
                  {balanceWarning ? <p className="form-warning">{balanceWarning}</p> : null}
                  {flowError ? <p className="form-error">{flowError}</p> : null}
                  <button
                    className="primary-button"
                    disabled={!canPay || isBusy || !hasBalance}
                    type="button"
                    onClick={() => void payUnlock()}
                  >
                    {isBusy ? 'Waiting for Sphere…' : `Unlock for ${amountLabel}`}
                  </button>
                  <p className="flow-note">
                    Payment goes to {displayCreator(card.creator)} with a memo that identifies
                    this card.{' '}
                    {isSlotVault
                      ? 'Your unique code arrives as a Sphere DM and stays in your Profile, first paid, first served.'
                      : 'The content arrives as a Sphere DM and stays in your Profile.'}
                  </p>
                </>
              )
            ) : null}

            {card.type === 'attest' ? (
              myAttest ? (
                <div className="saved-action">
                  <strong>Co-signed with your wallet key</strong>
                  <span>
                    Your signature was delivered to {displayCreator(card.creator)} by Sphere DM.
                    It verifies against this exact card, nothing else.
                  </span>
                </div>
              ) : (
                <>
                  {flowError ? <p className="form-error">{flowError}</p> : null}
                  <button
                    className="primary-button"
                    disabled={!canPay || isBusy}
                    type="button"
                    onClick={() => void coSign()}
                  >
                    {isBusy ? 'Waiting for Sphere…' : 'Co-sign with Sphere'}
                  </button>
                  <p className="flow-note">
                    Free, no tokens involved. Sphere asks you to sign this statement, then to
                    send the signature to {displayCreator(card.creator)}. Anyone can verify it
                    later; no one can forge it.
                  </p>
                </>
              )
            ) : null}
          </div>
        ) : null}

        {/* ── Share (anyone with a verified card) ──────────────────────── */}
        {verified ? (
          <div className="share-row">
            <div>
              <span>Share this Pact</span>
              <p>
                {isOwner
                  ? 'Anyone with the link can verify your signature and act on the card.'
                  : `The link carries ${displayCreator(card.creator)}'s signature, anyone can verify it.`}
              </p>
            </div>
            <div className="share-buttons">
              <button className="secondary-button" type="button" onClick={() => void copyShareLink()}>
                {copied ? 'Copied ✓' : 'Copy link'}
              </button>
              <button className="secondary-button" type="button" onClick={shareOnX}>
                Share on 𝕏
              </button>
              <button
                className="secondary-button"
                disabled={imageBusy}
                type="button"
                onClick={() => void makeCardImage()}
              >
                {imageBusy ? 'Rendering…' : 'Card image'}
              </button>
            </div>
            {imageUrl ? (
              <div className="card-image-preview">
                <img alt={`Share image for ${card.title}`} src={imageUrl} />
                <div className="card-image-actions">
                  <a
                    className="secondary-button"
                    download={`pact-${card.type}-${card.id.slice(0, 8)}.png`}
                    href={imageUrl}
                  >
                    Download PNG
                  </a>
                  <button className="secondary-button" type="button" onClick={() => void copyCardImage()}>
                    Copy image
                  </button>
                  <button
                    className="secondary-button"
                    type="button"
                    onClick={() => {
                      URL.revokeObjectURL(imageUrl)
                      setImageUrl(null)
                    }}
                  >
                    Close
                  </button>
                </div>
                <p className="flow-note">
                  Pairs perfectly with “Share on 𝕏”, attach the image to your post.
                </p>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* ── Owner panel ───────────────────────────────────────────────── */}
        {isOwner ? (
          <div className="owner-panel">
            {card.type === 'drop' ? (
              <div className="settle-panel">
                {draw ? (
                  <>
                    <span>Fair draw: {draw.entrants.length} entrants, {draw.winners.length} winners</span>
                    <p>
                      Seeded by your wallet signature on {new Date(draw.drawnAt).toLocaleString()}.
                      Deterministic and re-verifiable by anyone with the record.
                    </p>
                    <ul className="settle-list">
                      {draw.winners.map((winnerPubkey) => (
                        <li className="unlock-row" key={winnerPubkey}>
                          <span>🏆 {entrantLabel(winnerPubkey)}</span>
                          {draw.rewarded.includes(winnerPubkey) ? (
                            <span className="delivered-tag">Rewarded ✓</span>
                          ) : (
                            <button
                              className="secondary-button"
                              disabled={!sphere.isConnected || busyWinner !== null}
                              type="button"
                              onClick={() => void rewardDrawWinner(winnerPubkey)}
                            >
                              {busyWinner === winnerPubkey ? 'Sending…' : `Send ${amountLabel}`}
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                    <button className="secondary-button" type="button" onClick={() => void copyDrawRecord()}>
                      Copy draw record
                    </button>
                  </>
                ) : expired || card.expiresAt === null ? (
                  <>
                    <span>Run the fair draw</span>
                    <p>
                      {expired
                        ? 'The deadline has passed. '
                        : 'This drop is open-ended, proofs received up to this moment qualify. '}
                      Pact scans your Sphere inbox for qualifying proofs, then your wallet signs
                      the entrant list. That signature is deterministic, it seeds the draw and no
                      one, including you, can re-roll it.
                    </p>
                    <button
                      className="primary-button"
                      disabled={!sphere.isConnected || isDrawing}
                      type="button"
                      onClick={() => void runDraw()}
                    >
                      {isDrawing ? 'Collecting entrants…' : `Draw ${card.winners ?? 1} winner${(card.winners ?? 1) === 1 ? '' : 's'}`}
                    </button>
                  </>
                ) : (
                  <>
                    <span>Winners</span>
                    <p>
                      Proofs arrive in your Sphere messages. When the deadline passes, run the fair
                      draw here, or reward someone directly below.
                    </p>
                  </>
                )}

                <span>Direct reward</span>
                <div className="settle-row">
                  <input
                    className="settle-input"
                    maxLength={120}
                    placeholder="@nametag or public key"
                    type="text"
                    value={winnerInput}
                    onChange={(event) => {
                      setWinnerInput(event.target.value)
                      setFlowError('')
                    }}
                  />
                  <button
                    className="primary-button"
                    disabled={!sphere.isConnected || isBusy}
                    type="button"
                    onClick={() => void sendReward()}
                  >
                    {isBusy ? 'Waiting…' : 'Send reward'}
                  </button>
                </div>
                {rewardsSent.length > 0 ? (
                  <ul className="settle-list">
                    {rewardsSent.map((action) => (
                      <li key={action.id}>
                        {action.counterparty}, {amountLabel}
                        {action.transferRef ? ` · ref ${action.transferRef}` : ''}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}

            {card.type === 'gate' ? (
              <div className="settle-panel">
                <span>Incoming stakes</span>
                {cardIncoming.length > 0 ? (
                  <ul className="settle-list">
                    {cardIncoming.map((record) => (
                      <li className="unlock-row" key={record.id}>
                        <span>
                          {record.senderNametag
                            ? `@${record.senderNametag.replace(/^@/, '')}`
                            : shortenKey(record.senderPubkey)}{' '}
                          staked · {new Date(record.receivedAt).toLocaleString()}
                        </span>
                        {record.secretSentAt ? (
                          <span className="delivered-tag">Refunded ✓</span>
                        ) : (
                          <button
                            className="secondary-button"
                            disabled={busyIncomingId === record.id || !sphere.isConnected}
                            title="Send the stake back, reply-or-refund, kept honest"
                            type="button"
                            onClick={() => void refundStake(record)}
                          >
                            {busyIncomingId === record.id ? 'Refunding…' : 'Refund stake'}
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>
                    Stakes and messages arrive in your Sphere wallet. Payments received while
                    Pact is open are listed here, each with a one-click refund, so
                    reply-or-refund promises are easy to keep.
                  </p>
                )}
              </div>
            ) : null}

            {card.type === 'vault' ? (
              <div className="settle-panel">
                <span>
                  {isSlotVault
                    ? secret?.kind === 'slots'
                      ? `Codes: ${slotsLeft} of ${slotItems.length} left`
                      : `Codes: ${card.winners} spots`
                    : 'Content'}
                </span>

                <label className="auto-deliver-row">
                  <input
                    checked={autoDeliver}
                    type="checkbox"
                    onChange={(event) => onSetAutoDeliver(card.id, event.target.checked)}
                  />
                  <span>
                    <strong>Deliver automatically on payment</strong>
                    <small>
                      Pact drafts the right {isSlotVault ? 'code' : 'delivery'} the moment a
                      payment lands, live, or from your wallet history when you reopen Pact.
                      You confirm each sale with one tap in Sphere: that tap is Sphere making
                      sure it's really you, no app can send on your behalf without it.
                    </small>
                  </span>
                </label>

                {secret?.kind === 'single' ? (
                  <p className="secret-box">{secret.content}</p>
                ) : null}

                {secret?.kind === 'slots' ? (
                  <>
                    <ul className="settle-list slot-list">
                      {slotItems.map((slot, index) => (
                        <li
                          className={slot.deliveredTo ? 'slot-row delivered' : 'slot-row'}
                          key={`${index}-${slot.code}`}
                        >
                          <code>{slot.code}</code>
                          {slot.deliveredTo ? (
                            <span className="delivered-tag">
                              → {slot.deliveredTo.length > 20 ? shortenKey(slot.deliveredTo) : slot.deliveredTo}
                            </span>
                          ) : (
                            <span className="slot-free">available</span>
                          )}
                        </li>
                      ))}
                    </ul>
                    {slotsLeft === 0 ? (
                      <div className="soldout-row">
                        <strong>Sold out, every code is delivered.</strong>
                        {!card.archived ? (
                          <button className="secondary-button" type="button" onClick={onArchive}>
                            Archive card
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </>
                ) : null}

                {!secret ? (
                  <div className="secret-restore">
                    <p>
                      {isSlotVault
                        ? 'The codes are not on this device. Paste them again, one per line, to deliver from here.'
                        : 'The content is not on this device. Paste it again to deliver unlocks from here.'}
                    </p>
                    <textarea
                      className="detail-textarea"
                      maxLength={LIMITS.secret}
                      placeholder={isSlotVault ? 'WL-A7F3-K2\nWL-B812-Q9' : 'Vault content…'}
                      value={secretDraft}
                      onChange={(event) => setSecretDraft(event.target.value)}
                    />
                    <button
                      className="secondary-button"
                      disabled={!secretDraft.trim()}
                      type="button"
                      onClick={() => {
                        const text = secretDraft.trim()

                        if (isSlotVault) {
                          const codes = [
                            ...new Set(
                              text
                                .split('\n')
                                .map((line) => line.trim())
                                .filter((line) => line && line.length <= 120),
                            ),
                          ]

                          if (codes.length > 0) {
                            onSaveSecret(card.id, {
                              kind: 'slots',
                              items: codes.map((code) => ({ code })),
                            })
                          }
                        } else {
                          onSaveSecret(card.id, { kind: 'single', content: text })
                        }

                        setSecretDraft('')
                      }}
                    >
                      Save on this device
                    </button>
                  </div>
                ) : null}

                <span>Unlocks</span>
                {cardIncoming.length > 0 ? (
                  <ul className="settle-list">
                    {cardIncoming.map((record) => {
                      // Show what actually arrived, so a spoofed-memo underpayment
                      // can't pass for a real sale in this list.
                      const knownAmount =
                        record.amount && card.stake && record.coinId === card.stake.coinId
                      const underpaid =
                        knownAmount && !coversAmount(record.amount ?? '0', card.stake?.amount ?? '0')

                      return (
                        <li className="unlock-row" key={record.id}>
                          <span>
                            {record.senderNametag
                              ? `@${record.senderNametag.replace(/^@/, '')}`
                              : shortenKey(record.senderPubkey)}{' '}
                            paid
                            {knownAmount && card.stake
                              ? ` ${formatTokenAmount(record.amount ?? '0', card.stake.decimals, card.stake.symbol)}`
                              : ''}{' '}
                            · {new Date(record.receivedAt).toLocaleString()}
                            {underpaid ? (
                              <em className="underpaid-tag"> under the asking price</em>
                            ) : null}
                          </span>
                          {record.secretSentAt ? (
                            <span className="delivered-tag">Delivered ✓</span>
                          ) : (
                            <button
                              className="secondary-button"
                              disabled={busyIncomingId === record.id || !sphere.isConnected}
                              type="button"
                              onClick={() => void deliverSecret(record)}
                            >
                              {busyIncomingId === record.id ? 'Sending…' : 'Deliver via DM'}
                            </button>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                ) : (
                  <p>
                    Paid unlocks appear here on their own: live payments land instantly, and
                    anything paid while you were away is picked up from your wallet history
                    when you reopen Pact. You can always deliver manually below.
                  </p>
                )}

                <div className="settle-row">
                  <input
                    className="settle-input"
                    maxLength={120}
                    placeholder="Deliver to @nametag or public key"
                    type="text"
                    value={winnerInput}
                    onChange={(event) => {
                      setWinnerInput(event.target.value)
                      setFlowError('')
                    }}
                  />
                  <button
                    className="secondary-button"
                    disabled={!sphere.isConnected || isBusy}
                    type="button"
                    onClick={() => void deliverSecretManually()}
                  >
                    {isBusy ? 'Sending…' : 'Deliver'}
                  </button>
                </div>
              </div>
            ) : null}

            {card.type === 'attest' ? (
              <div className="settle-panel">
                <span>Verified co-signers: {attests.length}</span>
                <p>
                  Pact scans your Sphere inbox for co-signatures and verifies each one
                  cryptographically against this exact card. Forged or altered signatures are
                  simply dropped.
                </p>
                <div className="settle-row">
                  <button
                    className="primary-button"
                    disabled={!sphere.isConnected || isVerifyingAttests}
                    type="button"
                    onClick={() => void verifyCoSigners()}
                  >
                    {isVerifyingAttests ? 'Verifying signatures…' : 'Scan inbox & verify'}
                  </button>
                  {attests.length > 0 ? (
                    <button
                      className="secondary-button"
                      type="button"
                      onClick={() => void copyAttestList()}
                    >
                      Copy signer list
                    </button>
                  ) : null}
                </div>
                {attests.length > 0 ? (
                  <ul className="settle-list">
                    {attests.map((record) => (
                      <li className="unlock-row" key={record.signerPubkey}>
                        <span>
                          ✍{' '}
                          {record.signerNametag
                            ? `@${record.signerNametag.replace(/^@/, '')}`
                            : shortenKey(record.signerPubkey)}{' '}
                          · {new Date(record.signedAt).toLocaleString()}
                        </span>
                        <span className="delivered-tag">Verified ✓</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}

            {flowError ? (
              <p className="form-error" role="alert">
                {flowError}
              </p>
            ) : null}
          </div>
        ) : null}

        {/* ── Universal footer: Done always closes; owners also manage ──── */}
        <div className="modal-footer">
          {isOwner ? (
            <div className="footer-owner-actions">
              {!card.archived ? (
                <button className="secondary-button" type="button" onClick={onArchive}>
                  Archive
                </button>
              ) : null}
              <button className="danger-button" type="button" onClick={onRequestDelete}>
                Delete
              </button>
            </div>
          ) : null}
          <button className="primary-button footer-done" type="button" onClick={onClose}>
            Done
          </button>
        </div>
      </section>
    </div>
  )
}
