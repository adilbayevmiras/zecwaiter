// Payment watcher. The server holds ONLY a viewing key (UFVK) in a watch-only
// zcash-devtool wallet. It syncs from lightwalletd, trial-decrypts shielded
// outputs, and reads received notes + memos from the wallet's SQLite DB.
import { execFile } from "node:child_process";
import path from "node:path";
import { decodeMemoHex, displayTxid } from "./zip321.js";

function run(cmd, args, { timeout = 300_000 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        err.message += `\n${String(stderr).slice(-2000)}`;
        return reject(err);
      }
      resolve(stdout);
    });
  });
}

const RECEIVED_SQL = `
SELECT DISTINCT
  lower(hex(o.txid)) AS txid,
  o.output_pool      AS pool,
  o.output_index     AS idx,
  o.value            AS value,
  lower(hex(o.memo)) AS memo,
  t.mined_height     AS mined_height,
  t.block_time       AS block_time
FROM v_tx_outputs o
JOIN v_transactions t ON t.txid = o.txid
WHERE o.to_account_uuid IS NOT NULL
  AND (o.is_change = 0 OR o.is_change IS NULL)
  AND o.memo IS NOT NULL;`;

let nodeSqlite;
async function loadNodeSqlite() {
  if (nodeSqlite === undefined) {
    try {
      // Built into Node >= 22.5 (no flag needed from 22.13). Silence the experimental warning.
      const origEmit = process.emitWarning;
      process.emitWarning = (w, ...a) => (String(w).includes("SQLite") ? undefined : origEmit.call(process, w, ...a));
      nodeSqlite = await import("node:sqlite");
      process.emitWarning = origEmit;
    } catch {
      nodeSqlite = null;
    }
  }
  return nodeSqlite;
}

async function queryRows(db, sqliteBin) {
  const mod = await loadNodeSqlite();
  if (mod && !process.env.FORCE_SQLITE_CLI) {
    const conn = new mod.DatabaseSync(db, { readOnly: true });
    try { return conn.prepare(RECEIVED_SQL).all(); } finally { conn.close(); }
  }
  const out = await run(sqliteBin, ["-readonly", "-json", db, RECEIVED_SQL], { timeout: 30_000 });
  return out.trim() ? JSON.parse(out) : [];
}

/** Read received shielded outputs (with decoded memo text) from the watch-only wallet DB. */
export async function readReceivedOutputs({ walletDir, sqliteBin = "sqlite3" }) {
  const db = path.join(walletDir, "data.sqlite");
  const rows = await queryRows(db, sqliteBin);
  return rows.map((r) => ({
    txid: displayTxid(r.txid),
    pool: r.pool,
    index: r.idx,
    zats: BigInt(r.value),
    memo: decodeMemoHex(r.memo),
    minedHeight: r.mined_height ?? null,
    blockTime: r.block_time ?? null,
  }));
}

export async function syncWallet({ devtoolBin, walletDir, server }) {
  const args = ["wallet", "-w", walletDir, "sync", "--enhance"];
  if (server) args.push("-s", server);
  await run(devtoolBin, args, { timeout: 600_000 });
}

/**
 * Pure matching step. An output pays an order when its memo contains the
 * order's memo tag. Several outputs with the same tag are summed.
 * Returns a list of { order, status, receivedZats, txids, minedHeight }.
 */
export function matchPayments(pendingOrders, outputs) {
  const updates = [];
  for (const order of pendingOrders) {
    const hits = outputs.filter((o) => o.memo && o.memo.includes(order.memoTag));
    if (!hits.length) continue;
    const received = hits.reduce((s, h) => s + h.zats, 0n);
    const expected = BigInt(order.amountZats);
    const allMined = hits.every((h) => h.minedHeight != null);
    let status;
    if (received < expected) status = "underpaid";
    else status = allMined ? "paid" : "seen_unconfirmed";
    updates.push({
      order,
      status,
      receivedZats: received.toString(),
      txids: [...new Set(hits.map((h) => h.txid))],
      minedHeight: allMined ? Math.max(...hits.map((h) => h.minedHeight)) : null,
    });
  }
  return updates;
}

export class PaymentWatcher {
  constructor({ store, env, log = console.log, onPaid = () => {} }) {
    this.store = store;
    this.env = env;
    this.log = log;
    this.onPaid = onPaid;
    this.running = false;
    this.lastSyncAt = null;
    this.lastError = null;
    this.timer = null;
  }
  get enabled() {
    return Boolean(this.env.DEVTOOL_BIN && this.env.WATCH_WALLET_DIR);
  }
  start() {
    if (!this.enabled) {
      this.log("[watcher] DEVTOOL_BIN / WATCH_WALLET_DIR not set — payment detection is OFF.");
      return;
    }
    const tick = async () => {
      await this.tick();
      const busy = this.store.pending().length > 0;
      this.timer = setTimeout(tick, (busy ? 10 : 60) * 1000);
    };
    tick();
  }
  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      await syncWallet({ devtoolBin: this.env.DEVTOOL_BIN, walletDir: this.env.WATCH_WALLET_DIR, server: this.env.LIGHTWALLETD });
      const outputs = await readReceivedOutputs({ walletDir: this.env.WATCH_WALLET_DIR, sqliteBin: this.env.SQLITE_BIN || "sqlite3" });
      for (const u of matchPayments(this.store.pending(), outputs)) {
        if (u.order.status === u.status) continue;
        const patch = { status: u.status, receivedZats: u.receivedZats, txids: u.txids, minedHeight: u.minedHeight };
        if (u.status === "paid") patch.paidAt = new Date().toISOString();
        this.store.update(u.order.id, patch);
        this.log(`[watcher] order ${u.order.id} -> ${u.status} (${u.txids.join(",")})`);
        if (u.status === "paid") this.onPaid(this.store.get(u.order.id));
      }
      this.lastSyncAt = new Date().toISOString();
      this.lastError = null;
    } catch (err) {
      this.lastError = err.message.split("\n")[0];
      this.log(`[watcher] ${err.message}`);
    } finally {
      this.running = false;
    }
  }
}
