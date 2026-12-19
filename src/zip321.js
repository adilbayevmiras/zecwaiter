// ZIP-321 payment requests and Zcash memo helpers.
// Spec: https://zips.z.cash/zip-0321

export const ZATOSHIS_PER_ZEC = 100_000_000n;

/** Base64url without padding, as ZIP-321 requires for the memo parameter. */
export function base64url(buf) {
  return Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Format zatoshis as a ZIP-321 decimal amount (max 8 decimals, no trailing zeros). */
export function formatZec(zats) {
  const z = BigInt(zats);
  if (z <= 0n) throw new Error("amount must be positive");
  const whole = z / ZATOSHIS_PER_ZEC;
  const frac = (z % ZATOSHIS_PER_ZEC).toString().padStart(8, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}`;
}

/** Percent-encode a qchar value for ZIP-321 (message / label). */
function qchar(s) {
  return encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
}

/**
 * Build a single-payment ZIP-321 URI.
 * @param {object} p
 * @param {string} p.address  shielded Unified (or Sapling) address
 * @param {bigint|number} p.zats  amount in zatoshis
 * @param {string} [p.memo]  UTF-8 memo text (max 512 bytes)
 * @param {string} [p.message]  human-readable note for the payer's wallet
 */
export function buildPaymentUri({ address, zats, memo, message }) {
  if (!address) throw new Error("address required");
  if (/^t/.test(address) && memo) throw new Error("memos need a shielded address");
  const params = [`amount=${formatZec(zats)}`];
  if (memo) {
    const bytes = Buffer.from(memo, "utf8");
    if (bytes.length > 512) throw new Error("memo longer than 512 bytes");
    params.push(`memo=${base64url(bytes)}`);
  }
  if (message) params.push(`message=${qchar(message)}`);
  return `zcash:${address}?${params.join("&")}`;
}

/**
 * Decode a memo as stored by zcash_client_sqlite (raw 512-byte field, given as hex).
 * Returns UTF-8 text, or null for an empty / non-text memo (ZIP-302).
 */
export function decodeMemoHex(hex) {
  if (!hex) return null;
  const buf = Buffer.from(hex, "hex");
  if (buf.length === 0) return null;
  const first = buf[0];
  if (first === 0xf6) return null; // "no memo"
  if (first >= 0xf5) return null; // reserved / arbitrary data, not text
  let end = buf.length;
  while (end > 0 && buf[end - 1] === 0) end--;
  return buf.subarray(0, end).toString("utf8");
}

/** Display txid (byte-reversed hex) from the internal byte order stored in SQLite. */
export function displayTxid(internalHex) {
  return Buffer.from(internalHex, "hex").reverse().toString("hex");
}
