import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { buildPaymentUri, formatZec, base64url, decodeMemoHex, displayTxid } from "../src/zip321.js";
import { normalizeCart, cartTotalKzt } from "../src/menu.js";
import { kztToZats } from "../src/rates.js";
import { matchPayments, readReceivedOutputs } from "../src/watcher.js";
import { parseWaiterJson, buildPrompt } from "../src/ai.js";

test("formatZec follows ZIP-321 decimal rules", () => {
  assert.equal(formatZec(100_000_000n), "1");
  assert.equal(formatZec(340_000n), "0.0034");
  assert.equal(formatZec(1n), "0.00000001");
  assert.throws(() => formatZec(0n));
});

test("buildPaymentUri encodes amount, base64url memo and message", () => {
  const uri = buildPaymentUri({ address: "utest1abc", zats: 340_000n, memo: "ZecWaiter #ABC234", message: "AITU café: order 1" });
  assert.equal(uri, `zcash:utest1abc?amount=0.0034&memo=${base64url(Buffer.from("ZecWaiter #ABC234"))}&message=AITU%20caf%C3%A9%3A%20order%201`);
  assert.ok(!uri.includes("="+"=")); // no base64 padding
  assert.throws(() => buildPaymentUri({ address: "tmXYZ", zats: 1n, memo: "x" }), /shielded/);
});

test("decodeMemoHex trims zero padding and ignores empty memos", () => {
  const raw = Buffer.alloc(512);
  Buffer.from("ZecWaiter #ABC234").copy(raw);
  assert.equal(decodeMemoHex(raw.toString("hex")), "ZecWaiter #ABC234");
  const empty = Buffer.alloc(512);
  empty[0] = 0xf6;
  assert.equal(decodeMemoHex(empty.toString("hex")), null);
  assert.equal(decodeMemoHex(null), null);
});

test("displayTxid reverses byte order", () => {
  assert.equal(displayTxid("0102ff"), "ff0201");
});

test("normalizeCart uses menu prices only and drops unknown items", () => {
  const cart = normalizeCart([{ id: "latte", qty: 2, priceKzt: 1 }, { id: "unicorn", qty: 1 }, { id: "LATTE", qty: 1 }, { id: "croissant", qty: 0 }]);
  assert.deepEqual(cart.map((l) => [l.id, l.qty, l.lineKzt]), [["latte", 3, 3600]]);
  assert.equal(cartTotalKzt(cart), 3600);
});

test("kztToZats rounds up to 100 zatoshis", () => {
  assert.equal(kztToZats(1900, 350000), 542900n); // 0.00542857.. ZEC -> 0.005429
});

test("matchPayments: paid, unconfirmed, underpaid, and unrelated memos", () => {
  const orders = [
    { id: "AAAAAA", memoTag: "ZecWaiter #AAAAAA", amountZats: "500000", status: "awaiting_payment" },
    { id: "BBBBBB", memoTag: "ZecWaiter #BBBBBB", amountZats: "500000", status: "awaiting_payment" },
    { id: "CCCCCC", memoTag: "ZecWaiter #CCCCCC", amountZats: "500000", status: "awaiting_payment" },
    { id: "DDDDDD", memoTag: "ZecWaiter #DDDDDD", amountZats: "500000", status: "awaiting_payment" },
  ];
  const outputs = [
    { txid: "t1", zats: 500000n, memo: "ZecWaiter #AAAAAA", minedHeight: 10 },
    { txid: "t2", zats: 500000n, memo: "ZecWaiter #BBBBBB", minedHeight: null },
    { txid: "t3", zats: 100000n, memo: "ZecWaiter #CCCCCC", minedHeight: 12 },
    { txid: "t4", zats: 900000n, memo: "hello", minedHeight: 12 },
  ];
  const u = Object.fromEntries(matchPayments(orders, outputs).map((x) => [x.order.id, x]));
  assert.equal(u.AAAAAA.status, "paid");
  assert.equal(u.AAAAAA.minedHeight, 10);
  assert.equal(u.BBBBBB.status, "seen_unconfirmed");
  assert.equal(u.CCCCCC.status, "underpaid");
  assert.equal(u.DDDDDD, undefined);
});

test("parseWaiterJson tolerates prose around JSON and re-prices the cart", () => {
  const r = parseWaiterJson('Sure! {"reply":"Готово","cart":[{"id":"raf","qty":1}],"checkout":true} ');
  assert.equal(r.reply, "Готово");
  assert.equal(r.checkout, true);
  assert.equal(r.cart[0].lineKzt, 1400);
  assert.throws(() => parseWaiterJson("no json here"));
});

test("buildPrompt includes menu, cart and recent history", () => {
  const p = buildPrompt({ history: [{ role: "user", text: "латте" }], cart: normalizeCart([{ id: "latte", qty: 1 }]) });
  assert.match(p, /latte x1/);
  assert.match(p, /Customer: латте/);
  assert.match(p, /baursak/);
});

test("readReceivedOutputs reads a zcash_client_sqlite-shaped DB", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zw-"));
  const db = path.join(dir, "data.sqlite");
  const memo = Buffer.alloc(512);
  Buffer.from("ZecWaiter #AAAAAA").copy(memo);
  const { DatabaseSync } = await import("node:sqlite");
  const conn = new DatabaseSync(db);
  conn.exec(`
    CREATE TABLE v_transactions (txid BLOB, mined_height INTEGER, block_time INTEGER, account_uuid BLOB);
    CREATE TABLE v_tx_outputs (txid BLOB, output_pool INTEGER, output_index INTEGER, to_account_uuid BLOB, is_change INTEGER, value INTEGER, memo BLOB);
    INSERT INTO v_transactions VALUES (x'0102', 4800000, 1797690000, x'aa');
    INSERT INTO v_tx_outputs VALUES (x'0102', 3, 0, x'aa', 0, 500000, x'${memo.toString("hex")}');
    INSERT INTO v_tx_outputs VALUES (x'0102', 3, 1, x'aa', 1, 7, x'${memo.toString("hex")}');
  `);
  conn.close();
  const out = await readReceivedOutputs({ walletDir: dir });
  assert.equal(out.length, 1);
  assert.equal(out[0].memo, "ZecWaiter #AAAAAA");
  assert.equal(out[0].zats, 500000n);
  assert.equal(out[0].txid, "0201");
  assert.equal(out[0].minedHeight, 4800000);
});
