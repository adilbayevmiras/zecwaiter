#!/usr/bin/env bash
# Pay a ZIP-321 payment request from the test customer wallet.
#   scripts/customer-pay.sh                 -> pays the newest unpaid order of the running ZecWaiter
#   scripts/customer-pay.sh 'zcash:utest1…' -> pays the given payment URI
set -euo pipefail
cd "$(dirname "$0")/.."
DEVTOOL="${DEVTOOL_BIN:-$HOME/zcash-devtool/target/release/zcash-devtool}"
W="$(pwd)/wallets/customer"
PORT="$(grep -E '^PORT=' .env 2>/dev/null | cut -d= -f2)"; PORT="${PORT:-3000}"

URI="${1:-}"
if [ -z "$URI" ]; then
  URI="$(curl -fsS "http://localhost:${PORT}/api/orders" | node -e '
    let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{
      const o=(JSON.parse(s).orders||[]).find(o=>o.status==="awaiting_payment");
      if(!o){console.error("Нет неоплаченных заказов. Оформите заказ на http://localhost:'"$PORT"'");process.exit(1)}
      console.error(`Заказ #${o.id}: ${o.amountZec} ZEC (${o.totalKzt} ₸)`);
      process.stdout.write(o.paymentUri);
    })')"
fi

echo "==> Syncing customer wallet…"
"$DEVTOOL" wallet -w "$W" sync
"$DEVTOOL" wallet -w "$W" balance
echo "==> Paying: $URI"
"$DEVTOOL" wallet -w "$W" pay -i "$(pwd)/wallets/customer.age" --payment-uri "$URI" --disable-confirmation
echo "==> Sent. The café server will see it after the next sync (usually 1–2 blocks)."
