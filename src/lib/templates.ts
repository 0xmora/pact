/**
 * The template registry — the heart of the universal Pact builder.
 *
 * A template is a preset over one of four settlement mechanics. The mechanic
 * decides how a card executes on Sphere; the template decides what it says.
 *
 *   drop   → collect proofs by DM, reward winners (direct or fair draw)
 *   gate   → stake tokens + DM to reach the creator
 *   vault  → pay to unlock, creator delivers content by DM
 *   attest → co-sign a statement with your wallet key, verified locally
 *
 * Adding a new kind of Pact = adding an entry here. No flow code changes.
 */
import type { PactType } from './types'

export type MechanicInfo = {
  type: PactType
  label: string
  /** Shown in the blank-pact picker. */
  summary: string
}

export const MECHANICS: MechanicInfo[] = [
  {
    type: 'drop',
    label: 'Collect & Reward',
    summary: 'People do something, send proof by Sphere DM, and you reward winners.',
  },
  {
    type: 'gate',
    label: 'Stake to Reach',
    summary: 'A real token stake travels with every message that reaches you.',
  },
  {
    type: 'vault',
    label: 'Pay to Unlock',
    summary: 'Buyers pay the price; you deliver the content wallet-to-wallet.',
  },
  {
    type: 'attest',
    label: 'Co-sign',
    summary: 'People sign your statement with their wallet key. Verifiable forever.',
  },
]

export type PactTemplate = {
  id: string
  name: string
  /** One-liner shown in the gallery. */
  pitch: string
  type: PactType
  category: 'Reward & grow' | 'Access & attention' | 'Unlock & sell' | 'Prove & commit'
  /** Field labels and placeholders for the create form. */
  conditionLabel: string
  conditionPlaceholder: string
  amountLabel: string
  /** Caption under the amount on cards and detail view. */
  amountCaption: string
  /** Default number of winners (drop) or slots (vault). */
  defaultWinners?: number
  /** Default deadline in hours (0 = open-ended). */
  defaultDeadlineHours: number
  /** Vault only: default to unique-code-per-buyer delivery. */
  defaultSlots?: boolean
}

export const TEMPLATES: PactTemplate[] = [
  /* ── Reward & grow (drop mechanic) ─────────────────────────────────── */
  {
    id: 'giveaway',
    name: 'Giveaway',
    pitch: 'Reward random winners for one action.',
    type: 'drop',
    category: 'Reward & grow',
    conditionLabel: 'Required action',
    conditionPlaceholder: 'e.g. Follow @project on X and reply with your Sphere nametag',
    amountLabel: 'Reward per winner',
    amountCaption: 'reward per winner',
    defaultWinners: 3,
    defaultDeadlineHours: 168,
  },
  {
    id: 'quest',
    name: 'Quest',
    pitch: 'Proof-of-action tasks for your community.',
    type: 'drop',
    category: 'Reward & grow',
    conditionLabel: 'The quest',
    conditionPlaceholder: 'e.g. Try our testnet demo and DM a link to your feedback post',
    amountLabel: 'Reward per winner',
    amountCaption: 'reward per winner',
    defaultWinners: 10,
    defaultDeadlineHours: 720,
  },
  {
    id: 'bounty',
    name: 'Bounty',
    pitch: 'One prize for whoever delivers.',
    type: 'drop',
    category: 'Reward & grow',
    conditionLabel: 'The task',
    conditionPlaceholder: 'e.g. Build a working demo that connects to our SDK. Best entry wins',
    amountLabel: 'Bounty',
    amountCaption: 'bounty',
    defaultWinners: 1,
    defaultDeadlineHours: 720,
  },
  {
    id: 'bug-bounty',
    name: 'Bug Bounty',
    pitch: 'Pay hunters for confirmed vulnerabilities.',
    type: 'drop',
    category: 'Reward & grow',
    conditionLabel: 'Scope & rules',
    conditionPlaceholder: 'e.g. Report reproducible bugs in app.example.com. No DoS, no social engineering',
    amountLabel: 'Reward per confirmed bug',
    amountCaption: 'per confirmed bug',
    defaultWinners: 5,
    defaultDeadlineHours: 0,
  },
  {
    id: 'review',
    name: 'Review Request',
    pitch: 'Pay for honest reviews and feedback.',
    type: 'drop',
    category: 'Reward & grow',
    conditionLabel: 'What to review',
    conditionPlaceholder: 'e.g. Read my tokenomics one-pager and DM three concrete criticisms',
    amountLabel: 'Reward per review',
    amountCaption: 'per accepted review',
    defaultWinners: 5,
    defaultDeadlineHours: 168,
  },
  /* ── Access & attention (gate mechanic) ────────────────────────────── */
  {
    id: 'access',
    name: 'Access Request',
    pitch: 'Your inbox, behind a stake.',
    type: 'gate',
    category: 'Access & attention',
    conditionLabel: 'Who should reach you',
    conditionPlaceholder: 'e.g. Serious partnership and collab proposals only',
    amountLabel: 'Required stake',
    amountCaption: 'required stake',
    defaultDeadlineHours: 0,
  },
  {
    id: 'pitch',
    name: 'Pitch Gate',
    pitch: 'Founders stake tokens to pitch you.',
    type: 'gate',
    category: 'Access & attention',
    conditionLabel: 'What you want pitched',
    conditionPlaceholder: 'e.g. Pre-seed Web3 infra ideas. One paragraph, one link',
    amountLabel: 'Required stake',
    amountCaption: 'stake to pitch',
    defaultDeadlineHours: 720,
  },
  {
    id: 'consult',
    name: 'Consultation',
    pitch: 'Sell your attention by the question.',
    type: 'gate',
    category: 'Access & attention',
    conditionLabel: 'What you answer',
    conditionPlaceholder: 'e.g. One detailed question about token launches, answered within 48h',
    amountLabel: 'Price per question',
    amountCaption: 'per question',
    defaultDeadlineHours: 0,
  },
  /* ── Unlock & sell (vault mechanic) ────────────────────────────────── */
  {
    id: 'alpha',
    name: 'Alpha Unlock',
    pitch: 'Lock alpha behind a price.',
    type: 'vault',
    category: 'Unlock & sell',
    conditionLabel: 'Public teaser',
    conditionPlaceholder: 'e.g. My watchlist of 12 pre-token AI projects with real traction',
    amountLabel: 'Unlock price',
    amountCaption: 'unlock price',
    defaultDeadlineHours: 168,
  },
  {
    id: 'research',
    name: 'Research Drop',
    pitch: 'Sell reports and deep dives directly.',
    type: 'vault',
    category: 'Unlock & sell',
    conditionLabel: 'What the report covers',
    conditionPlaceholder: 'e.g. 40-page deep dive on restaking risks, sources included',
    amountLabel: 'Price',
    amountCaption: 'price',
    defaultDeadlineHours: 0,
  },
  {
    id: 'whitelist',
    name: 'Whitelist Spots',
    pitch: 'Sell N guaranteed spots, one unique code each.',
    type: 'vault',
    category: 'Unlock & sell',
    conditionLabel: 'What each spot gets',
    conditionPlaceholder: 'e.g. Guaranteed WL for the Genesis mint. Code redeemable on the collection site',
    amountLabel: 'Price per spot',
    amountCaption: 'per spot',
    defaultWinners: 5,
    defaultDeadlineHours: 168,
    defaultSlots: true,
  },
  /* ── Prove & commit (attest mechanic) ──────────────────────────────── */
  {
    id: 'attestation',
    name: 'Attestation',
    pitch: 'Collect verifiable wallet signatures on a statement.',
    type: 'attest',
    category: 'Prove & commit',
    conditionLabel: 'The statement',
    conditionPlaceholder: 'e.g. I tested build v2.1 on testnet2 and the swap flow works as documented',
    amountLabel: '',
    amountCaption: 'free to co-sign',
    defaultDeadlineHours: 0,
  },
  {
    id: 'commitment',
    name: 'Commitment',
    pitch: 'Put your name on a promise, let others witness it.',
    type: 'attest',
    category: 'Prove & commit',
    conditionLabel: 'The commitment',
    conditionPlaceholder: 'e.g. We will open-source the contracts within 30 days of mainnet',
    amountLabel: '',
    amountCaption: 'witnessed by co-signers',
    defaultDeadlineHours: 720,
  },
]

export const TEMPLATE_CATEGORIES = [
  'Reward & grow',
  'Access & attention',
  'Unlock & sell',
  'Prove & commit',
] as const

const templateById = new Map(TEMPLATES.map((template) => [template.id, template]))

export function getTemplate(id: string | undefined): PactTemplate | null {
  if (!id) {
    return null
  }

  return templateById.get(id) ?? null
}

export function isKnownTemplateId(id: string): boolean {
  return templateById.has(id)
}

/** v1 cards carry no template — map their mechanic to the closest preset. */
export function defaultTemplateForType(type: PactType): PactTemplate {
  const fallback: Record<PactType, string> = {
    drop: 'giveaway',
    gate: 'access',
    vault: 'alpha',
    attest: 'attestation',
  }

  return templateById.get(fallback[type]) as PactTemplate
}

/** "split-reward" → "Split Reward" — for custom blank-builder labels. */
function prettifySlug(slug: string): string {
  return slug
    .split('-')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
}

/**
 * Display name for a card's badge. Known template ids use their registry
 * name; custom blank-builder slugs are prettified; missing falls back to
 * the mechanic's default preset.
 */
export function templateLabel(templateId: string | undefined, type: PactType): string {
  const known = getTemplate(templateId)

  if (known) {
    return known.name
  }

  if (templateId && /^[a-z0-9-]{1,24}$/.test(templateId)) {
    return prettifySlug(templateId)
  }

  return defaultTemplateForType(type).name
}

/** Caption under the amount, template-aware. */
export function amountCaption(templateId: string | undefined, type: PactType): string {
  return (getTemplate(templateId) ?? defaultTemplateForType(type)).amountCaption
}

/** Sanitize free text into a valid custom template slug ("" if nothing survives). */
export function toTemplateSlug(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24)
    .replace(/-+$/g, '')
}
