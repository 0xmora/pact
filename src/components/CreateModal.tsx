import { useMemo, useState, type FormEvent } from 'react'
import type { SphereConnect } from '../hooks/useSphereConnect'
import type { PactCard, VaultContent } from '../lib/types'
import { formatTokenAmount, isValidHumanAmount, toBaseUnits } from '../lib/amounts'
import { buildSignedPayload, LIMITS, PACT_VERSION } from '../lib/pact'
import { verifySignedMessage } from '../lib/verify'
import { friendlyIntentError, isUserRejectedError } from '../lib/sphereErrors'
import {
  MECHANICS,
  TEMPLATE_CATEGORIES,
  TEMPLATES,
  defaultTemplateForType,
  templateLabel,
  toTemplateSlug,
  type PactTemplate,
} from '../lib/templates'

type CreateModalProps = {
  sphere: SphereConnect
  onClose: () => void
  onCreated: (card: PactCard, secret: VaultContent | null) => void
}

const MAX_SLOTS = 200
const MAX_SLOT_CODE = 120
const CUSTOM_DEADLINE = -1

const deadlineOptions = [
  { label: '24 hours', hours: 24 },
  { label: '48 hours', hours: 48 },
  { label: '7 days', hours: 168 },
  { label: '30 days', hours: 720 },
  { label: 'No deadline', hours: 0 },
  { label: 'Custom…', hours: CUSTOM_DEADLINE },
] as const

/** One code per line → trimmed, deduped slot codes. */
function parseSlotLines(text: string): string[] {
  const seen = new Set<string>()
  const codes: string[] = []

  for (const line of text.split('\n')) {
    const code = line.trim()

    if (code && !seen.has(code)) {
      seen.add(code)
      codes.push(code)
    }
  }

  return codes
}

export function CreateModal({ sphere, onClose, onCreated }: CreateModalProps) {
  const [template, setTemplate] = useState<PactTemplate | null>(null)
  const [isBlank, setIsBlank] = useState(false)
  const [customLabel, setCustomLabel] = useState('')
  const [showBlankPicker, setShowBlankPicker] = useState(false)
  const [title, setTitle] = useState('')
  const [condition, setCondition] = useState('')
  const [coinId, setCoinId] = useState('')
  const [amount, setAmount] = useState('')
  const [winners, setWinners] = useState('3')
  const [deadlineHours, setDeadlineHours] = useState<number>(168)
  const [customHours, setCustomHours] = useState('72')
  const [deliveryMode, setDeliveryMode] = useState<'single' | 'slots'>('single')
  const [secret, setSecret] = useState('')
  const [slotsText, setSlotsText] = useState('')
  const [formError, setFormError] = useState('')
  const [isSigning, setIsSigning] = useState(false)

  const needsToken = template !== null && template.type !== 'attest'
  const selectedAsset = useMemo(
    () => sphere.assets.find((asset) => asset.coinId === coinId) ?? null,
    [coinId, sphere.assets],
  )
  const slotCodes = useMemo(() => parseSlotLines(slotsText), [slotsText])
  const customSlug = toTemplateSlug(customLabel)

  function chooseTemplate(next: PactTemplate, blank = false) {
    setTemplate(next)
    setIsBlank(blank)
    setShowBlankPicker(false)
    setFormError('')
    setDeadlineHours(next.defaultDeadlineHours)
    setDeliveryMode(next.defaultSlots ? 'slots' : 'single')

    if (next.defaultWinners !== undefined) {
      setWinners(String(next.defaultWinners))
    }

    if (!coinId && sphere.assets.length > 0) {
      setCoinId(sphere.assets[0].coinId)
    }
  }

  function resolveDeadlineHours(): number | null {
    if (deadlineHours !== CUSTOM_DEADLINE) {
      return deadlineHours
    }

    const parsed = Number(customHours)

    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 8760) {
      return null
    }

    return parsed
  }

  function validate(): string | null {
    if (!template) {
      return 'Pick a template to continue.'
    }

    if (!title.trim()) {
      return 'Give this Pact a title.'
    }

    if (title.trim().length > LIMITS.title) {
      return `Keep the title under ${LIMITS.title} characters.`
    }

    if (!condition.trim()) {
      return `Fill in “${template.conditionLabel}”.`
    }

    if (condition.trim().length > LIMITS.condition) {
      return `Keep it under ${LIMITS.condition} characters.`
    }

    if (needsToken) {
      if (!selectedAsset) {
        return 'Pick a token from your Sphere wallet.'
      }

      if (!isValidHumanAmount(amount, selectedAsset.decimals)) {
        return `Enter a valid ${selectedAsset.symbol} amount (up to ${selectedAsset.decimals} decimals).`
      }
    }

    if (template.type === 'drop') {
      const parsedWinners = Number(winners)

      if (!Number.isInteger(parsedWinners) || parsedWinners < 1 || parsedWinners > LIMITS.maxWinners) {
        return `Winners must be a whole number between 1 and ${LIMITS.maxWinners}.`
      }
    }

    if (template.type === 'vault') {
      if (deliveryMode === 'single') {
        if (!secret.trim()) {
          return 'Add the content that unlocks. It stays on this device until you deliver it.'
        }

        if (secret.trim().length > LIMITS.secret) {
          return `Keep the content under ${LIMITS.secret} characters.`
        }
      } else {
        if (slotCodes.length === 0) {
          return 'Add the codes, one per line. Each buyer receives exactly one.'
        }

        if (slotCodes.length > MAX_SLOTS) {
          return `Keep it under ${MAX_SLOTS} codes.`
        }

        const tooLong = slotCodes.find((code) => code.length > MAX_SLOT_CODE)

        if (tooLong) {
          return `Each code must be under ${MAX_SLOT_CODE} characters.`
        }
      }
    }

    if (resolveDeadlineHours() === null) {
      return 'Custom deadline must be a whole number of hours (1 to 8760).'
    }

    if (isBlank && customLabel.trim() && !customSlug) {
      return 'The card label needs at least one letter or number.'
    }

    return null
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const validationError = validate()

    if (validationError) {
      setFormError(validationError)
      return
    }

    if (!sphere.identity || !template) {
      setFormError('Connect Sphere before creating a Pact.')
      return
    }

    setIsSigning(true)
    setFormError('')

    try {
      const now = new Date()
      const effectiveHours = resolveDeadlineHours() ?? 0
      const expiresAt =
        effectiveHours > 0
          ? new Date(now.getTime() + effectiveHours * 3_600_000).toISOString()
          : null
      const creator = {
        chainPubkey: sphere.identity.chainPubkey.toLowerCase(),
        nametag: sphere.identity.nametag,
      }
      const isSlotVault = template.type === 'vault' && deliveryMode === 'slots'
      const draft = {
        id: crypto.randomUUID(),
        type: template.type,
        template: isBlank ? customSlug || undefined : template.id,
        title: title.trim(),
        condition: condition.trim(),
        stake:
          needsToken && selectedAsset
            ? {
                coinId: selectedAsset.coinId,
                amount: toBaseUnits(amount, selectedAsset.decimals),
                symbol: selectedAsset.symbol,
                decimals: selectedAsset.decimals,
              }
            : null,
        winners:
          template.type === 'drop'
            ? Number(winners)
            : isSlotVault
              ? slotCodes.length
              : undefined,
        expiresAt,
        createdAt: now.toISOString(),
        creator,
      }

      const signedPayload = buildSignedPayload(draft, PACT_VERSION)
      const signResult = await sphere.signMessage(signedPayload)
      const signature = signResult.signature.toLowerCase()

      if (!verifySignedMessage(signedPayload, signature, creator.chainPubkey)) {
        setFormError('The wallet signature could not be verified. Try signing again.')
        return
      }

      const card: PactCard = {
        ...draft,
        version: PACT_VERSION,
        network: 4,
        signedPayload,
        signature,
      }

      const vaultContent: VaultContent | null =
        template.type === 'vault'
          ? deliveryMode === 'slots'
            ? { kind: 'slots', items: slotCodes.map((code) => ({ code })) }
            : { kind: 'single', content: secret.trim() }
          : null

      onCreated(card, vaultContent)
    } catch (error) {
      // Signing moves no funds, so an unknown outcome is safe to retry here:
      // a lost signature simply means no card was created.
      setFormError(
        isUserRejectedError(error)
          ? 'Signing was not approved in Sphere. Nothing was created.'
          : friendlyIntentError(error),
      )
    } finally {
      setIsSigning(false)
    }
  }

  const missingToken = needsToken && sphere.assets.length === 0

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <section
        aria-labelledby="create-pact-title"
        aria-modal="true"
        className="modal-panel create-panel"
        role="dialog"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-header">
          <div>
            <h2 id="create-pact-title">New Pact</h2>
            <p>
              One condition, one action, one outcome, signed with your Sphere identity.
            </p>
          </div>
          <button aria-label="Close" className="close-button" type="button" onClick={onClose}>
            ×
          </button>
        </div>

        {/* ── Template gallery ─────────────────────────────────────────── */}
        {!template ? (
          <div className="template-gallery">
            {TEMPLATE_CATEGORIES.map((category) => (
              <div className="template-group" key={category}>
                <h3>{category}</h3>
                <div className="template-grid">
                  {TEMPLATES.filter((entry) => entry.category === category).map((entry) => (
                    <button
                      className="template-option"
                      data-type={entry.type}
                      key={entry.id}
                      type="button"
                      onClick={() => chooseTemplate(entry)}
                    >
                      <strong>{entry.name}</strong>
                      <span>{entry.pitch}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}

            <div className="blank-row">
              {showBlankPicker ? (
                <div className="blank-picker">
                  <span>Start blank, pick how it settles:</span>
                  <div className="template-grid">
                    {MECHANICS.map((mechanic) => (
                      <button
                        className="template-option"
                        data-type={mechanic.type}
                        key={mechanic.type}
                        type="button"
                        onClick={() => chooseTemplate(defaultTemplateForType(mechanic.type), true)}
                      >
                        <strong>{mechanic.label}</strong>
                        <span>{mechanic.summary}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <button
                  className="blank-link"
                  type="button"
                  onClick={() => setShowBlankPicker(true)}
                >
                  Or start from a blank Pact →
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="chosen-template">
              <span className={`type-badge ${template.type}`}>
                {isBlank ? templateLabel(customSlug || undefined, template.type) : template.name}
              </span>
              <p>
                {isBlank
                  ? `Blank ${MECHANICS.find((m) => m.type === template.type)?.label ?? ''} Pact, every building block is yours.`
                  : template.pitch}
              </p>
              <button className="blank-link" type="button" onClick={() => setTemplate(null)}>
                change template
              </button>
            </div>

            {isBlank ? (
              <label className="form-field blank-label-field">
                <span>Card label (shown as the badge)</span>
                <input
                  maxLength={32}
                  placeholder="e.g. Split Reward, Swap Intent, Referral…"
                  type="text"
                  value={customLabel}
                  onChange={(event) => {
                    setCustomLabel(event.target.value)
                    setFormError('')
                  }}
                />
              </label>
            ) : null}

            {!sphere.isConnected ? (
              <div className="connect-nudge">
                <p>Connect your Sphere wallet to sign and create this Pact.</p>
                <button
                  className="primary-button"
                  disabled={sphere.isConnecting}
                  type="button"
                  onClick={() => void sphere.connect()}
                >
                  {sphere.isConnecting ? 'Connecting…' : 'Connect Sphere'}
                </button>
              </div>
            ) : missingToken ? (
              <div className="empty-note">
                <strong>No tokens found in your Sphere wallet.</strong>
                <p>
                  This template is backed by a real testnet token. Open Sphere, get testnet
                  tokens, then come back, the token list refreshes automatically.
                </p>
                <button
                  className="secondary-button"
                  type="button"
                  onClick={() => void sphere.refreshAssets()}
                >
                  Refresh tokens
                </button>
              </div>
            ) : (
              <form className="create-form" onSubmit={(event) => void handleSubmit(event)}>
                <label className="form-field">
                  <span>Title</span>
                  <input
                    maxLength={LIMITS.title}
                    placeholder="A short, honest headline"
                    type="text"
                    value={title}
                    onChange={(event) => {
                      setTitle(event.target.value)
                      setFormError('')
                    }}
                  />
                </label>

                <label className="form-field">
                  <span>{template.conditionLabel}</span>
                  <textarea
                    className="detail-textarea"
                    maxLength={LIMITS.condition}
                    placeholder={template.conditionPlaceholder}
                    value={condition}
                    onChange={(event) => {
                      setCondition(event.target.value)
                      setFormError('')
                    }}
                  />
                </label>

                {needsToken ? (
                  <div className="form-row">
                    <label className="form-field">
                      <span>Token</span>
                      <select
                        value={coinId}
                        onChange={(event) => {
                          setCoinId(event.target.value)
                          setFormError('')
                        }}
                      >
                        {sphere.assets.map((asset) => (
                          <option key={asset.coinId} value={asset.coinId}>
                            {asset.symbol}, balance{' '}
                            {formatTokenAmount(asset.totalAmount, asset.decimals, '')}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="form-field">
                      <span>{template.amountLabel}</span>
                      <input
                        inputMode="decimal"
                        placeholder={selectedAsset ? `Amount in ${selectedAsset.symbol}` : 'Amount'}
                        type="text"
                        value={amount}
                        onChange={(event) => {
                          setAmount(event.target.value)
                          setFormError('')
                        }}
                      />
                    </label>
                  </div>
                ) : null}

                <div className="form-row">
                  {template.type === 'drop' ? (
                    <label className="form-field">
                      <span>Winners</span>
                      <input
                        inputMode="numeric"
                        maxLength={4}
                        type="text"
                        value={winners}
                        onChange={(event) => {
                          setWinners(event.target.value)
                          setFormError('')
                        }}
                      />
                    </label>
                  ) : null}

                  <label className="form-field">
                    <span>Deadline</span>
                    <select
                      value={deadlineHours}
                      onChange={(event) => {
                        setDeadlineHours(Number(event.target.value))
                        setFormError('')
                      }}
                    >
                      {deadlineOptions.map((option) => (
                        <option key={option.label} value={option.hours}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  {deadlineHours === CUSTOM_DEADLINE ? (
                    <label className="form-field">
                      <span>Hours until close</span>
                      <input
                        inputMode="numeric"
                        maxLength={4}
                        placeholder="e.g. 72"
                        type="text"
                        value={customHours}
                        onChange={(event) => {
                          setCustomHours(event.target.value)
                          setFormError('')
                        }}
                      />
                    </label>
                  ) : null}
                </div>

                {template.type === 'vault' ? (
                  <div className="delivery-block">
                    <div className="delivery-toggle" role="radiogroup" aria-label="Delivery mode">
                      <button
                        aria-checked={deliveryMode === 'single'}
                        className={deliveryMode === 'single' ? 'toggle-option active' : 'toggle-option'}
                        role="radio"
                        type="button"
                        onClick={() => {
                          setDeliveryMode('single')
                          setFormError('')
                        }}
                      >
                        Same content for every buyer
                      </button>
                      <button
                        aria-checked={deliveryMode === 'slots'}
                        className={deliveryMode === 'slots' ? 'toggle-option active' : 'toggle-option'}
                        role="radio"
                        type="button"
                        onClick={() => {
                          setDeliveryMode('slots')
                          setFormError('')
                        }}
                      >
                        Unique code per buyer
                      </button>
                    </div>

                    {deliveryMode === 'single' ? (
                      <label className="form-field">
                        <span>Content (revealed after payment)</span>
                        <textarea
                          className="detail-textarea"
                          maxLength={LIMITS.secret}
                          placeholder="What buyers receive. Stored only on this device, you deliver it via Sphere DM after each unlock."
                          value={secret}
                          onChange={(event) => {
                            setSecret(event.target.value)
                            setFormError('')
                          }}
                        />
                      </label>
                    ) : (
                      <label className="form-field">
                        <span>
                          Codes, one per line
                          <em className="slots-count">
                            {slotCodes.length === 0
                              ? ' · each line becomes one sellable spot'
                              : ` · ${slotCodes.length} code${slotCodes.length === 1 ? '' : 's'} = ${slotCodes.length} spot${slotCodes.length === 1 ? '' : 's'}`}
                          </em>
                        </span>
                        <textarea
                          className="detail-textarea slots-textarea"
                          placeholder={'WL-A7F3-K2\nWL-B812-Q9\nWL-C4D1-M5'}
                          value={slotsText}
                          onChange={(event) => {
                            setSlotsText(event.target.value)
                            setFormError('')
                          }}
                        />
                        <small className="flow-note">
                          Codes never enter the card or the share link. They stay on this device;
                          each buyer receives exactly one by Sphere DM, and the card tracks how
                          many are left.
                        </small>
                      </label>
                    )}
                  </div>
                ) : null}

                {template.type === 'attest' ? (
                  <p className="flow-note">
                    Co-signing is free, no tokens involved. Every co-signature is a wallet
                    signature over this exact card, and Pact verifies each one cryptographically.
                  </p>
                ) : null}

                {formError ? (
                  <p className="form-error" role="alert">
                    {formError}
                  </p>
                ) : null}

                <div className="modal-actions">
                  <button className="secondary-button" type="button" onClick={onClose}>
                    Cancel
                  </button>
                  <button className="primary-button" disabled={isSigning} type="submit">
                    {isSigning ? 'Waiting for Sphere…' : 'Sign & create'}
                  </button>
                </div>

                <p className="signing-note">
                  Sphere will ask you to sign this card. The signature travels with the card, so
                  anyone can verify it came from you.
                </p>
              </form>
            )}
          </>
        )}
      </section>
    </div>
  )
}
