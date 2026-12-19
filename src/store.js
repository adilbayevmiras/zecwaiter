// Tiny JSON-file order store (single process, demo scale).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I

export function newOrderCode() {
  const bytes = crypto.randomBytes(6);
  return [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join("");
}

export class OrderStore {
  constructor(file) {
    this.file = file;
    this.orders = new Map();
    try {
      for (const o of JSON.parse(fs.readFileSync(file, "utf8"))) this.orders.set(o.id, o);
    } catch {
      /* first run */
    }
  }
  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify([...this.orders.values()], null, 2));
    fs.renameSync(tmp, this.file);
  }
  create(order) {
    this.orders.set(order.id, order);
    this.save();
    return order;
  }
  get(id) {
    return this.orders.get(id) || null;
  }
  update(id, patch) {
    const o = this.orders.get(id);
    if (!o) return null;
    Object.assign(o, patch);
    this.save();
    return o;
  }
  pending() {
    return [...this.orders.values()].filter((o) => o.status === "awaiting_payment" || o.status === "seen_unconfirmed");
  }
  list() {
    return [...this.orders.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
}
