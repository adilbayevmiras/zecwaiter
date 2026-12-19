# ZecWaiter ☕ — an AI waiter that takes shielded Zcash

**ZecWaiter** is an AI waiter for a campus café. Students order in plain chat (Russian, Kazakh or English).
The waiter builds the order, shows prices in tenge, and turns the bill into a **ZIP-321 payment
request (QR)** for **shielded ZEC**. The café server holds **only a viewing key**. It notices the payment
by itself, matches it to the order through the encrypted memo, and moves the order to the kitchen screen.
The AI's own thinking is paid for per message from **Overpay** credits, and the kitchen screen shows
what the AI cost next to the ZEC the café took in.

| | |
|---|---|
| **Category** | I. Payments, Finance & Commerce (starter: *Campus Café Checkout*) |
| **Challenge** | Overpay Challenge: Open for Business |
| **Network** | Zcash **testnet** (TAZ). No real funds are used. |
| **Team** | Miras Adilbayev (@adilbayevmiras), solo: idea, product, testing, demo. Code was written with significant AI assistance (Claude); see *AI assistance* below. |
| **License** | MIT |

## The problem

A student café wants to accept Zcash, but:
- the cashier can't stand there checking a block explorer for every coffee;
- the customer shouldn't have to type addresses, amounts or memos by hand;
- the café should never keep a hot wallet that can *spend* on a server facing the internet.

## What works now

1. **Chat ordering with an AI waiter**: menu-aware and multilingual. It keeps a structured cart; prices always come from the server menu, never from the model.
2. **Tenge → ZEC checkout**: live ZEC/KZT rate (CoinGecko), with a configurable fallback.
3. **ZIP-321 payment request + QR**: the café's shielded Unified Address, the exact amount, and a memo `ZecWaiter #ORDERID` (base64url), plus an `Open in wallet` link.
4. **Automatic payment detection with a watch-only wallet**: `zcash-devtool` syncs a wallet created from the café's **UFVK** (no spending key). The server trial-decrypts shielded outputs, reads the memo, and checks amount and confirmations. The order moves *awaiting payment → seen in mempool → paid (mined)*. Underpayments are flagged.
5. **Kitchen screen** (`/kitchen`): live paid orders with tx links, ZEC revenue, and AI spend on Overpay.
6. **Test customer wallet script** that pays the exact ZIP-321 URI from the terminal, for a reproducible demo.

**Main use case:** *"Латте и круассан, пожалуйста" → "That's all, I want to pay" → scan QR → order appears as paid on the kitchen screen a block later.*

## How Zcash is used (and why)

- **Shielded payments (to a Unified Address; the demo payment went through the shielded Ironwood pool):** customers don't reveal their balance or history to the café or to other students. The only thing the café learns is *amount + order number*.
- **Memos (ZIP-302) as the order reference:** the memo is encrypted on-chain and visible only to the café's viewing key. This replaces "address per customer" while keeping one receiving address.
- **ZIP-321 payment requests:** one QR or link carries address, amount and memo, so there's no manual typing and no wrong amounts.
- **Viewing keys (ZIP-310 / ZIP-316 UFVK):** the server can *see* payments but cannot *spend* them.

### Who sees what

| Party | Sees | Doesn't see |
|---|---|---|
| Public blockchain observers | that a shielded tx happened | sender, receiver, amount, memo |
| Café server (UFVK) | incoming amount + memo (order id) for **its own** address | customer's address, balance, other txs |
| Café owner (seed in `merchant-cold`) | everything the server sees, plus the ability to spend | customer's other activity |
| Overpay / AI model | chat text and the cart for that message | any Zcash address, key or tx |
| lightwalletd server | which compact blocks the wallet downloads (standard light-client leak) | memos, amounts |

### What gives which guarantee
- **From Zcash:** confidentiality of the payment, integrity of amount and memo, finality once mined.
- **From this app:** order↔payment matching (memo tag + amount ≥ price), price integrity (server-side menu), rate-limiting of the paid AI endpoint.
- **From third parties:** CoinGecko (price), the lightwalletd server `testnet.zec.rocks` (chain data), Overpay (AI inference).

## Architecture

```
Browser (chat + QR)  ──►  server.js (Node, no framework)
                           ├─ /api/chat   → Overpay inference (@overpay/sdk, gpt-5-mini) → JSON {reply, cart, checkout}
                           ├─ /api/orders → KZT→ZEC, ZIP-321 URI + QR, order store (data/orders.json)
                           └─ PaymentWatcher (every 10 s while orders are pending)
                                 zcash-devtool wallet -w wallets/merchant-watch sync --enhance
                                 → read v_tx_outputs / v_transactions (node:sqlite, read-only)
                                 → match memo "ZecWaiter #ID", amount, mined height → status
Kitchen screen (/kitchen) ◄── /api/orders
```

## Install (macOS / Linux)

Prerequisites: **Node.js 22.13+** (built-in `node:sqlite`), **Rust** (for zcash-devtool), git.

```bash
# 1. Rust + zcash-devtool (≈10–15 min first build)
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
source "$HOME/.cargo/env"
git clone https://github.com/zcash/zcash-devtool ~/zcash-devtool
(cd ~/zcash-devtool && cargo build --release)

# 2. This app
git clone https://github.com/adilbayevmiras/zecwaiter && cd zecwaiter
npm install

# 3. Testnet wallets: café cold wallet → UFVK → watch-only server wallet, plus a test customer
./scripts/setup-wallets.sh        # writes .env and prints the customer address

# 4. Overpay developer key (https://overpay.com/account/api_keys) → .env
#    OVERPAY_TOKEN=...
```

Config lives in `.env` (see `.env.example`). Secrets are placeholders only; `.env`, `wallets/` and `data/` are git-ignored.

## Run

```bash
npm start
# customer UI:   http://localhost:3000
# kitchen screen: http://localhost:3000/kitchen
```

## Test

```bash
npm test     # ZIP-321 encoding, memo decoding, cart re-pricing, KZT→zats, payment matching, wallet DB reader
```

### Reproduce the demo end-to-end (testnet)

1. Fund the test customer: send TAZ from https://faucet.testnet.valargroup.dev/ to the address printed by `setup-wallets.sh`.
   Check with `./scripts/customer-balance.sh`. Faucet notes need ~10 confirmations before they can be spent.
2. `npm start`, open http://localhost:3000, order something, and say you want to pay.
3. Click **Copy link** under the QR and pay it from the customer wallet:
   ```bash
   ./scripts/customer-pay.sh                       # pays the newest unpaid order
   ./scripts/customer-pay.sh 'zcash:utest1...?...'  # or an explicit ZIP-321 URI
   ```
   (Any testnet wallet that supports ZIP-321 can scan the QR instead.)
4. Within 1–2 blocks the customer page shows **Paid ✅**, and the order shows up on `/kitchen` with its tx link.

Expected result: the order status moves `awaiting_payment → seen_unconfirmed → paid`, and the kitchen counters update.

### Verified on testnet

End-to-end run on Zcash testnet (Dec 19, 2026): order `#H9E4X3` (latte + croissant, 1 900 ₸ = 0.006117 TAZ at 310 644 ₸/ZEC)
was paid from the test customer wallet with the ZIP-321 URI. The watch-only server detected it from the encrypted memo
`ZecWaiter #H9E4X3`: tx `cb94a99cf07cfaebd70194e0b87e954a0436544b0a995bebb83df54de1b7cbc0`, mined at height 4 762 850.
The order flipped to **paid** on the customer page and the kitchen screen. Each AI reply cost ≈ $0.002 in Overpay credits.

## Limitations, known issues, assumptions

- **Testnet only.** It is built on `zcash-devtool`, which its authors mark *not for production*. A production café would run the same watch-only logic on Zallet or a librustzcash service.
- The demo keeps `wallets/merchant-cold` (the seed) on the same laptop for convenience. **The server process only reads `wallets/merchant-watch`.** In production the cold wallet lives on a different device.
- Detection latency is about a block (~75 s) plus sync time. Unmined transactions show as "seen" only if the light-client server delivers them.
- One receiving address with memo-based matching. If a customer's wallet strips the memo, the payment can't be matched automatically and needs manual reconciliation. Address-per-order (diversified addresses) is a planned improvement.
- The orders store is a JSON file with no auth on `/kitchen`. That's fine for a local demo, not for a public deployment.
- The ZEC/KZT rate comes from CoinGecko. If CoinGecko is unreachable, `ZEC_KZT_RATE` is used.
- The unit tests use a fixture SQLite DB shaped like the `zcash_client_sqlite` views; the end-to-end demo uses real testnet transactions.

## Overpay usage

Every waiter reply is a paid Overpay order (`listing 7d695e95-…`, model `openai/gpt-5-mini`, $0.25 authorization, charged at cost). The cost of each reply shows under the message, and the totals are on the kitchen screen. That's a first step towards a café agent that **pays for its own inference from the ZEC it earns**.

## Prior work, reuse and AI assistance

- Everything in this repository was built during Zcash Build Weekend (Dec 19–20, 2026). No prior code.
- Reused: [`zcash-devtool`](https://github.com/zcash/zcash-devtool) (Apache-2.0/MIT, used as an external binary), [`@overpay/sdk`](https://www.npmjs.com/package/@overpay/sdk), [`qrcode`](https://www.npmjs.com/package/qrcode) (MIT).
- **Significant AI assistance:** most of the code and this README were drafted with Claude (Anthropic) from the author's product decisions. The author chose the product, set up the wallets and keys, tested on testnet and recorded the demo.

## Links

- Repository: https://github.com/adilbayevmiras/zecwaiter
- Demo video (Telegram, Submission topic): https://t.me/zcashkz/595/1510
- Submitted commit: the commit that adds this line (see the submission form)
