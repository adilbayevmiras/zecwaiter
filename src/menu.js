// Campus café menu. Prices are in Kazakhstani tenge (KZT).
export const CAFE_NAME = "AITU Coffee Point";

export const MENU = [
  { id: "americano", name: "Американо", nameEn: "Americano", priceKzt: 800, category: "coffee" },
  { id: "latte", name: "Латте", nameEn: "Latte", priceKzt: 1200, category: "coffee" },
  { id: "cappuccino", name: "Капучино", nameEn: "Cappuccino", priceKzt: 1100, category: "coffee" },
  { id: "raf", name: "Раф ванильный", nameEn: "Vanilla raf", priceKzt: 1400, category: "coffee" },
  { id: "tea", name: "Чай с молоком", nameEn: "Milk tea", priceKzt: 500, category: "tea" },
  { id: "matcha", name: "Матча латте", nameEn: "Matcha latte", priceKzt: 1500, category: "tea" },
  { id: "croissant", name: "Круассан", nameEn: "Croissant", priceKzt: 700, category: "food" },
  { id: "baursak", name: "Бауырсаки (5 шт.)", nameEn: "Baursaks (5 pcs)", priceKzt: 600, category: "food" },
  { id: "samsa", name: "Самса с говядиной", nameEn: "Beef samsa", priceKzt: 650, category: "food" },
  { id: "sandwich", name: "Сэндвич с курицей", nameEn: "Chicken sandwich", priceKzt: 1300, category: "food" },
  { id: "cheesecake", name: "Чизкейк", nameEn: "Cheesecake", priceKzt: 1250, category: "dessert" },
];

const byId = new Map(MENU.map((m) => [m.id, m]));

export function findItem(id) {
  return byId.get(String(id || "").toLowerCase()) || null;
}

/**
 * Normalise a cart coming from the AI or the browser: keep only known items,
 * integer quantities 1..20, merge duplicates. Prices always come from MENU,
 * never from the model, so the AI cannot change what the customer pays.
 */
export function normalizeCart(rawCart) {
  const merged = new Map();
  for (const line of Array.isArray(rawCart) ? rawCart : []) {
    const item = findItem(line && line.id);
    if (!item) continue;
    const qty = Math.max(0, Math.min(20, Math.floor(Number(line.qty) || 0)));
    if (!qty) continue;
    merged.set(item.id, Math.min(20, (merged.get(item.id) || 0) + qty));
  }
  return [...merged.entries()].map(([id, qty]) => {
    const item = findItem(id);
    return { id, name: item.name, qty, priceKzt: item.priceKzt, lineKzt: item.priceKzt * qty };
  });
}

export function cartTotalKzt(cart) {
  return cart.reduce((sum, l) => sum + l.lineKzt, 0);
}

export function menuForPrompt() {
  return MENU.map((m) => `- ${m.id}: ${m.name} (${m.nameEn}) — ${m.priceKzt} ₸`).join("\n");
}
