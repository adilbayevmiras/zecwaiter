// The AI waiter. Inference is bought per call from Overpay with merchant credits.
import { Client } from "@overpay/sdk";
import { CAFE_NAME, menuForPrompt, normalizeCart } from "./menu.js";

export const INFERENCE_LISTING_ID = "7d695e95-6c9c-5a26-a685-57fec7f8bfad";

let client = null;
function getClient(env) {
  if (!env.OVERPAY_TOKEN) throw new Error("OVERPAY_TOKEN is not set (create a developer key at overpay.com/account/api_keys)");
  if (!client) client = new Client({ baseUrl: env.OVERPAY_BASE_URL || "https://overpay.com", token: env.OVERPAY_TOKEN });
  return client;
}

export function buildPrompt({ history, cart }) {
  const cartText = cart.length ? cart.map((l) => `${l.id} x${l.qty}`).join(", ") : "(empty)";
  const transcript = history
    .slice(-12)
    .map((m) => `${m.role === "user" ? "Customer" : "Waiter"}: ${String(m.text).slice(0, 600)}`)
    .join("\n");
  return `You are the friendly AI waiter of "${CAFE_NAME}", a student café at Astana IT University in Kazakhstan.
Customers pay in shielded Zcash (ZEC); prices are shown in tenge (₸) and converted at checkout.

MENU (id: name — price):
${menuForPrompt()}

Rules:
- Only sell items from the menu, by their exact id. Never invent items or prices.
- Keep the whole cart in "cart" (the full current order, not just changes). Remove items when asked.
- Answer in the customer's language (Russian, Kazakh or English). Be short: 1–3 sentences, warm, a little playful.
- You may suggest one pairing (e.g. a croissant with a latte), but don't push.
- Set "checkout": true only when the customer clearly confirms they are done and want to pay.
- If asked about privacy: payment is a shielded Zcash transaction; the café only sees the amount and the order number in the memo.

Current cart: ${cartText}

Conversation so far:
${transcript}

Reply with ONLY a JSON object, no markdown:
{"reply": "<what you say to the customer>", "cart": [{"id": "<menu id>", "qty": <integer>}], "checkout": <true|false>}`;
}

/** Pull the first JSON object out of a model answer. */
export function parseWaiterJson(text) {
  if (typeof text !== "string") throw new Error("empty model answer");
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("model answer had no JSON");
  const obj = JSON.parse(text.slice(start, end + 1));
  return {
    reply: String(obj.reply || "").trim() || "…",
    cart: normalizeCart(obj.cart),
    checkout: obj.checkout === true,
  };
}

/**
 * Ask the waiter. Returns { reply, cart, checkout, costCents, model }.
 */
export async function askWaiter({ history, cart }, env = process.env) {
  const c = getClient(env);
  const model = env.OVERPAY_MODEL || "openai/gpt-5-mini";
  const prompt = buildPrompt({ history, cart });
  const paid = await c.placeAndPay({
    listingId: INFERENCE_LISTING_ID,
    buyerNote: { model, prompt },
    authorizationCents: Number(env.OVERPAY_AUTH_CENTS || 25),
  });
  const final = await c.wait(paid.orderId, { pollMs: 700, timeoutMs: 90_000 }).wait();
  const order = final.order || {};
  if (order.fulfillment_status && order.fulfillment_status !== "delivered") {
    throw new Error(`Overpay order ${paid.orderId} ended as ${order.fulfillment_status}`);
  }
  let delivered = order.delivered_content;
  if (typeof delivered === "string") {
    try { delivered = JSON.parse(delivered); } catch { delivered = { description: delivered }; }
  }
  if (delivered?.error) throw new Error(`Inference error: ${delivered.error}`);
  const parsed = parseWaiterJson(delivered?.description);
  const costCents = Number(delivered?.charged_cents ?? delivered?.usage?.cost_cents ?? NaN);
  return { ...parsed, costCents: Number.isFinite(costCents) ? costCents : null, model: delivered?.model || model, overpayOrderId: paid.orderId };
}
