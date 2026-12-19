#!/usr/bin/env bash
# Show the test customer wallet's address and balance (after syncing).
# If the faucet paid a transparent receiver, pass --shield to move it into the shielded pool.
set -euo pipefail
cd "$(dirname "$0")/.."
DEVTOOL="${DEVTOOL_BIN:-$HOME/zcash-devtool/target/release/zcash-devtool}"
W="$(pwd)/wallets/customer"
"$DEVTOOL" wallet -w "$W" list-addresses | awk '/Default Address:/{print "Address: " $3; exit}'
"$DEVTOOL" wallet -w "$W" sync
"$DEVTOOL" wallet -w "$W" balance
if [ "${1:-}" = "--shield" ]; then
  "$DEVTOOL" wallet -w "$W" shield -i "$(pwd)/wallets/customer.age"
fi
