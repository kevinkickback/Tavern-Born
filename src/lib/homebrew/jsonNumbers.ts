function decimalIdentity(token: string) {
  const [mantissa, exponent = '0'] = token.toLowerCase().split('e')
  const sign = mantissa.startsWith('-') ? '-' : ''
  const [whole, fraction = ''] = mantissa.slice(sign.length).split('.')
  const digits = (whole + fraction).replace(/^0+/, '')
  if (!digits) return `${sign}0`
  const significant = digits.replace(/0+$/, '')
  return `${sign}${significant}e${Number(exponent) - fraction.length + digits.length - significant.length}`
}

export function hasUnsafeJsonNumber(document: string) {
  // Skip quoted strings and detect numeric values JSON.parse cannot preserve.
  const tokens = /"(?:\\.|[^"\\])*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g
  for (const [token] of document.matchAll(tokens)) {
    if (token[0] === '"') continue
    const value = Number(token)
    const identity = decimalIdentity(token)
    if (
      !Number.isFinite(value) ||
      identity !== decimalIdentity(String(value)) ||
      (Number.isInteger(value) && identity !== decimalIdentity(BigInt(value).toString()))
    )
      return true
  }
  return false
}
