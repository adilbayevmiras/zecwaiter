// ZecWaiter — AI waiter for a campus café that takes shielded Zcash.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import QRCode from "qrcode";

import { CAFE_NAME, MENU, normalizeCart, cartTotalKzt } from "./src/menu.js";
import { askWaiter } from "./src/ai.js";
import { buildPaymentUri, formatZec } from "./src/zip321.js";
import { getZecKztRate, kztToZats } from "./src/rates.js";
import { OrderStore, newOrderCode } from "./src/store.js";
import { PaymentWatcher } from "./src/watcher.js";

const ROOT = path.dirname(fileURLToPath(import.meta.url));

// --- .env loader (no dependency) ---
function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || line.trim().startsWith("#")) continue;
    if (process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
loadEnv(path.join(ROOT, ".env"));
const env = process.env;

const PORT = Number(env.PORT || 3000);
const NETWORK = env.ZCASH_NETWORK || "testnet";
const store = new OrderStore(path.join(ROOT, "data", "orders.json"));
const watcher = new PaymentWatcher({ store, env });
const aiCostBySession = new Map();

// --- small helpers ---
function send(res, status, body, type = "application/json; charset=utf-8") {
  const data = type.startsWith("application/json") ? JSON.stringify(body) : body;
  res.writeHead(status, {
    "Content-Type": type,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  });
  res.end(data);
}
async function readJson(req, limit = 64 * 1024) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw Object.assign(new Error("body too large"), { status: 413 });
    chunks.push(c);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw Object.assign(new Error("invalid JSON"), { status: 400 }); }
}
// Per-IP rate limit for the paid AI endpoint, so nobody can drain the credits.
const hits = new Map();
function rateLimited(ip, max = Number(env.CHAT_PER_MINUTE || 12)) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  arr.push(now);
  hits.set(ip, arr);
  return arr.length > max;
}
function publicOrder(o) {
  return {
    id: o.id, status: o.status, createdAt: o.createdAt, paidAt: o.paidAt || null,
    cart: o.cart, totalKzt: o.totalKzt, amountZec: o.amountZec, rateKzt: o.rateKzt,
    paymentUri: o.paymentUri, qr: o.qr, memoTag: o.memoTag, network: o.network,
    txids: o.txids || [], minedHeight: o.minedHeight || null, receivedZats: o.receivedZats || null,
    aiCostCents: o.aiCostCents ?? null, revenueUsd: o.revenueUsd ?? null,
  };
}

const STATIC = {
  "/": "index.html", "/kitchen": "kitchen.html", "/app.js": "app.js", "/kitchen.js": "kitchen.js", "/style.css": "style.css",
};
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const ip = req.socket.remoteAddress || "?";
  try {
    if (req.method === "GET" && STATIC[url.pathname]) {
      const f = path.join(ROOT, "public", STATIC[url.pathname]);
      return send(res, 200, fs.readFileSync(f), TYPES[path.extname(f)]);
    }

    if (req.method === "GET" && url.pathname === "/api/config") {
      return send(res, 200, {
        cafe: CAFE_NAME, network: NETWORK, menu: MENU,
        watcher: { enabled: watcher.enabled, lastSyncAt: watcher.lastSyncAt, lastError: watcher.lastError },
        ai: { configured: Boolean(env.OVERPAY_TOKEN), model: env.OVERPAY_MODEL || "openai/gpt-5-mini" },
        merchantConfigured: Boolean(env.MERCHANT_ADDRESS),
      });
    }

    if (req.method === "POST" && url.pathname === "/api/chat") {
      if (rateLimited(ip)) return send(res, 429, { error: "Слишком много сообщений, подождите минуту." });
      const body = await readJson(req);
      const history = (Array.isArray(body.history) ? body.history : [])
        .filter((m) => m && (m.role === "user" || m.role === "assistant"))
        .map((m) => ({ role: m.role, text: String(m.text || "").slice(0, 600) }))
        .slice(-12);
      if (!history.length || history[history.length - 1].role !== "user") return send(res, 400, { error: "last message must be from the customer" });
      const cart = normalizeCart(body.cart);
      const r = await askWaiter({ history, cart }, env);
      const session = String(body.session || "").slice(0, 64);
      if (session && r.costCents != null) aiCostBySession.set(session, (aiCostBySession.get(session) || 0) + r.costCents);
      return send(res, 200, { reply: r.reply, cart: r.cart, totalKzt: cartTotalKzt(r.cart), checkout: r.checkout, costCents: r.costCents, model: r.model });
    }

    if (req.method === "POST" && url.pathname === "/api/orders") {
      if (!env.MERCHANT_ADDRESS) return send(res, 500, { error: "MERCHANT_ADDRESS is not configured (run scripts/setup-wallets.sh)" });
      const body = await readJson(req);
      const cart = normalizeCart(body.cart);
      if (!cart.length) return send(res, 400, { error: "cart is empty" });
      const totalKzt = cartTotalKzt(cart);
      const rate = await getZecKztRate({ env });
      const zats = kztToZats(totalKzt, rate.kzt);
      const id = newOrderCode();
      const memoTag = `ZecWaiter #${id}`;
      const paymentUri = buildPaymentUri({
        address: env.MERCHANT_ADDRESS, zats, memo: memoTag,
        message: `${CAFE_NAME}: order ${id} (${totalKzt} KZT)`,
      });
      const qr = await QRCode.toDataURL(paymentUri, { errorCorrectionLevel: "M", margin: 1, width: 320 });
      const session = String(body.session || "").slice(0, 64);
      const order = store.create({
        id, status: "awaiting_payment", createdAt: new Date().toISOString(), network: NETWORK,
        cart, totalKzt, rateKzt: rate.kzt, rateSource: rate.source,
        amountZats: zats.toString(), amountZec: formatZec(zats), memoTag, paymentUri, qr,
        aiCostCents: session ? aiCostBySession.get(session) ?? null : null,
        revenueUsd: rate.usd ? Number(((Number(zats) / 1e8) * rate.usd).toFixed(4)) : null,
      });
      if (watcher.enabled) setTimeout(() => watcher.tick(), 2000);
      return send(res, 201, publicOrder(order));
    }

    let m;
    if (req.method === "GET" && (m = url.pathname.match(/^\/api\/orders\/([A-Z0-9]{6})$/))) {
      const o = store.get(m[1]);
      return o ? send(res, 200, publicOrder(o)) : send(res, 404, { error: "not found" });
    }

    if (req.method === "GET" && url.pathname === "/api/orders") {
      const list = store.list().slice(0, 50).map((o) => {
        const p = publicOrder(o);
        delete p.qr; // kitchen screen doesn't need QR images
        return p;
      });
      return send(res, 200, { orders: list, watcher: { enabled: watcher.enabled, lastSyncAt: watcher.lastSyncAt, lastError: watcher.lastError } });
    }

    send(res, 404, { error: "not found" });
  } catch (err) {
    console.error(err);
    send(res, err.status || 500, { error: err.message.split("\n")[0] });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`ZecWaiter running: http://localhost:${PORT}  (kitchen: http://localhost:${PORT}/kitchen)`);
  console.log(`Network: ${NETWORK} | AI: ${env.OVERPAY_TOKEN ? "Overpay" : "NOT CONFIGURED"} | Merchant address: ${env.MERCHANT_ADDRESS ? "set" : "NOT SET"}`);
  watcher.start();
});
