/**
 * Pact domain types.
 *
 * A Pact is a signed conditional card: one condition, one action, one outcome.
 * Every card is signed with the creator's Sphere wallet (secp256k1) and every
 * value flow goes through Sphere Connect intents — there is no demo mode.
 */

/**
 * Settlement mechanics. `drop`, `gate`, and `vault` are the original three;
 * `attest` collects verifiable wallet co-signatures with no tokens involved.
 * Templates (src/lib/templates.ts) are presets layered over these mechanics.
 */
export type PactType = 'drop' | 'gate' | 'vault' | 'attest'

/** A concrete token amount on Unicity testnet2. `amount` is base units. */
export type TokenAmount = {
  coinId: string
  amount: string
  symbol: string
  decimals: number
}

export type PactCreator = {
  chainPubkey: string
  nametag?: string
}

export type PactCard = {
  /** Stable id, generated with crypto.randomUUID at creation. */
  id: string
  /** Signed-payload version: '1' = original three mechanics, '2' = templates + attest. */
  version: '1' | '2'
  /** Unicity network id the card was signed for (testnet2 = 4). */
  network: number
  type: PactType
  title: string
  /** What the other side must do (the condition). */
  condition: string
  /**
   * The token amount attached to the card:
   * drop = reward per winner, gate = required stake, vault = unlock price.
   * Null only for attest cards — co-signing is free.
   */
  stake: TokenAmount | null
  /** Preset id from the template registry (v2 cards; v1 cards derive it). */
  template?: string
  /** Drop only: number of winners the creator commits to reward. */
  winners?: number
  /** ISO timestamp after which the card is closed; null = open-ended. */
  expiresAt: string | null
  createdAt: string
  creator: PactCreator
  /** The exact string that was signed via the Sphere `sign_message` intent. */
  signedPayload: string
  /** 130-char hex ECDSA signature (v + r + s) returned by the wallet. */
  signature: string
  /** Local-only flags (never part of the signed payload or share links). */
  archived?: boolean
  archivedAt?: string
}

export type PactActionKind =
  | 'proof_sent'
  | 'stake_sent'
  | 'unlock_paid'
  | 'reward_sent'
  | 'refund_sent'
  | 'secret_sent'
  | 'attested'

/** A cryptographically verified co-signature collected from the inbox. */
export type AttestRecord = {
  pactId: string
  /** Signer's compressed secp256k1 chain pubkey (recovered from signature). */
  signerPubkey: string
  signerNametag?: string
  signedAt: string
  /** 130-hex wallet signature over the canonical attest payload. */
  signature: string
  verifiedAt: string
}

export type PactAction = {
  id: string
  pactId: string
  pactType: PactType
  kind: PactActionKind
  createdAt: string
  /** Who performed the action (this browser's connected identity). */
  actorPubkey?: string
  actorNametag?: string
  /** Proof text or gate message that was delivered by Sphere DM. */
  text?: string
  /** Counterparty the tokens/DM went to (pubkey or @nametag). */
  counterparty?: string
  /** Amount that moved, when the action included a Sphere send. */
  amount?: TokenAmount
  /** Transfer reference returned by the wallet for a send intent. */
  transferRef?: string
}

/** A payment received for one of my cards (from transfer:incoming events). */
export type IncomingRecord = {
  id: string
  pactId: string
  pactType: PactType
  senderPubkey: string
  senderNametag?: string
  memo: string
  receivedAt: string
  /** Coin and base-unit amount actually received, when known. Used to confirm
   *  a paid unlock covers the vault price before auto-delivering. */
  coinId?: string
  amount?: string
  /** Vault only: creator delivered the secret to this sender via DM. */
  secretSentAt?: string
}

/** One deliverable code/slot inside a vault card sold per-buyer. */
export type VaultSlot = {
  code: string
  /** Pubkey or @nametag the code was delivered to. */
  deliveredTo?: string
  deliveredAt?: string
}

/**
 * Creator-local vault content. `single` = the same content for every buyer;
 * `slots` = unique codes, each delivered to exactly one buyer.
 */
export type VaultContent =
  | { kind: 'single'; content: string }
  | { kind: 'slots'; items: VaultSlot[] }

/**
 * Something this user claimed/received — a delivered code or content.
 * Lives in its own store so it survives the original card being deleted.
 */
export type ClaimRecord = {
  id: string
  pactId: string
  /** Card title snapshot at claim time. */
  title: string
  content: string
  fromPubkey: string
  fromNametag?: string
  receivedAt: string
  /** 'inbox' = synced from Sphere DMs; 'local' = recorded on this device. */
  source: 'inbox' | 'local'
}

/** Asset row returned by sphere_getAssets (fields Pact relies on). */
export type WalletAsset = {
  coinId: string
  symbol: string
  name: string
  decimals: number
  iconUrl?: string
  totalAmount: string
  /** Total USD value of the holding, when the wallet reports a price. */
  fiatValueUsd?: number
  /** USD price per whole unit, when known. */
  priceUsd?: number
}
