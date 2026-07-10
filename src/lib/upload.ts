/**
 * Screenshot upload for proofs.
 *
 * Sphere DMs are text only, so a proof screenshot can't travel inside one. To
 * let a creator actually see it, the image is uploaded to nostr.build — the
 * Nostr ecosystem's public media host — and the returned https URL is appended
 * to the proof message. It's the same Nostr world Pact already lives in.
 *
 * nostr.build requires NIP-98 HTTP auth: a signed kind-27235 event carried in
 * the Authorization header. Pact signs it with the same local Nostr transport
 * key it already uses for the discovery feed — no account, no wallet prompt,
 * and the key grants nothing beyond "this uploader signed this request".
 *
 * This is the one place where something leaves the device, so it's opt-in and
 * clearly labelled in the UI. The upload carries no identity or funds; it's
 * just an image the participant chose to share as proof.
 */
import { loadOrCreateKeypair, signEvent } from './nostr'

const UPLOAD_ENDPOINT = 'https://nostr.build/api/v2/upload/files'
const NIP98_KIND = 27235
const ALLOWED_TYPES = ['image/png', 'image/jpeg', 'image/webp']
const MAX_BYTES = 5 * 1024 * 1024

export function isAllowedImage(file: File): string | null {
  if (!ALLOWED_TYPES.includes(file.type)) {
    return 'Use a PNG, JPG, or WEBP image.'
  }

  if (file.size > MAX_BYTES) {
    return 'The screenshot must be 5 MB or smaller.'
  }

  return null
}

function firstHttpsUrl(value: unknown, depth = 0): string | null {
  if (depth > 6 || value === null || value === undefined) {
    return null
  }

  if (typeof value === 'string') {
    return /^https:\/\/[^\s"']+$/.test(value) ? value : null
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      const found = firstHttpsUrl(item, depth + 1)

      if (found) {
        return found
      }
    }

    return null
  }

  if (typeof value === 'object') {
    // Prefer the common url-bearing keys, then fall back to a deep scan.
    const record = value as Record<string, unknown>

    for (const key of ['url', 'nip94_event', 'data', 'tags']) {
      const found = firstHttpsUrl(record[key], depth + 1)

      if (found) {
        return found
      }
    }

    for (const nested of Object.values(record)) {
      const found = firstHttpsUrl(nested, depth + 1)

      if (found) {
        return found
      }
    }
  }

  return null
}

/** NIP-98 auth header: base64 of a signed kind-27235 event bound to this request. */
function nip98Header(url: string, method: string): string {
  const { sk } = loadOrCreateKeypair()
  const event = signEvent(
    {
      created_at: Math.floor(Date.now() / 1000),
      kind: NIP98_KIND,
      tags: [
        ['u', url],
        ['method', method],
      ],
      content: '',
    },
    sk,
  )
  // The event JSON is pure ASCII (hex keys + simple fields), so btoa is safe.
  return `Nostr ${btoa(JSON.stringify(event))}`
}

/**
 * Upload an image and return its public https URL. Throws on any failure so the
 * caller can fall back to a text-only proof.
 */
export async function uploadScreenshot(file: File): Promise<string> {
  const validationError = isAllowedImage(file)

  if (validationError) {
    throw new Error(validationError)
  }

  const form = new FormData()
  form.append('file', file, file.name || 'proof.png')

  const response = await fetch(UPLOAD_ENDPOINT, {
    method: 'POST',
    headers: { Authorization: nip98Header(UPLOAD_ENDPOINT, 'POST') },
    body: form,
  })

  if (!response.ok) {
    throw new Error(`Upload failed (${response.status})`)
  }

  const json: unknown = await response.json()
  const url = firstHttpsUrl(json)

  if (!url) {
    throw new Error('Upload did not return a usable link.')
  }

  return url
}
