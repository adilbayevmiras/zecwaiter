// ZEC price in tenge. Live from CoinGecko, cached; falls back to ZEC_KZT_RATE.
const CACHE_MS = 5 * 60 * 1000;
let cache = null;

export async function getZecKztRate({ fetchFn = fetch, env = process.env } = {}) {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache;
  try {
    const res = await fetchFn(
      "https://api.coingecko.com/api/v3/simple/price?ids=zcash&vs_currencies=kzt,usd",
      { signal: AbortSignal.timeout(6000) }
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = await res.json();
    const kzt = Number(j?.zcash?.kzt);
    const usd = Number(j?.zcash?.usd);
    if (!(kzt > 0)) throw new Error("no kzt price");
    cache = { kzt, usd: usd > 0 ? usd : null, source: "CoinGecko", at: Date.now() };
    return cache;
  } catch (err) {
    const kzt = Number(env.ZEC_KZT_RATE || 0);
    if (kzt > 0) return { kzt, usd: null, source: "ZEC_KZT_RATE (fallback)", at: Date.now() };
    throw new Error(`No ZEC/KZT rate: ${err.message}. Set ZEC_KZT_RATE in .env.`);
  }
}

/** Convert tenge to zatoshis, rounded up to the nearest 100 zatoshis. */
export function kztToZats(kzt, rateKztPerZec) {
  const zats = Math.ceil(((kzt / rateKztPerZec) * 1e8) / 100) * 100;
  return BigInt(zats);
}

export function _resetRateCache() {
  cache = null;
}
