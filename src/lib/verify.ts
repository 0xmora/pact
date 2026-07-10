/**
 * Cryptographic verification of Sphere `sign_message` signatures.
 *
 * Mirrors the Sphere SDK signing scheme exactly:
 *   digest    = SHA256(SHA256(varint(len(prefix)) || prefix || varint(len(msg)) || msg))
 *   prefix    = "Sphere Signed Message:\n"
 *   signature = 130 hex chars: v (2) + r (64) + s (64), where v = 31 + recoveryParam
 *
 * Verification recovers the compressed secp256k1 public key from the
 * signature and compares it to the expected signer. Imported share links are
 * rejected unless the signature recovers to the card's creator pubkey.
 */
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { sha256 } from '@noble/hashes/sha2.js'

const SIGN_MESSAGE_PREFIX = 'Sphere Signed Message:\n'

const SIGNATURE_HEX = /^[0-9a-f]{130}$/
const COMPRESSED_PUBKEY_HEX = /^0[23][0-9a-f]{64}$/

function varint(length: number): Uint8Array {
  if (length < 253) {
    return new Uint8Array([length])
  }

  return new Uint8Array([253, length & 0xff, (length >> 8) & 0xff])
}

function hashSignMessage(message: string): Uint8Array {
  const encoder = new TextEncoder()
  const prefix = encoder.encode(SIGN_MESSAGE_PREFIX)
  const body = encoder.encode(message)
  const prefixLen = varint(prefix.length)
  const bodyLen = varint(body.length)

  const full = new Uint8Array(prefixLen.length + prefix.length + bodyLen.length + body.length)
  let offset = 0
  full.set(prefixLen, offset)
  offset += prefixLen.length
  full.set(prefix, offset)
  offset += prefix.length
  full.set(bodyLen, offset)
  offset += bodyLen.length
  full.set(body, offset)

  return sha256(sha256(full))
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = ''

  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, '0')
  }

  return hex
}

export function isValidSignatureFormat(signature: string): boolean {
  return SIGNATURE_HEX.test(signature)
}

export function isValidCompressedPubkey(pubkey: string): boolean {
  return COMPRESSED_PUBKEY_HEX.test(pubkey)
}

/**
 * Verify that `signature` over `message` was produced by `expectedPubkey`
 * (33-byte compressed secp256k1 key, lowercase hex).
 */
export function verifySignedMessage(
  message: string,
  signature: string,
  expectedPubkey: string,
): boolean {
  if (!SIGNATURE_HEX.test(signature) || !COMPRESSED_PUBKEY_HEX.test(expectedPubkey)) {
    return false
  }

  const recovery = Number.parseInt(signature.slice(0, 2), 16) - 31

  if (recovery < 0 || recovery > 3) {
    return false
  }

  try {
    const compact = signature.slice(2)
    const digest = hashSignMessage(message)
    const recoveredPoint = secp256k1.Signature.fromHex(compact, 'compact')
      .addRecoveryBit(recovery)
      .recoverPublicKey(digest)
    return bytesToHex(recoveredPoint.toBytes(true)) === expectedPubkey
  } catch {
    return false
  }
}
