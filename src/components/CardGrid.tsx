import type { PactCard } from '../lib/types'
import { formatTokenAmount } from '../lib/amounts'
import { displayCreator, formatTimeLeft, isCardExpired } from '../lib/pact'
import { amountCaption, templateLabel } from '../lib/templates'

type CardGridProps = {
  cards: PactCard[]
  now: number
  myPubkey: string | null
  remainingById: Record<string, number>
  verifiedIds: ReadonlySet<string>
  onOpen: (card: PactCard) => void
  onFilterCreator: (pubkey: string, label: string, isMine: boolean) => void
}

/** "· 2 spots" (total) or "· 1 of 2 left" once the creator has broadcast a count. */
function spotSuffix(card: PactCard, remainingById: Record<string, number>): string {
  if (card.type !== 'vault' || typeof card.winners !== 'number') {
    return ''
  }

  const remaining = remainingById[card.id]

  if (typeof remaining === 'number' && remaining < card.winners) {
    return ` · ${remaining} of ${card.winners} left`
  }

  return ` · ${card.winners} spot${card.winners === 1 ? '' : 's'}`
}

export function CardGrid({
  cards,
  now,
  myPubkey,
  remainingById,
  verifiedIds,
  onOpen,
  onFilterCreator,
}: CardGridProps) {
  return (
    <div className="card-grid">
      {cards.map((card) => {
        const isMine = myPubkey !== null && card.creator.chainPubkey === myPubkey
        const expired = isCardExpired(card, now)
        const caption = amountCaption(card.template, card.type)

        return (
          <article
            aria-label={`Open ${card.title}`}
            className={`pact-card ${card.type}${expired ? ' expired' : ''}${card.archived ? ' archived' : ''}`}
            key={card.id}
            role="button"
            tabIndex={0}
            onClick={() => onOpen(card)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onOpen(card)
              }
            }}
          >
            <div className="card-top">
              <span className={`type-badge ${card.type}`}>
                {templateLabel(card.template, card.type)}
              </span>
              <span className="card-time">{card.archived ? 'archived' : formatTimeLeft(card, now)}</span>
            </div>

            <h2 className="card-title">{card.title}</h2>
            <p className="card-condition">{card.condition}</p>

            <div className="card-bottom">
              <div className="card-amount">
                {card.stake ? (
                  <>
                    <strong>
                      {formatTokenAmount(card.stake.amount, card.stake.decimals, card.stake.symbol)}
                    </strong>
                    <span>
                      {caption}
                      {card.type === 'drop' && card.winners ? ` · ${card.winners} winners` : ''}
                      {spotSuffix(card, remainingById)}
                    </span>
                  </>
                ) : (
                  <>
                    <strong className="cosign-mark">✍ Co-sign</strong>
                    <span>{caption}</span>
                  </>
                )}
              </div>
              <div className="card-byline">
                <button
                  className="byline-link"
                  title={isMine ? 'Show all your pacts' : `Show all pacts by ${displayCreator(card.creator)}`}
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation()
                    onFilterCreator(card.creator.chainPubkey, displayCreator(card.creator), isMine)
                  }}
                >
                  {isMine ? 'by you' : `by ${displayCreator(card.creator)}`}
                </button>
              </div>
            </div>

            {verifiedIds.has(card.id) ? (
              <img
                alt=""
                className="corner-seal"
                src="/pact-logo.svg"
                title="Wallet-signed and verified"
              />
            ) : null}
          </article>
        )
      })}
    </div>
  )
}
