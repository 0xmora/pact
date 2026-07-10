/**
 * Renders a share-ready 1200×675 PNG of a card on a local <canvas>.
 * Only local text and vector drawing — no external images touch the canvas,
 * so it can never be tainted and card data never leaves the device.
 */
import type { PactCard } from './types'
import { formatTokenAmount } from './amounts'
import { displayCreator } from './pact'
import { amountCaption, templateLabel } from './templates'

const WIDTH = 1200
const HEIGHT = 675

const TYPE_COLORS = {
  drop: { main: '#2e6e4e', soft: '#e6efe8' },
  gate: { main: '#3f4e8d', soft: '#e8eaf4' },
  vault: { main: '#8a5a24', soft: '#f3ead9' },
  attest: { main: '#7d4667', soft: '#f2e6ee' },
} as const

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const words = text.split(/\s+/)
  const lines: string[] = []
  let current = ''

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word

    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate
      continue
    }

    if (current) {
      lines.push(current)
    }

    current = word

    if (lines.length === maxLines - 1) {
      break
    }
  }

  if (current && lines.length < maxLines) {
    lines.push(current)
  }

  if (lines.length === maxLines && words.join(' ') !== lines.join(' ')) {
    const last = lines[maxLines - 1]
    lines[maxLines - 1] = `${last.replace(/.{2}$/, '')}…`
  }

  return lines
}

/** Hand-picked lobe radii give the wax its poured, uneven silhouette. */
const WAX_LOBES = [1.0, 0.9, 1.06, 0.93, 1.08, 0.88, 1.02, 0.86, 1.05, 0.94, 0.98, 0.9]

function traceWaxBlob(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
): void {
  const points = WAX_LOBES.map((lobe, index) => {
    const angle = (index / WAX_LOBES.length) * Math.PI * 2 - Math.PI / 2
    return {
      x: cx + Math.cos(angle) * radius * lobe,
      y: cy + Math.sin(angle) * radius * lobe,
    }
  })

  ctx.beginPath()
  const last = points[points.length - 1]
  const first = points[0]
  ctx.moveTo((last.x + first.x) / 2, (last.y + first.y) / 2)

  for (let i = 0; i < points.length; i += 1) {
    const current = points[i]
    const next = points[(i + 1) % points.length]
    ctx.quadraticCurveTo(current.x, current.y, (current.x + next.x) / 2, (current.y + next.y) / 2)
  }

  ctx.closePath()
}

/** Crimson sealing wax, matching public/pact-logo.svg. */
function drawSeal(ctx: CanvasRenderingContext2D, cx: number, cy: number, radius: number): void {
  const wax = ctx.createRadialGradient(
    cx - radius * 0.28,
    cy - radius * 0.34,
    radius * 0.15,
    cx,
    cy,
    radius * 1.15,
  )
  wax.addColorStop(0, '#c04f44')
  wax.addColorStop(0.4, '#9e352e')
  wax.addColorStop(0.75, '#7a221e')
  wax.addColorStop(1, '#571412')

  // poured blob with soft shadow
  ctx.save()
  ctx.fillStyle = wax
  ctx.shadowColor = 'rgba(60, 11, 8, 0.4)'
  ctx.shadowBlur = radius * 0.4
  ctx.shadowOffsetY = radius * 0.1
  traceWaxBlob(ctx, cx, cy, radius)
  ctx.fill()

  // splash droplets
  ctx.beginPath()
  ctx.arc(cx - radius * 1.22, cy - radius * 0.42, radius * 0.09, 0, Math.PI * 2)
  ctx.arc(cx + radius * 1.18, cy + radius * 0.6, radius * 0.07, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()

  // pressed matrix disc
  const press = ctx.createRadialGradient(
    cx - radius * 0.18,
    cy - radius * 0.2,
    radius * 0.1,
    cx,
    cy,
    radius * 0.8,
  )
  press.addColorStop(0, '#a83c33')
  press.addColorStop(0.6, '#8c2b25')
  press.addColorStop(1, '#6b1b18')
  ctx.beginPath()
  ctx.arc(cx, cy, radius * 0.74, 0, Math.PI * 2)
  ctx.fillStyle = press
  ctx.fill()

  // emboss: dark upper lip, lit lower lip
  ctx.beginPath()
  ctx.arc(cx, cy - radius * 0.02, radius * 0.74, 0, Math.PI * 2)
  ctx.strokeStyle = 'rgba(74, 16, 13, 0.75)'
  ctx.lineWidth = radius * 0.045
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(cx, cy + radius * 0.03, radius * 0.74, 0, Math.PI * 2)
  ctx.strokeStyle = 'rgba(233, 169, 143, 0.4)'
  ctx.lineWidth = radius * 0.028
  ctx.stroke()

  // stitch ring pressed into the wax
  ctx.save()
  ctx.beginPath()
  ctx.arc(cx, cy, radius * 0.62, 0, Math.PI * 2)
  ctx.strokeStyle = 'rgba(243, 211, 189, 0.5)'
  ctx.lineWidth = radius * 0.026
  ctx.setLineDash([radius * 0.012, radius * 0.1])
  ctx.lineCap = 'round'
  ctx.stroke()
  ctx.restore()

  // letterpress P: sunken shadow then relief face
  const stroke = radius * 0.15
  const left = cx - radius * 0.18
  const top = cy - radius * 0.38
  const bottom = cy + radius * 0.42

  const traceP = (dx: number, dy: number) => {
    ctx.beginPath()
    ctx.moveTo(left + dx, top + dy)
    ctx.lineTo(left + dx, bottom + dy)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(left + dx, top + stroke * 0.2 + dy)
    ctx.lineTo(left + radius * 0.34 + dx, top + stroke * 0.2 + dy)
    ctx.quadraticCurveTo(
      left + radius * 0.62 + dx,
      top + stroke * 0.2 + dy,
      left + radius * 0.62 + dx,
      cy - radius * 0.05 + dy,
    )
    ctx.quadraticCurveTo(
      left + radius * 0.62 + dx,
      cy + radius * 0.16 + dy,
      left + radius * 0.34 + dx,
      cy + radius * 0.16 + dy,
    )
    ctx.lineTo(left + dx, cy + radius * 0.16 + dy)
    ctx.stroke()
  }

  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = 'rgba(66, 13, 10, 0.85)'
  ctx.lineWidth = stroke * 1.15
  traceP(radius * 0.025, radius * 0.035)

  const relief = ctx.createLinearGradient(cx, top, cx + radius * 0.3, bottom)
  relief.addColorStop(0, '#f4dcc9')
  relief.addColorStop(1, '#ddab96')
  ctx.strokeStyle = relief
  ctx.lineWidth = stroke
  traceP(0, 0)

  // glossy sheen, upper-left
  ctx.save()
  ctx.translate(cx - radius * 0.32, cy - radius * 0.45)
  ctx.rotate(-0.35)
  ctx.scale(1, 0.55)
  const gloss = ctx.createRadialGradient(0, 0, 0, 0, 0, radius * 0.55)
  gloss.addColorStop(0, 'rgba(255, 217, 194, 0.4)')
  gloss.addColorStop(1, 'rgba(255, 206, 181, 0)')
  ctx.beginPath()
  ctx.arc(0, 0, radius * 0.55, 0, Math.PI * 2)
  ctx.fillStyle = gloss
  ctx.fill()
  ctx.restore()
}

export async function renderCardImage(card: PactCard): Promise<Blob> {
  // Make sure the display fonts are ready before drawing text.
  try {
    await Promise.all([
      document.fonts.load('600 60px Fraunces'),
      document.fonts.load('700 44px Fraunces'),
      document.fonts.load('500 26px Inter'),
    ])
  } catch {
    // System fallbacks still produce a clean image.
  }

  const canvas = document.createElement('canvas')
  canvas.width = WIDTH
  canvas.height = HEIGHT
  const ctx = canvas.getContext('2d')

  if (!ctx) {
    throw new Error('Canvas unavailable')
  }

  const colors = TYPE_COLORS[card.type]

  // Background
  const bg = ctx.createLinearGradient(0, 0, WIDTH, HEIGHT)
  bg.addColorStop(0, '#f7f3ea')
  bg.addColorStop(1, '#efe9db')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, WIDTH, HEIGHT)

  // Soft type-colored glow, top-left
  const glow = ctx.createRadialGradient(140, 80, 40, 140, 80, 620)
  glow.addColorStop(0, `${colors.main}22`)
  glow.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, WIDTH, HEIGHT)

  // Double frame
  ctx.strokeStyle = 'rgba(154, 116, 52, 0.55)'
  ctx.lineWidth = 3
  ctx.strokeRect(26, 26, WIDTH - 52, HEIGHT - 52)
  ctx.strokeStyle = 'rgba(154, 116, 52, 0.28)'
  ctx.lineWidth = 1.5
  ctx.strokeRect(38, 38, WIDTH - 76, HEIGHT - 76)

  // Type accent bar
  ctx.fillStyle = colors.main
  ctx.fillRect(26, 26, WIDTH - 52, 7)

  const padX = 92

  // Template badge
  const badgeLabel = templateLabel(card.template, card.type).toUpperCase()
  ctx.font = '600 24px Inter, sans-serif'
  const badgeWidth = ctx.measureText(badgeLabel).width + 48
  ctx.fillStyle = colors.soft
  ctx.beginPath()
  ctx.roundRect(padX, 92, badgeWidth, 48, 24)
  ctx.fill()
  ctx.fillStyle = colors.main
  ctx.textBaseline = 'middle'
  ctx.fillText(badgeLabel, padX + 24, 92 + 25)

  // Signed chip
  ctx.font = '500 22px Inter, sans-serif'
  const signedLabel = '✓ wallet-signed'
  const signedWidth = ctx.measureText(signedLabel).width + 44
  ctx.fillStyle = 'rgba(154, 116, 52, 0.14)'
  ctx.beginPath()
  ctx.roundRect(padX + badgeWidth + 16, 92, signedWidth, 48, 24)
  ctx.fill()
  ctx.fillStyle = '#9a7434'
  ctx.fillText(signedLabel, padX + badgeWidth + 16 + 22, 92 + 25)

  // Title
  ctx.fillStyle = '#1b1810'
  ctx.font = '600 60px Fraunces, Georgia, serif'
  ctx.textBaseline = 'alphabetic'
  const titleLines = wrapText(ctx, card.title, WIDTH - padX * 2 - 200, 2)
  let y = 226

  for (const line of titleLines) {
    ctx.fillText(line, padX, y)
    y += 70
  }

  // Condition
  ctx.fillStyle = '#4c4638'
  ctx.font = '500 28px Inter, sans-serif'
  const conditionLines = wrapText(ctx, card.condition, WIDTH - padX * 2 - 200, 2)

  for (const line of conditionLines) {
    ctx.fillText(line, padX, y + 6)
    y += 42
  }

  // Divider
  ctx.strokeStyle = 'rgba(201, 192, 172, 0.9)'
  ctx.lineWidth = 2
  ctx.setLineDash([2, 10])
  ctx.beginPath()
  ctx.moveTo(padX, 508)
  ctx.lineTo(WIDTH - padX, 508)
  ctx.stroke()
  ctx.setLineDash([])

  // Amount (or the co-sign line for attest cards)
  const amount = card.stake
    ? formatTokenAmount(card.stake.amount, card.stake.decimals, card.stake.symbol)
    : 'Co-sign with your wallet'
  ctx.fillStyle = '#1b1810'
  ctx.font = card.stake ? '700 52px Fraunces, Georgia, serif' : '600 40px Fraunces, Georgia, serif'
  ctx.fillText(amount, padX, 578)

  ctx.fillStyle = '#857d6b'
  ctx.font = '500 24px Inter, sans-serif'
  const baseCaption = amountCaption(card.template, card.type)
  const caption =
    card.type === 'drop' && card.winners
      ? `${baseCaption} · ${card.winners} winners`
      : baseCaption
  ctx.fillText(caption, padX, 614)

  // Creator + brand, right-aligned
  ctx.textAlign = 'right'
  ctx.fillStyle = '#4c4638'
  ctx.font = '600 26px Inter, sans-serif'
  ctx.fillText(`by ${displayCreator(card.creator)}`, WIDTH - padX, 578)
  ctx.fillStyle = '#857d6b'
  ctx.font = '500 22px Inter, sans-serif'
  ctx.fillText('pact · signed conditional cards on Sphere', WIDTH - padX, 614)
  ctx.textAlign = 'left'

  // Wax seal, top-right
  drawSeal(ctx, WIDTH - 172, 172, 86)

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob)
      } else {
        reject(new Error('Could not render the image'))
      }
    }, 'image/png')
  })
}
