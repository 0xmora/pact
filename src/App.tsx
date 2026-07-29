import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSphereConnect, type IncomingTransferEvent } from './hooks/useSphereConnect'
import { useFeed } from './hooks/useFeed'
import { CardGrid } from './components/CardGrid'
import { CreateModal } from './components/CreateModal'
import { DetailModal } from './components/DetailModal'
import { ActivityView } from './components/ActivityView'
import { Landing } from './components/Landing'
import { Profile } from './components/Profile'
import { Avatar } from './components/Avatar'
import type {
  AttestRecord,
  ClaimRecord,
  IncomingRecord,
  PactAction,
  PactCard,
  PactType,
  VaultContent,
} from './lib/types'
import type { DrawRecord } from './lib/draw'
import { coversAmount, formatTokenAmount, fromBaseUnits } from './lib/amounts'
import { displayCreator, isCardExpired, parsePactMemo, shortenKey, verifyCard } from './lib/pact'
import { templateLabel } from './lib/templates'
import { buildDeliveryDm, mergeClaims } from './lib/claims'
import { collectUnlockPayments, mergeIncoming } from './lib/history'
import { nextDeliverable, slotsLeft } from './lib/delivery'
import { isOutcomeUnknownError } from './lib/sphereErrors'
import { importFromHash } from './lib/share'
import {
  loadActions,
  loadAttests,
  loadAutoDeliver,
  loadCards,
  loadClaims,
  loadDraws,
  loadIncoming,
  loadSecrets,
  saveActions,
  saveAttests,
  saveAutoDeliver,
  saveCards,
  saveClaims,
  saveDraws,
  saveIncoming,
  saveSecrets,
} from './lib/storage'
import './App.css'

type View = 'about' | 'explore' | 'mine' | 'activity' | 'profile'
type TypeFilter = 'all' | PactType

type Toast = {
  id: number
  text: string
}

const typeFilters: { value: TypeFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'drop', label: 'Rewards' },
  { value: 'gate', label: 'Access' },
  { value: 'vault', label: 'Unlocks' },
  { value: 'attest', label: 'Attest' },
]

const intentOverlayCopy = {
  sign: {
    title: 'Signature requested',
    body: 'Sphere is asking you to approve a signature. Nothing is created or sent without it.',
  },
  send: {
    title: 'Transfer requested',
    body: 'Sphere is showing you the exact amount and recipient. Approve it there to continue.',
  },
  dm: {
    title: 'Message requested',
    body: 'Sphere is asking you to approve sending this message from your identity.',
  },
} as const

function App() {
  const [cards, setCards] = useState<PactCard[]>(loadCards)
  const [actions, setActions] = useState<PactAction[]>(loadActions)
  const [secrets, setSecrets] = useState<Record<string, VaultContent>>(loadSecrets)
  const [incoming, setIncoming] = useState<IncomingRecord[]>(loadIncoming)
  const [draws, setDraws] = useState<Record<string, DrawRecord>>(loadDraws)
  const [attests, setAttests] = useState<Record<string, AttestRecord[]>>(loadAttests)
  const [claims, setClaims] = useState<ClaimRecord[]>(loadClaims)
  const [autoDeliver, setAutoDeliver] = useState<Record<string, boolean>>(loadAutoDeliver)
  // First-time visitors land on the story; returning users go straight to cards.
  const [view, setView] = useState<View>(() => (loadCards().length > 0 ? 'explore' : 'about'))
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all')
  const [creatorFilter, setCreatorFilter] = useState<{ pubkey: string; label: string } | null>(null)
  const [sortMode, setSortMode] = useState<'newest' | 'value'>('newest')
  const [searchQuery, setSearchQuery] = useState('')
  const [balanceOpen, setBalanceOpen] = useState(false)
  const [pendingOpen, setPendingOpen] = useState(false)
  const [deliverBusy, setDeliverBusy] = useState(false)
  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const [detailCardId, setDetailCardId] = useState<string | null>(null)
  const [deleteCandidateId, setDeleteCandidateId] = useState<string | null>(null)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [now, setNow] = useState(() => Date.now())

  const feed = useFeed()

  const cardsRef = useRef(cards)
  cardsRef.current = cards
  const secretsRef = useRef(secrets)
  secretsRef.current = secrets
  const autoDeliverRef = useRef(autoDeliver)
  autoDeliverRef.current = autoDeliver
  const processedIncomingRef = useRef<Set<string>>(new Set())
  const toastCounter = useRef(0)

  const pushToast = useCallback((text: string) => {
    toastCounter.current += 1
    const id = toastCounter.current
    setToasts((current) => [...current.slice(-2), { id, text }])
    window.setTimeout(() => {
      setToasts((current) => current.filter((toast) => toast.id !== id))
    }, 5200)
  }, [])

  /** Live payment notices: match transfer memos to my cards. */
  const handleIncomingTransfer = useCallback(
    (event: IncomingTransferEvent) => {
      if (!event.memo) {
        return
      }

      const parsed = parsePactMemo(event.memo)

      if (!parsed) {
        return
      }

      const card = cardsRef.current.find((entry) => entry.id === parsed.pactId)

      if (!card) {
        return
      }

      const record: IncomingRecord = {
        id: crypto.randomUUID(),
        pactId: card.id,
        pactType: card.type,
        senderPubkey: event.senderPubkey,
        senderNametag: event.senderNametag,
        memo: event.memo,
        receivedAt: new Date().toISOString(),
        coinId: event.coinId,
        amount: event.amount,
      }

      // mergeIncoming keeps unlock payments unique per (card, buyer), so a live
      // event and a later history scan of the same payment never both deliver.
      setIncoming((current) => {
        const merged = mergeIncoming(current, [record])
        return merged.length === current.length ? current : merged
      })
      pushToast(
        parsed.kind === 'unlock'
          ? `Unlock payment received for “${card.title}”.`
          : `Payment received for “${card.title}”.`,
      )
    },
    [pushToast],
  )

  const sphere = useSphereConnect(handleIncomingTransfer)

  /* ── Persistence ─────────────────────────────────────────────────────── */
  useEffect(() => saveCards(cards), [cards])
  useEffect(() => saveActions(actions), [actions])
  useEffect(() => saveSecrets(secrets), [secrets])
  useEffect(() => saveIncoming(incoming), [incoming])
  useEffect(() => saveDraws(draws), [draws])
  useEffect(() => saveAttests(attests), [attests])
  useEffect(() => saveClaims(claims), [claims])
  useEffect(() => saveAutoDeliver(autoDeliver), [autoDeliver])

  /* ── Import signed cards from share links ────────────────────────────── */
  useEffect(() => {
    function runImport() {
      const result = importFromHash(window.location.hash)

      if (!result) {
        return
      }

      window.history.replaceState(null, '', window.location.pathname + window.location.search)

      if (!result.ok) {
        pushToast(
          result.reason === 'unverified'
            ? 'This Pact link failed signature verification and was rejected.'
            : 'This Pact link is not valid.',
        )
        return
      }

      const imported = result.card
      setCards((current) => {
        const existing = current.find((card) => card.id === imported.id)

        if (existing) {
          return current
        }

        return [imported, ...current]
      })
      setDetailCardId(imported.id)
      setView('explore')
      pushToast(`Pact imported, signed by ${displayCreator(imported.creator)}.`)
    }

    runImport()
    window.addEventListener('hashchange', runImport)
    return () => window.removeEventListener('hashchange', runImport)
  }, [pushToast])

  /* ── Countdown tick ──────────────────────────────────────────────────── */
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (sphere.error) {
      pushToast(sphere.error)
    }
  }, [pushToast, sphere.error])

  /* ── Derived state ───────────────────────────────────────────────────── */
  const myPubkey = sphere.identity?.chainPubkey.toLowerCase() ?? null

  /* ── One-time backfill: publish my local cards to the relays ─────────── */
  const didBackfill = useRef(false)
  useEffect(() => {
    if (didBackfill.current || feed.status !== 'live' || !myPubkey) {
      return
    }

    didBackfill.current = true
    const mine = cardsRef.current.filter((card) => card.creator.chainPubkey === myPubkey)

    if (mine.length > 0) {
      feed.backfill(mine)
    }
  }, [feed, myPubkey])

  /* ── Delivery: send one paid buyer the next code/content ─────────────────
   * Shared by auto-deliver (below) and the manual pending-signature panel in
   * the header, so both take the exact same guarded, coverage-checked path and
   * can never double-deliver a code. Returns what happened so callers can
   * message the user. */
  const deliverInFlight = useRef(false)

  async function deliverToBuyer(
    record: IncomingRecord,
  ): Promise<'sent' | 'skipped' | 'rejected' | 'unknown'> {
    if (deliverInFlight.current) {
      return 'skipped'
    }

    if (processedIncomingRef.current.has(record.id) || record.secretSentAt) {
      return 'skipped'
    }

    const card = cardsRef.current.find((entry) => entry.id === record.pactId)

    if (!card || card.type !== 'vault' || card.creator.chainPubkey !== myPubkey) {
      return 'skipped'
    }

    // When the received amount is known, it must cover the vault price and match
    // the coin, so a spoofed-memo underpayment never triggers delivery. Legacy
    // records without an amount fall back to trust (real received transfers).
    if (card.stake && record.amount !== undefined) {
      if (record.coinId !== card.stake.coinId || !coversAmount(record.amount, card.stake.amount)) {
        return 'skipped'
      }
    }

    const deliverable = nextDeliverable(secretsRef.current[card.id] ?? null)

    if (!deliverable) {
      return 'skipped'
    }

    const label = record.senderNametag
      ? `@${record.senderNametag.replace(/^@/, '')}`
      : record.senderPubkey
    const displayLabel = label.length > 20 ? shortenKey(label) : label

    deliverInFlight.current = true
    processedIncomingRef.current.add(record.id)

    try {
      await sphere.sendDm(record.senderPubkey, buildDeliveryDm(card, deliverable.content))

      if (deliverable.slotIndex !== null) {
        handleSlotDelivered(card.id, deliverable.slotIndex, label)
      }

      handleAction({
        id: crypto.randomUUID(),
        pactId: card.id,
        pactType: card.type,
        kind: 'secret_sent',
        createdAt: new Date().toISOString(),
        counterparty: displayLabel,
        actorPubkey: sphere.identity?.chainPubkey,
        actorNametag: sphere.identity?.nametag,
      })
      handleSecretDelivered(record.id)

      const left =
        deliverable.slotIndex !== null
          ? Math.max(slotsLeft(secretsRef.current[card.id] ?? null) - 1, 0)
          : 0
      pushToast(
        deliverable.slotIndex !== null
          ? `Delivered to ${displayLabel}. ${left} left.`
          : `Delivered to ${displayLabel}.`,
      )
      return 'sent'
    } catch (error) {
      if (isOutcomeUnknownError(error)) {
        // The DM reached the wallet and the answer was lost, so it may already
        // be in the buyer's inbox. Stay marked as processed: auto-delivery must
        // not re-fire on its own. The creator reconciles in Sphere and can
        // still deliver by hand from the card if it never arrived.
        return 'unknown'
      }

      // Wallet didn't approve (or popup blocked): leave it for another attempt.
      processedIncomingRef.current.delete(record.id)
      return 'rejected'
    } finally {
      deliverInFlight.current = false
    }
  }

  /* ── Auto-deliver: the moment a buyer pays, send them the next code ───── */
  useEffect(() => {
    if (deliverInFlight.current || !myPubkey || !sphere.isConnected) {
      return
    }

    // One at a time, so two payments never grab the same code.
    const pending = incoming.find((record) => {
      if (processedIncomingRef.current.has(record.id) || record.secretSentAt) {
        return false
      }

      const memo = parsePactMemo(record.memo)

      if (!memo || memo.kind !== 'unlock') {
        return false
      }

      const card = cardsRef.current.find((entry) => entry.id === record.pactId)

      if (!card || card.type !== 'vault' || card.creator.chainPubkey !== myPubkey) {
        return false
      }

      if (autoDeliverRef.current[card.id] === false) {
        return false
      }

      if (card.stake && record.amount !== undefined) {
        if (record.coinId !== card.stake.coinId || !coversAmount(record.amount, card.stake.amount)) {
          return false
        }
      }

      return nextDeliverable(secretsRef.current[card.id] ?? null) !== null
    })

    if (!pending) {
      return
    }

    const displayLabel = pending.senderNametag
      ? `@${pending.senderNametag.replace(/^@/, '')}`
      : shortenKey(pending.senderPubkey)

    void deliverToBuyer(pending).then((result) => {
      if (result === 'rejected') {
        pushToast(`Payment from ${displayLabel}, deliver it from the ✍ badge by your profile.`)
      }

      if (result === 'unknown') {
        pushToast(
          `Sphere lost track of the delivery to ${displayLabel}. Check your Sphere messages before sending it again.`,
        )
      }
    })
    // deliverToBuyer is guarded by the in-flight + processed refs, so the
    // effect's identity churn can't cause double-delivery.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incoming, myPubkey, sphere])

  /* ── Reconcile paid unlocks from wallet history ──────────────────────────
   * The live transfer event only fires while the app is open, so payments that
   * landed while the creator was away were invisible to auto-deliver. Scanning
   * the authoritative wallet history on connect + every 45s catches every real
   * paid unlock and feeds it into the same delivery pipeline. */
  const reconcileBusy = useRef(false)
  useEffect(() => {
    if (!sphere.isConnected || !myPubkey) {
      return
    }

    const myVaultIds = new Set(
      cardsRef.current
        .filter((card) => card.type === 'vault' && card.creator.chainPubkey === myPubkey)
        .map((card) => card.id),
    )

    if (myVaultIds.size === 0) {
      return
    }

    let cancelled = false

    const reconcile = async () => {
      if (reconcileBusy.current) {
        return
      }

      reconcileBusy.current = true

      try {
        const found = await collectUnlockPayments(sphere.query, myVaultIds)

        if (!cancelled && found.length > 0) {
          setIncoming((current) => {
            const merged = mergeIncoming(current, found)
            return merged.length === current.length ? current : merged
          })
        }
      } catch {
        // History is an enhancement; the live event path still runs.
      } finally {
        reconcileBusy.current = false
      }
    }

    void reconcile()
    const timer = window.setInterval(() => void reconcile(), 45_000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [cards, myPubkey, sphere.isConnected, sphere.query])

  /**
   * Paid unlocks for my own vaults that are waiting for me to sign the delivery
   * DM. Drives the header badge + pending-signature popover. Slot vaults are
   * capped by codes actually left on this device, so the count never promises a
   * delivery I can't make; underpayments and archived cards are excluded.
   */
  const pendingDeliveries = useMemo(() => {
    if (!myPubkey) {
      return [] as { record: IncomingRecord; card: PactCard }[]
    }

    const out: { record: IncomingRecord; card: PactCard }[] = []
    const codesLeft = new Map<string, number>()

    for (const record of incoming) {
      if (record.secretSentAt) {
        continue
      }

      const memo = parsePactMemo(record.memo)

      if (!memo || memo.kind !== 'unlock') {
        continue
      }

      const card = cards.find((entry) => entry.id === record.pactId)

      if (
        !card ||
        card.type !== 'vault' ||
        card.archived ||
        card.creator.chainPubkey !== myPubkey
      ) {
        continue
      }

      if (card.stake && record.amount !== undefined) {
        if (record.coinId !== card.stake.coinId || !coversAmount(record.amount, card.stake.amount)) {
          continue
        }
      }

      const secret = secrets[card.id] ?? null

      if (!secret) {
        continue
      }

      if (secret.kind === 'slots') {
        const left = codesLeft.get(card.id) ?? slotsLeft(secret)

        if (left <= 0) {
          continue
        }

        codesLeft.set(card.id, left - 1)
      }

      out.push({ record, card })
    }

    return out
  }, [cards, incoming, myPubkey, secrets])

  const pendingDeliveriesRef = useRef(pendingDeliveries)
  pendingDeliveriesRef.current = pendingDeliveries

  /** Deliver one waiting buyer, with a friendly message on wallet rejection. */
  async function deliverOnePending(record: IncomingRecord) {
    setDeliverBusy(true)

    try {
      const result = await deliverToBuyer(record)

      if (result === 'rejected') {
        pushToast('That delivery needs your approval in Sphere.')
      }

      if (result === 'unknown') {
        pushToast('Sphere lost track of that delivery. Check your Sphere messages before retrying.')
      }
    } finally {
      setDeliverBusy(false)
    }
  }

  /** Walk every waiting delivery, one Sphere approval after another. */
  async function deliverAllPending() {
    setDeliverBusy(true)

    try {
      for (const { record } of pendingDeliveriesRef.current) {
        const result = await deliverToBuyer(record)

        if (result === 'rejected') {
          pushToast('Delivery needs your approval in Sphere. Stopped here.')
          break
        }

        // Unknown outcome: stop the batch rather than walk on. Every later
        // delivery is still queued, and the creator reconciles this one first.
        if (result === 'unknown') {
          pushToast('Sphere lost track of that delivery. Check your Sphere messages. Stopped here.')
          break
        }
      }
    } finally {
      setDeliverBusy(false)
    }
  }

  /**
   * Everything this client knows about: local cards plus the live feed from
   * Unicity's relays, deduped by id. The local copy wins so your own edits,
   * archive flags, and vault content stay authoritative over any relay echo.
   */
  const allCards = useMemo(() => {
    const byId = new Map<string, PactCard>()

    for (const card of feed.feedCards) {
      byId.set(card.id, card)
    }

    for (const card of cards) {
      byId.set(card.id, card)
    }

    return [...byId.values()]
  }, [cards, feed.feedCards])

  const verifiedIds = useMemo(() => {
    const verified = new Set<string>()

    for (const card of allCards) {
      if (verifyCard(card)) {
        verified.add(card.id)
      }
    }

    return verified
  }, [allCards])

  /** coinId → USD price per whole unit, from my own wallet's assets. */
  const priceByCoin = useMemo(() => {
    const map: Record<string, number> = {}

    for (const asset of sphere.assets) {
      if (typeof asset.priceUsd === 'number' && asset.priceUsd > 0) {
        map[asset.coinId] = asset.priceUsd
      } else if (typeof asset.fiatValueUsd === 'number' && asset.fiatValueUsd > 0) {
        const human = Number(fromBaseUnits(asset.totalAmount, asset.decimals))

        if (human > 0) {
          map[asset.coinId] = asset.fiatValueUsd / human
        }
      }
    }

    return map
  }, [sphere.assets])

  /** Up to 5 wallet tokens, richest first, for the balance popover. */
  const topAssets = useMemo(() => {
    const value = (a: (typeof sphere.assets)[number]): number =>
      typeof a.fiatValueUsd === 'number'
        ? a.fiatValueUsd
        : Number(fromBaseUnits(a.totalAmount, a.decimals))

    return [...sphere.assets].sort((a, b) => value(b) - value(a)).slice(0, 5)
  }, [sphere.assets])

  const visibleCards = useMemo(() => {
    let source =
      view === 'mine'
        ? cards.filter((card) => myPubkey !== null && card.creator.chainPubkey === myPubkey)
        : allCards.filter((card) => !card.archived)

    if (creatorFilter) {
      source = source.filter((card) => card.creator.chainPubkey === creatorFilter.pubkey)
    }

    const filtered = typeFilter === 'all' ? source : source.filter((card) => card.type === typeFilter)
    const query = searchQuery.trim().toLowerCase()

    const searched = query
      ? filtered.filter((card) =>
          [
            card.title,
            card.condition,
            card.stake?.symbol ?? '',
            card.type,
            templateLabel(card.template, card.type),
            displayCreator(card.creator),
          ]
            .join(' ')
            .toLowerCase()
            .includes(query),
        )
      : filtered

    // Sort order: live first, then expired, then archived.
    const weight = (card: PactCard): number => {
      if (card.archived) {
        return 2
      }

      return isCardExpired(card, now) ? 1 : 0
    }

    // Worth to one participant: reward per winner (drop) or the stake/price
    // (gate/vault). USD-accurate when the token's price is known, otherwise
    // ranked by the raw per-person token amount (so $50/5 beats $50/8).
    const perPersonValue = (card: PactCard): number => {
      if (!card.stake) {
        return -1
      }

      const base = Number(fromBaseUnits(card.stake.amount, card.stake.decimals))
      const perPerson =
        card.type === 'drop' && card.winners ? base / card.winners : base
      const unitPrice = priceByCoin[card.stake.coinId]
      return perPerson * (unitPrice ?? 1)
    }

    return [...searched].sort((a, b) => {
      const diff = weight(a) - weight(b)

      if (diff !== 0) {
        return diff
      }

      if (sortMode === 'value') {
        const byValue = perPersonValue(b) - perPersonValue(a)

        if (byValue !== 0) {
          return byValue
        }
      }

      return Date.parse(b.createdAt) - Date.parse(a.createdAt)
    })
  }, [allCards, cards, creatorFilter, myPubkey, now, priceByCoin, searchQuery, sortMode, typeFilter, view])

  const cardById = useMemo(() => new Map(allCards.map((card) => [card.id, card])), [allCards])

  /**
   * "Spots left" per card. For my own slot vaults the number is authoritative
   * (from my local codes); for everyone else's it's the creator's broadcast.
   */
  const remainingById = useMemo(() => {
    const map: Record<string, number> = { ...feed.remainingById }

    for (const card of cards) {
      if (
        card.type === 'vault' &&
        typeof card.winners === 'number' &&
        card.creator.chainPubkey === myPubkey
      ) {
        const secret = secrets[card.id]

        if (secret?.kind === 'slots') {
          map[card.id] = slotsLeft(secret)
        }
      }
    }

    return map
  }, [cards, feed.remainingById, myPubkey, secrets])

  const detailCard = detailCardId ? (cardById.get(detailCardId) ?? null) : null
  const deleteCandidate = deleteCandidateId ? (cardById.get(deleteCandidateId) ?? null) : null
  const detailActions = useMemo(
    () =>
      detailCard
        ? actions.filter(
            (action) =>
              action.pactId === detailCard.id &&
              (action.actorPubkey === undefined || action.actorPubkey.toLowerCase() === myPubkey),
          )
        : [],
    [actions, detailCard, myPubkey],
  )

  const primaryAsset = sphere.assets[0] ?? null
  const balanceRef = useRef<HTMLDivElement>(null)

  // Close the balance popover on outside-click or Escape.
  useEffect(() => {
    if (!balanceOpen) {
      return
    }

    const onPointer = (event: MouseEvent) => {
      if (balanceRef.current && !balanceRef.current.contains(event.target as Node)) {
        setBalanceOpen(false)
      }
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setBalanceOpen(false)
      }
    }

    window.addEventListener('mousedown', onPointer)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onPointer)
      window.removeEventListener('keydown', onKey)
    }
  }, [balanceOpen])

  const pendingRef = useRef<HTMLDivElement>(null)

  // Close the pending-signature popover on outside-click or Escape.
  useEffect(() => {
    if (!pendingOpen) {
      return
    }

    const onPointer = (event: MouseEvent) => {
      if (pendingRef.current && !pendingRef.current.contains(event.target as Node)) {
        setPendingOpen(false)
      }
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPendingOpen(false)
      }
    }

    window.addEventListener('mousedown', onPointer)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onPointer)
      window.removeEventListener('keydown', onKey)
    }
  }, [pendingOpen])

  // Once every waiting delivery is signed, close the popover on its own.
  useEffect(() => {
    if (pendingOpen && pendingDeliveries.length === 0) {
      setPendingOpen(false)
    }
  }, [pendingDeliveries.length, pendingOpen])

  /* ── Mutations ───────────────────────────────────────────────────────── */
  function handleCreated(card: PactCard, secret: VaultContent | null) {
    setCards((current) => [card, ...current])

    if (secret) {
      setSecrets((current) => ({ ...current, [card.id]: secret }))
    }

    // Publish to the Unicity relays so everyone can discover it. Slot vaults
    // seed the live "spots left" count with the full total.
    const initialRemaining =
      secret?.kind === 'slots' ? secret.items.length : undefined
    feed.publish(card, initialRemaining)

    setIsCreateOpen(false)
    setDetailCardId(card.id)
    setView('mine')
    pushToast('Pact signed and published to the network.')
  }

  function handleAction(action: PactAction) {
    setActions((current) => [action, ...current])
    void sphere.refreshAssets()
  }

  function handleSecretDelivered(incomingId: string) {
    setIncoming((current) =>
      current.map((record) =>
        record.id === incomingId
          ? { ...record, secretSentAt: new Date().toISOString() }
          : record,
      ),
    )
  }

  function handleSaveSecret(pactId: string, secret: VaultContent) {
    setSecrets((current) => ({ ...current, [pactId]: secret }))
    pushToast('Content saved on this device.')
  }

  function handleSetAutoDeliver(pactId: string, enabled: boolean) {
    setAutoDeliver((current) => ({ ...current, [pactId]: enabled }))
  }

  /**
   * Mark one slot code as delivered, then broadcast the new "spots left" to the
   * feed so buyers see the count drop. Sold-out (0 left) closes the card.
   */
  function handleSlotDelivered(pactId: string, slotIndex: number, deliveredTo: string) {
    setSecrets((current) => {
      const content = current[pactId]

      if (!content || content.kind !== 'slots' || !content.items[slotIndex]) {
        return current
      }

      const items = content.items.map((slot, index) =>
        index === slotIndex
          ? { ...slot, deliveredTo, deliveredAt: new Date().toISOString() }
          : slot,
      )
      const next = { kind: 'slots' as const, items }

      const card = cardsRef.current.find((entry) => entry.id === pactId)
      const left = slotsLeft(next)

      if (card) {
        if (left <= 0) {
          feed.close(card)
        } else {
          feed.publish(card, left)
        }
      }

      return { ...current, [pactId]: next }
    })
  }

  function handleMergeClaims(incomingClaims: ClaimRecord[]) {
    setClaims((current) => mergeClaims(current, incomingClaims))
  }

  /** Show every card by one creator. "by you" routes to My Pacts instead. */
  function handleFilterCreator(pubkey: string, label: string, isMine: boolean) {
    setTypeFilter('all')
    setSearchQuery('')

    if (isMine) {
      setCreatorFilter(null)
      setView('mine')
      return
    }

    setCreatorFilter({ pubkey, label })
    setView('explore')
  }

  function handleSaveDraw(record: DrawRecord) {
    setDraws((current) => ({ ...current, [record.pactId]: record }))
  }

  function handleSaveAttests(pactId: string, records: AttestRecord[]) {
    setAttests((current) => ({ ...current, [pactId]: records }))
  }

  function handleWinnerRewarded(pactId: string, winnerPubkey: string) {
    setDraws((current) => {
      const record = current[pactId]

      if (!record || record.rewarded.includes(winnerPubkey)) {
        return current
      }

      return {
        ...current,
        [pactId]: { ...record, rewarded: [...record.rewarded, winnerPubkey] },
      }
    })
  }

  function handleArchive() {
    if (!detailCard) {
      return
    }

    const archived: PactCard = {
      ...detailCard,
      archived: true,
      archivedAt: new Date().toISOString(),
    }
    setCards((current) => current.map((card) => (card.id === detailCard.id ? archived : card)))
    // Tell the network it's closed so it drops out of everyone's feed.
    feed.close(archived)
    pushToast('Pact archived and closed on the network.')
  }

  function confirmDelete() {
    if (!deleteCandidate) {
      return
    }

    const id = deleteCandidate.id
    // Best-effort takedown from the network (only affects our own published copy).
    feed.remove(deleteCandidate)
    setCards((current) => current.filter((card) => card.id !== id))
    setActions((current) => current.filter((action) => action.pactId !== id))
    setIncoming((current) => current.filter((record) => record.pactId !== id))
    setSecrets((current) => {
      const next = { ...current }
      delete next[id]
      return next
    })
    setDraws((current) => {
      const next = { ...current }
      delete next[id]
      return next
    })
    setAttests((current) => {
      const next = { ...current }
      delete next[id]
      return next
    })
    setDeleteCandidateId(null)

    if (detailCardId === id) {
      setDetailCardId(null)
    }

    pushToast('Pact deleted from this device.')
  }

  const isDetailOwner =
    detailCard !== null && myPubkey !== null && detailCard.creator.chainPubkey === myPubkey

  /* ── Render ──────────────────────────────────────────────────────────── */
  return (
    <div className="pact-app">
      <header className="app-header">
        <button
          aria-label="About Pact"
          className="brand"
          type="button"
          onClick={() => setView('about')}
        >
          <img alt="" className="brand-logo" src="/pact-logo.svg" />
          <span className="brand-word">PACT</span>
        </button>

        <nav className="app-nav" aria-label="Views">
          <button
            className={view === 'explore' ? 'nav-tab active' : 'nav-tab'}
            type="button"
            onClick={() => setView('explore')}
          >
            Explore
          </button>
          <button
            className={view === 'mine' ? 'nav-tab active' : 'nav-tab'}
            type="button"
            onClick={() => setView('mine')}
          >
            My Pacts
          </button>
          <button
            className={view === 'activity' ? 'nav-tab active' : 'nav-tab'}
            type="button"
            onClick={() => setView('activity')}
          >
            Activity
          </button>
        </nav>

        <div className="header-actions">
          <button className="create-button" type="button" onClick={() => setIsCreateOpen(true)}>
            + New Pact
          </button>
          {sphere.isConnected && sphere.identity ? (
            <>
              {primaryAsset ? (
                <div className="balance-wrap" ref={balanceRef}>
                  <button
                    aria-expanded={balanceOpen}
                    aria-haspopup="true"
                    className={balanceOpen ? 'balance-chip open' : 'balance-chip'}
                    title="Show your top wallet tokens"
                    type="button"
                    onClick={() => setBalanceOpen((open) => !open)}
                  >
                    {formatTokenAmount(
                      primaryAsset.totalAmount,
                      primaryAsset.decimals,
                      primaryAsset.symbol,
                    )}
                    <span className="balance-caret" aria-hidden="true">
                      ▾
                    </span>
                  </button>
                  {balanceOpen ? (
                    <div className="balance-popover" role="menu">
                      <p className="balance-popover-head">Top wallet tokens</p>
                      <ul>
                        {topAssets.map((asset) => (
                          <li key={asset.coinId}>
                            {asset.iconUrl ? (
                              <img alt="" className="token-icon" src={asset.iconUrl} />
                            ) : (
                              <span className="token-icon token-glyph" aria-hidden="true">
                                ◈
                              </span>
                            )}
                            <span className="token-symbol">{asset.symbol}</span>
                            <span className="token-amount">
                              {formatTokenAmount(asset.totalAmount, asset.decimals, '')}
                              {typeof asset.fiatValueUsd === 'number' ? (
                                <em className="token-usd">
                                  ${asset.fiatValueUsd.toLocaleString(undefined, {
                                    maximumFractionDigits: 2,
                                  })}
                                </em>
                              ) : null}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
              ) : null}
              <div className="identity-chip" ref={pendingRef}>
                <div className="identity-lead">
                  <button
                    className="identity-name"
                    title="Open your profile"
                    type="button"
                    onClick={() => setView('profile')}
                  >
                    <Avatar
                      className="identity-avatar"
                      nametag={sphere.identity.nametag}
                      pubkey={sphere.identity.chainPubkey}
                      size={26}
                    />
                    {displayCreator({ chainPubkey: sphere.identity.chainPubkey, nametag: sphere.identity.nametag })}
                  </button>
                  {pendingDeliveries.length > 0 ? (
                    <button
                      aria-label={`${pendingDeliveries.length} deliveries waiting for your signature`}
                      className={pendingOpen ? 'pending-badge open' : 'pending-badge'}
                      title="Deliveries waiting for your signature"
                      type="button"
                      onClick={() => setPendingOpen((open) => !open)}
                    >
                      {pendingDeliveries.length}
                    </button>
                  ) : null}
                </div>
                <button className="identity-disconnect" type="button" onClick={() => void sphere.disconnect()}>
                  disconnect
                </button>

                {pendingOpen && pendingDeliveries.length > 0 ? (
                  <div className="pending-popover" role="menu">
                    <div className="pending-popover-head">
                      <strong>
                        ✍ {pendingDeliveries.length} waiting to sign
                      </strong>
                      <button
                        className="deliver-all"
                        disabled={deliverBusy}
                        type="button"
                        onClick={() => void deliverAllPending()}
                      >
                        {deliverBusy ? 'Signing…' : 'Deliver all'}
                      </button>
                    </div>
                    <p className="pending-popover-sub">
                      Each buyer already paid. One tap in Sphere sends them the code.
                    </p>
                    <ul>
                      {pendingDeliveries.map(({ record, card }) => (
                        <li key={record.id}>
                          <Avatar
                            nametag={record.senderNametag}
                            pubkey={record.senderPubkey}
                            size={30}
                          />
                          <div className="pending-who">
                            <span>
                              {record.senderNametag
                                ? `@${record.senderNametag.replace(/^@/, '')}`
                                : shortenKey(record.senderPubkey)}
                            </span>
                            <em>{card.title}</em>
                          </div>
                          <button
                            className="pending-sign"
                            disabled={deliverBusy}
                            type="button"
                            onClick={() => void deliverOnePending(record)}
                          >
                            {deliverBusy ? '…' : 'Sign & deliver'}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            </>
          ) : (
            <button
              className="connect-button"
              disabled={sphere.isConnecting || sphere.isAutoConnecting}
              type="button"
              onClick={() => void sphere.connect()}
            >
              {sphere.isConnecting ? 'Connecting…' : 'Connect Sphere'}
            </button>
          )}
        </div>
      </header>

      {/* Connect 2.1 keeps the session alive through a lock, so the app stays
       *  usable for browsing and verifying while every wallet call refuses. */}
      {sphere.isWalletLocked ? (
        <div className="locked-banner" role="status">
          <strong>Sphere is locked.</strong> Unlock your wallet to sign, send, and deliver —
          browsing and signature checks keep working, and your session stays connected.
        </div>
      ) : null}

      {view === 'explore' || view === 'mine' ? (
        <div className="toolbar">
          <div className="filter-row" aria-label="Filter by type">
            {typeFilters.map((filter) => (
              <button
                className={typeFilter === filter.value ? 'filter-chip active' : 'filter-chip'}
                key={filter.value}
                type="button"
                onClick={() => setTypeFilter(filter.value)}
              >
                {filter.label}
              </button>
            ))}
            {creatorFilter ? (
              <button
                className="filter-chip creator-chip"
                title="Clear creator filter"
                type="button"
                onClick={() => setCreatorFilter(null)}
              >
                cards by {creatorFilter.label} ×
              </button>
            ) : null}
          </div>
          <div className="sort-row" aria-label="Sort order">
            <span className="sort-label">Sort</span>
            <button
              className={sortMode === 'newest' ? 'sort-chip active' : 'sort-chip'}
              type="button"
              onClick={() => setSortMode('newest')}
            >
              Newest
            </button>
            <button
              className={sortMode === 'value' ? 'sort-chip active' : 'sort-chip'}
              title="Rank by reward value per person"
              type="button"
              onClick={() => setSortMode('value')}
            >
              Top value
            </button>
          </div>
          <span
            className={`feed-status ${feed.status}`}
            title={
              feed.status === 'live'
                ? 'Connected to the Unicity network'
                : feed.status === 'connecting'
                  ? 'Connecting to the Unicity network…'
                  : 'Offline, showing cached pacts'
            }
          >
            <span className="feed-dot" aria-hidden="true" />
            {feed.status === 'live' ? 'Live' : feed.status === 'connecting' ? 'Connecting…' : 'Offline'}
          </span>
          <label className="search-box">
            <span className="sr-only">Search pacts</span>
            <input
              placeholder="Search pacts…"
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
            />
          </label>
        </div>
      ) : null}

      <main className="app-main">
        {view === 'about' ? (
          <Landing
            sphere={sphere}
            onCreate={() => setIsCreateOpen(true)}
            onEnterApp={() => setView('explore')}
          />
        ) : view === 'profile' ? (
          <Profile
            actions={actions}
            cards={cards}
            claims={claims}
            sphere={sphere}
            onMergeClaims={handleMergeClaims}
            onOpenCard={(pactId) => setDetailCardId(pactId)}
            onToast={pushToast}
          />
        ) : view === 'activity' ? (
          <ActivityView
            actions={actions}
            cardById={cardById}
            incoming={incoming}
            onOpenCard={(card) => setDetailCardId(card.id)}
          />
        ) : visibleCards.length > 0 ? (
          <CardGrid
            cards={visibleCards}
            myPubkey={myPubkey}
            now={now}
            remainingById={remainingById}
            verifiedIds={verifiedIds}
            onFilterCreator={handleFilterCreator}
            onOpen={(card) => setDetailCardId(card.id)}
          />
        ) : (
          <div className="empty-state">
            {cards.length === 0 ? (
              <>
                <img alt="" className="hero-seal" src="/pact-logo.svg" />
                <strong>No pacts here yet</strong>
                <p>
                  Create your first signed card, or open a Pact link someone shared with you, it will be verified and appear right here.
                </p>
                <div className="empty-actions">
                  {sphere.isConnected ? (
                    <button className="create-button" type="button" onClick={() => setIsCreateOpen(true)}>
                      + Create a Pact
                    </button>
                  ) : (
                    <button
                      className="connect-button"
                      disabled={sphere.isConnecting || sphere.isAutoConnecting}
                      type="button"
                      onClick={() => void sphere.connect()}
                    >
                      {sphere.isConnecting ? 'Connecting…' : 'Connect Sphere'}
                    </button>
                  )}
                  <button className="secondary-button" type="button" onClick={() => setView('about')}>
                    How Pact works
                  </button>
                </div>
              </>
            ) : view === 'mine' && !sphere.isConnected ? (
              <>
                <strong>Connect Sphere</strong>
                <p>Your pacts are tied to your Sphere identity.</p>
              </>
            ) : creatorFilter ? (
              <>
                <strong>No pacts by {creatorFilter.label}</strong>
                <p>They haven't published anything you can see here yet.</p>
                <button
                  className="secondary-button"
                  type="button"
                  onClick={() => setCreatorFilter(null)}
                >
                  Show everything
                </button>
              </>
            ) : (
              <>
                <strong>Nothing matches</strong>
                <p>Try a different filter or search.</p>
                <button
                  className="secondary-button"
                  type="button"
                  onClick={() => {
                    setSearchQuery('')
                    setTypeFilter('all')
                  }}
                >
                  Show everything
                </button>
              </>
            )}
          </div>
        )}
      </main>

      {isCreateOpen ? (
        <CreateModal
          sphere={sphere}
          onClose={() => setIsCreateOpen(false)}
          onCreated={handleCreated}
        />
      ) : null}

      {detailCard ? (
        <DetailModal
          actions={detailActions}
          attests={attests[detailCard.id] ?? []}
          card={detailCard}
          draw={draws[detailCard.id] ?? null}
          autoDeliver={autoDeliver[detailCard.id] !== false}
          incoming={incoming}
          isOwner={isDetailOwner}
          now={now}
          remaining={remainingById[detailCard.id]}
          secret={secrets[detailCard.id] ?? null}
          sphere={sphere}
          verified={verifiedIds.has(detailCard.id)}
          onAction={handleAction}
          onArchive={handleArchive}
          onClose={() => setDetailCardId(null)}
          onFilterCreator={(pubkey, label) => {
            setDetailCardId(null)
            handleFilterCreator(pubkey, label, isDetailOwner)
          }}
          onRequestDelete={() => setDeleteCandidateId(detailCard.id)}
          onSaveAttests={handleSaveAttests}
          onSaveDraw={handleSaveDraw}
          onSaveSecret={handleSaveSecret}
          onSecretDelivered={handleSecretDelivered}
          onSetAutoDeliver={handleSetAutoDeliver}
          onSlotDelivered={handleSlotDelivered}
          onToast={pushToast}
          onWinnerRewarded={handleWinnerRewarded}
        />
      ) : null}

      {deleteCandidate ? (
        <div className="modal-backdrop" role="presentation" onClick={() => setDeleteCandidateId(null)}>
          <section
            aria-labelledby="delete-title"
            aria-modal="true"
            className="modal-panel confirm-panel"
            role="dialog"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <h2 id="delete-title">Delete this Pact?</h2>
                <p>
                  “{deleteCandidate.title}” and its local records are removed from this device.
                  Copies imported by others keep working.
                </p>
              </div>
            </div>
            <div className="modal-actions">
              <button className="secondary-button" type="button" onClick={() => setDeleteCandidateId(null)}>
                Cancel
              </button>
              <button className="danger-button" type="button" onClick={confirmDelete}>
                Delete
              </button>
            </div>
          </section>
        </div>
      ) : null}

      {sphere.pendingIntent ? (
        <div aria-live="assertive" className="wallet-overlay" role="status">
          <div className="wallet-overlay-panel">
            <img alt="" className="wallet-overlay-seal" src="/pact-logo.svg" />
            <strong>{intentOverlayCopy[sphere.pendingIntent].title}</strong>
            <p>{intentOverlayCopy[sphere.pendingIntent].body}</p>
            <span>
              {sphere.transport === 'extension'
                ? 'Open the Sphere extension if it did not pop up.'
                : sphere.transport === 'popup'
                  ? 'Check the Sphere window, it may be behind this tab.'
                  : 'The approval appears in your Sphere wallet.'}
            </span>
          </div>
        </div>
      ) : null}

      <div aria-live="polite" className="toast-stack">
        {toasts.map((toast) => (
          <p className="toast" key={toast.id}>
            {toast.text}
          </p>
        ))}
      </div>
    </div>
  )
}

export default App
