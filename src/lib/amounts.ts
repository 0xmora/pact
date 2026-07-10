/**
 * Decimal-safe token amount conversion. All wallet amounts are base units
 * (smallest units) as strings; the UI works with human decimal strings.
 * BigInt only — floating point never touches token math.
 */

const MAX_AMOUNT_DIGITS = 30

/** True when `value` is a valid positive human amount for `decimals`. */
export function isValidHumanAmount(value: string, decimals: number): boolean {
  const trimmed = value.trim()

  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    return false
  }

  const [whole, fraction = ''] = trimmed.split('.')

  if (fraction.length > decimals) {
    return false
  }

  if (whole.length + fraction.length > MAX_AMOUNT_DIGITS) {
    return false
  }

  return /[1-9]/.test(trimmed)
}

/** "1.5" with 8 decimals -> "150000000". Throws on invalid input. */
export function toBaseUnits(value: string, decimals: number): string {
  if (!isValidHumanAmount(value, decimals)) {
    throw new Error('Invalid amount')
  }

  const [whole, fraction = ''] = value.trim().split('.')
  const paddedFraction = fraction.padEnd(decimals, '0')
  const combined = `${whole}${paddedFraction}`.replace(/^0+(?=\d)/, '')
  return BigInt(combined).toString()
}

/** "150000000" with 8 decimals -> "1.5" (trailing zeros trimmed). */
export function fromBaseUnits(baseUnits: string, decimals: number): string {
  if (!/^\d+$/.test(baseUnits)) {
    return '0'
  }

  const units = BigInt(baseUnits)

  if (decimals === 0) {
    return units.toString()
  }

  const divisor = 10n ** BigInt(decimals)
  const whole = units / divisor
  const fraction = (units % divisor).toString().padStart(decimals, '0').replace(/0+$/, '')
  return fraction ? `${whole}.${fraction}` : whole.toString()
}

/** True when `amount` (base units) is a positive integer string. */
export function isValidBaseUnits(amount: string): boolean {
  return /^[1-9]\d*$/.test(amount) && amount.length <= MAX_AMOUNT_DIGITS + 18
}

/** Compare two base-unit strings; true when balance covers cost. */
export function coversAmount(balance: string, cost: string): boolean {
  if (!/^\d+$/.test(balance) || !/^\d+$/.test(cost)) {
    return false
  }

  return BigInt(balance) >= BigInt(cost)
}

/** Display helper: "1.5 UCT". */
export function formatTokenAmount(amount: string, decimals: number, symbol: string): string {
  return `${fromBaseUnits(amount, decimals)} ${symbol}`
}
