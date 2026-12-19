#!/usr/bin/env bash
# Creates three TESTNET wallets with zcash-devtool and writes .env:
#   wallets/merchant-cold   – café seed + spending key (keep OFF the server)
#   wallets/merchant-watch  – watch-only wallet from the UFVK (the ONLY one the server uses)
#   wallets/customer        – a test customer wallet for the demo payment
set -euo pipefail
cd "$(dirname "$0")/.."

DEVTOOL="${DEVTOOL_BIN:-$HOME/zcash-devtool/target/release/zcash-devtool}"
W="$(pwd)/wallets"
if [ ! -x "$DEVTOOL" ]; then
  echo "zcash-devtool not found at $DEVTOOL"
  echo "Build it first:  git clone https://github.com/zcash/zcash-devtool ~/zcash-devtool && cd ~/zcash-devtool && cargo build --release"
  exit 1
fi
mkdir -p "$W"

if [ ! -d "$W/merchant-cold" ]; then
  echo "==> Creating café (merchant) testnet wallet — seed is encrypted to wallets/merchant-cold.age"
  echo "" | "$DEVTOOL" wallet -w "$W/merchant-cold" init --name cafe -i "$W/merchant-cold.age" -n test
fi
UFVK="$("$DEVTOOL" wallet -w "$W/merchant-cold" list-accounts | awk '/UFVK:/{print $2; exit}')"
[ -n "$UFVK" ] || { echo "Could not read UFVK"; exit 1; }

if [ ! -d "$W/merchant-watch" ]; then
  echo "==> Creating WATCH-ONLY server wallet from the viewing key (no spending key)"
  "$DEVTOOL" wallet -w "$W/merchant-watch" init-fvk --name cafe-watch --fvk "$UFVK"
fi
MERCHANT_ADDRESS="$("$DEVTOOL" wallet -w "$W/merchant-watch" list-addresses | awk '/Default Address:/{print $3; exit}')"

if [ ! -d "$W/customer" ]; then
  echo "==> Creating test CUSTOMER wallet"
  echo "" | "$DEVTOOL" wallet -w "$W/customer" init --name customer -i "$W/customer.age" -n test
fi
CUSTOMER_ADDRESS="$("$DEVTOOL" wallet -w "$W/customer" list-addresses | awk '/Default Address:/{print $3; exit}')"

# Write .env, keeping any OVERPAY_TOKEN already there.
TOKEN=""
[ -f .env ] && TOKEN="$(grep -E '^OVERPAY_TOKEN=' .env | cut -d= -f2- || true)"
cat > .env <<EOF
# --- AI (Overpay) ---
OVERPAY_TOKEN=${TOKEN}
OVERPAY_MODEL=openai/gpt-5-mini
# --- Zcash ---
ZCASH_NETWORK=testnet
MERCHANT_ADDRESS=${MERCHANT_ADDRESS}
DEVTOOL_BIN=${DEVTOOL}
WATCH_WALLET_DIR=${W}/merchant-watch
# Used only if CoinGecko is unreachable (tenge per 1 ZEC):
ZEC_KZT_RATE=350000
PORT=3000
EOF

echo
echo "Done."
echo "  Café receiving address (watch-only server knows only the viewing key):"
echo "    $MERCHANT_ADDRESS"
echo "  Test customer address — send TAZ here from https://faucet.testnet.valargroup.dev/ :"
echo "    $CUSTOMER_ADDRESS"
echo
echo "Next: put your Overpay developer key into .env (OVERPAY_TOKEN=...) and run: npm start"
