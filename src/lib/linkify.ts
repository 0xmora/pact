/**
 * Split free text into text and https-link segments for safe rendering.
 *
 * Strictly https only, validated with the URL parser, so a crafted
 * `javascript:` or lookalike scheme can never become a clickable link. The
 * caller renders segments as React elements — no HTML is ever constructed.
 */
export type TextSegment = { kind: 'text'; value: string } | { kind: 'url'; value: string }

const URL_PATTERN = /https:\/\/[^\s<>"'`]+/g
const MAX_SEGMENTS = 24

/** Trailing punctuation that belongs to the sentence, not the URL. */
function trimTrailing(url: string): string {
  let out = url

  while (/[.,;:!?)\]]$/.test(out)) {
    // Keep a closing paren that is balanced by one inside the URL.
    if (out.endsWith(')') && (out.match(/\(/g) ?? []).length >= (out.match(/\)/g) ?? []).length) {
      break
    }

    out = out.slice(0, -1)
  }

  return out
}

function isSafeHttpsUrl(value: string): boolean {
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'https:' && parsed.hostname.length > 0
  } catch {
    return false
  }
}

export function splitLinks(text: string): TextSegment[] {
  const segments: TextSegment[] = []
  let cursor = 0

  for (const match of text.matchAll(URL_PATTERN)) {
    if (segments.length >= MAX_SEGMENTS) {
      break
    }

    const raw = match[0]
    const url = trimTrailing(raw)
    const start = match.index ?? 0

    if (!isSafeHttpsUrl(url)) {
      continue
    }

    if (start > cursor) {
      segments.push({ kind: 'text', value: text.slice(cursor, start) })
    }

    segments.push({ kind: 'url', value: url })
    cursor = start + url.length
  }

  if (cursor < text.length) {
    segments.push({ kind: 'text', value: text.slice(cursor) })
  }

  return segments
}

/** Compact display form: host plus a shortened path. */
export function linkLabel(url: string): string {
  try {
    const parsed = new URL(url)
    const host = parsed.hostname.replace(/^www\./, '')
    const path = parsed.pathname === '/' ? '' : parsed.pathname
    const short = path.length > 18 ? `${path.slice(0, 15)}…` : path
    return `${host}${short}`
  } catch {
    return url.slice(0, 40)
  }
}

/** True when the whole string is one bare https link (e.g. a delivered code). */
export function isBareLink(text: string): boolean {
  const trimmed = text.trim()
  return /^https:\/\/\S+$/.test(trimmed) && isSafeHttpsUrl(trimmed)
}
