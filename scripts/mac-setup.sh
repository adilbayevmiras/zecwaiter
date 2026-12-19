#!/usr/bin/env bash
# One-shot setup for macOS. Run:
#   curl -fsSL https://raw.githubusercontent.com/adilbayevmiras/zecwaiter/main/scripts/mac-setup.sh | bash
# It is safe to run again: every step skips what is already done.
set -uo pipefail
say() { printf "\n\033[1;33m==> %s\033[0m\n" "$*"; }
die() { printf "\n\033[1;31m✗ %s\033[0m\n" "$*"; exit 1; }

# 1. Node.js
if ! command -v node >/dev/null 2>&1; then
  die "Node.js не найден. Скачайте LTS с https://nodejs.org, установите и запустите эту команду ещё раз."
fi
NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]')
NODE_MINOR=$(node -p 'process.versions.node.split(".")[1]')
if [ "$NODE_MAJOR" -lt 22 ] || { [ "$NODE_MAJOR" -eq 22 ] && [ "$NODE_MINOR" -lt 13 ]; }; then
  die "Нужен Node.js 22.13+ (сейчас $(node -v)). Установите LTS с https://nodejs.org"
fi
say "Node.js $(node -v) — ок"

# 2. Rust
if ! command -v cargo >/dev/null 2>&1; then
  [ -f "$HOME/.cargo/env" ] && source "$HOME/.cargo/env"
fi
if ! command -v cargo >/dev/null 2>&1; then
  say "Устанавливаю Rust…"
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y || die "Rust не установился"
  source "$HOME/.cargo/env"
fi
say "Rust $(rustc --version | cut -d' ' -f2) — ок"

# 3. zcash-devtool
DEVTOOL="$HOME/zcash-devtool/target/release/zcash-devtool"
if [ ! -x "$DEVTOOL" ]; then
  [ -d "$HOME/zcash-devtool" ] || git clone https://github.com/zcash/zcash-devtool "$HOME/zcash-devtool" || die "git clone zcash-devtool не удался"
  say "Собираю zcash-devtool (первый раз 10–15 минут; если сборка уже идёт в другом окне — эта подождёт её)…"
  (cd "$HOME/zcash-devtool" && cargo build --release) || die "Сборка zcash-devtool упала — покажите ошибку выше"
fi
say "zcash-devtool — ок"

# 4. App
APP="$HOME/zecwaiter"
if [ ! -d "$APP/.git" ]; then
  git clone https://github.com/adilbayevmiras/zecwaiter "$APP" || die "git clone zecwaiter не удался"
else
  (cd "$APP" && git pull --ff-only) || true
fi
cd "$APP"
say "npm install…"
npm install --no-audit --no-fund || die "npm install упал"

# 5. Wallets + .env
say "Создаю тестнет-кошельки (кафе, сервер-наблюдатель, покупатель)…"
DEVTOOL_BIN="$DEVTOOL" ./scripts/setup-wallets.sh || die "setup-wallets.sh упал — покажите ошибку выше"

# 6. Overpay key (typed by the person, never shown)
if ! grep -qE '^OVERPAY_TOKEN=.+' .env; then
  say "Вставьте developer key из https://overpay.com/account/api_keys (символы не отображаются) и нажмите Enter:"
  read -rs K </dev/tty
  echo
  if [ -n "$K" ]; then
    sed -i '' "s|^OVERPAY_TOKEN=.*|OVERPAY_TOKEN=${K}|" .env && say "Ключ Overpay сохранён в .env"
  else
    echo "Ключ пропущен — добавьте позже строкой OVERPAY_TOKEN=... в ~/zecwaiter/.env"
  fi
fi

say "Готово! Запуск: cd ~/zecwaiter && npm start   →   http://localhost:3000"
