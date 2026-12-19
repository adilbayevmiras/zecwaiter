#!/usr/bin/env bash
# Pay a ZIP-321 payment request from the test customer wallet.
# Usage: scripts/customer-pay.sh 'zcash:utest1...?amount=0.0034&memo=...'
set -euo pipefail
cd "$(dirname "$0")/.."
URI="${1:?Usage: scripts/customer-pay.sh '<zcash: payment URI>'}"
DEVTOOL="${DEVTOOL_BIN:-$HOME/zcash-devtool/target/release/zcash-devtool}"
W="$(pwd)/wallets/customer"

echo "==> Syncing customer wallet…"
"$DEVTOOL" wallet -w "$W" sync
"$DEVTOOL" wallet -w "$W" balance
echo "==> Paying: $URI"
"$DEVTOOL" wallet -w "$W" pay -i "$(pwd)/wallets/customer.age" --payment-uri "$URI" --disable-confirmation
echo "==> Sent. The café server will see it after the next sync (usually 1–2 blocks)."
