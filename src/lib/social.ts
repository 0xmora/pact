/**
 * Share-to-X composer. Every click picks a fresh, casual tweet for the card;
 * all interpolated values go through encodeURIComponent, and the intent URL
 * is opened with noopener so the new tab gets no handle on Pact.
 */
import type { PactCard } from './types'
import { formatTokenAmount } from './amounts'

const dropTemplates = [
  (t: string, a: string, w: number) =>
    `just dropped ${a} for ${w} ${w === 1 ? 'person' : 'people'} who can actually follow instructions 😌\n\n“${t}”. proof lands straight in my wallet DMs, winners drawn on-signature. no forms, no bots.`,
  (t: string, a: string, w: number) =>
    `running a drop: “${t}”\n\n${a} each for ${w} ${w === 1 ? 'winner' : 'winners'}. do the thing, DM the proof, tokens hit your wallet. that's the whole funnel.`,
  (t: string, a: string, w: number) =>
    `giveaway but make it verifiable ✍️\n\n“${t}”. ${a} × ${w}. signed with my wallet key, so you know it's me and not some engagement farm.`,
  (t: string, a: string, w: number) =>
    `${a} on the table for ${w} ${w === 1 ? 'winner' : 'winners'}. one condition: “${t}”.\n\nproof goes wallet-to-wallet. may the fastest fingers win 🫡`,
]

const gateTemplates = [
  (t: string, a: string) =>
    `my DMs are now a velvet rope 🚪\n\n“${t}”. stake ${a} and your message actually reaches me. spam stays outside.`,
  (t: string, a: string) =>
    `tired of “gm ser” DMs. opened a gate instead:\n\n“${t}”. ${a} stake says you're serious. staked messages get read first, every time.`,
  (t: string, a: string) =>
    `want my attention? it costs ${a} now 😌\n\n“${t}”. signed gate, wallet-to-wallet, no middleman deciding who gets through.`,
]

const vaultTemplates = [
  (t: string, a: string) =>
    `locked some real alpha behind ${a} 🔐\n\n“${t}”. pay the unlock, content lands in your Sphere DMs. signed by me so you know exactly what you're buying into.`,
  (t: string, a: string) =>
    `new alpha card: “${t}”\n\nunlock is ${a}, delivery is wallet-to-wallet DM. no discord, no newsletter, no noise.`,
  (t: string, a: string) =>
    `put my private list where my mouth is: “${t}”\n\n${a} unlocks it. every card is wallet-signed, so tampering is mathematically off the table 🤝`,
]

const attestTemplates = [
  (t: string) =>
    `on-record, wallet-signed: “${t}” ✍️\n\nco-sign it with one click if you stand behind it too. every signature verifies cryptographically. no forms, no screenshots.`,
  (t: string) =>
    `putting my key where my mouth is: “${t}”\n\nif you agree, co-sign with your Sphere wallet. signatures don't lie and neither can this list.`,
  (t: string) =>
    `“${t}”, signed with my wallet, witnessed by anyone who co-signs 🤝\n\ntalk is cheap. signatures aren't.`,
]

export function buildTweetText(card: PactCard): string {
  const title = card.title

  if (card.type === 'attest' || !card.stake) {
    const template = attestTemplates[Math.floor(Math.random() * attestTemplates.length)]
    return template(title)
  }

  const amount = formatTokenAmount(card.stake.amount, card.stake.decimals, card.stake.symbol)

  if (card.type === 'drop') {
    const template = dropTemplates[Math.floor(Math.random() * dropTemplates.length)]
    return template(title, amount, card.winners ?? 1)
  }

  if (card.type === 'gate') {
    const template = gateTemplates[Math.floor(Math.random() * gateTemplates.length)]
    return template(title, amount)
  }

  const template = vaultTemplates[Math.floor(Math.random() * vaultTemplates.length)]
  return template(title, amount)
}

/** Open the X composer in a new tab with text + share link pre-filled. */
export function openTweetComposer(card: PactCard, shareUrl: string): void {
  const text = buildTweetText(card)
  const intentUrl = `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(shareUrl)}`
  window.open(intentUrl, '_blank', 'noopener,noreferrer')
}
