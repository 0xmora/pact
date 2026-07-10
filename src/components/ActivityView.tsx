import type { IncomingRecord, PactAction, PactCard } from '../lib/types'
import { formatTokenAmount } from '../lib/amounts'

type ActivityViewProps = {
  actions: PactAction[]
  incoming: IncomingRecord[]
  cardById: Map<string, PactCard>
  onOpenCard: (card: PactCard) => void
}

const actionTitles: Record<PactAction['kind'], string> = {
  proof_sent: 'Proof sent via Sphere DM',
  stake_sent: 'Stake sent',
  unlock_paid: 'Unlock paid',
  reward_sent: 'Reward sent',
  refund_sent: 'Stake refunded',
  secret_sent: 'Content delivered',
  attested: 'Co-signed with wallet key',
}

function formatTime(iso: string): string {
  const date = new Date(iso)

  if (Number.isNaN(date.getTime())) {
    return ''
  }

  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date)
}

type Entry = {
  key: string
  time: string
  title: string
  detail: string
  card: PactCard | null
}

export function ActivityView({ actions, incoming, cardById, onOpenCard }: ActivityViewProps) {
  const entries: Entry[] = [
    ...actions.map((action) => {
      const card = cardById.get(action.pactId) ?? null
      const amountText = action.amount
        ? formatTokenAmount(action.amount.amount, action.amount.decimals, action.amount.symbol)
        : ''
      const parts = [
        card ? `“${card.title}”` : 'Removed pact',
        action.counterparty ? `→ ${action.counterparty}` : '',
        amountText,
      ].filter(Boolean)

      return {
        key: `action-${action.id}`,
        time: action.createdAt,
        title: actionTitles[action.kind],
        detail: parts.join(' · '),
        card,
      }
    }),
    ...incoming.map((record) => {
      const card = cardById.get(record.pactId) ?? null
      const sender = record.senderNametag
        ? `@${record.senderNametag.replace(/^@/, '')}`
        : `${record.senderPubkey.slice(0, 10)}…`

      return {
        key: `incoming-${record.id}`,
        time: record.receivedAt,
        title: record.pactType === 'vault' ? 'Unlock payment received' : 'Stake received',
        detail: [card ? `“${card.title}”` : 'Removed pact', `from ${sender}`].join(' · '),
        card,
      }
    }),
  ].sort((a, b) => Date.parse(b.time) - Date.parse(a.time))

  if (entries.length === 0) {
    return (
      <div className="empty-state">
        <strong>No activity yet</strong>
        <p>Everything you send or receive through Sphere shows up here.</p>
      </div>
    )
  }

  return (
    <div className="activity-list">
      {entries.map((entry) => (
        <article className="activity-row" key={entry.key}>
          <div>
            <strong>{entry.title}</strong>
            <p>{entry.detail}</p>
          </div>
          <div className="activity-side">
            <span>{formatTime(entry.time)}</span>
            {entry.card ? (
              <button type="button" onClick={() => onOpenCard(entry.card as PactCard)}>
                open
              </button>
            ) : null}
          </div>
        </article>
      ))}
    </div>
  )
}
