const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const LABEL = { awaiting_payment: "ждёт оплату", seen_unconfirmed: "в мемпуле", paid: "оплачен", underpaid: "недоплата" };

async function refresh() {
  try {
    const r = await (await fetch("/api/orders")).json();
    const w = r.watcher || {};
    $("#sync").textContent = w.enabled ? `sync: ${w.lastSyncAt ? new Date(w.lastSyncAt).toLocaleTimeString("ru-RU") : "…"}${w.lastError ? " ⚠" : ""}` : "sync: выключен";
    $("#sync").title = w.lastError || "";
    const orders = r.orders || [];
    const paid = orders.filter((o) => o.status === "paid");
    $("#sPaid").textContent = paid.length;
    $("#sZec").textContent = (paid.reduce((s, o) => s + Number(o.receivedZats || 0), 0) / 1e8).toFixed(6);
    const usd = paid.reduce((s, o) => s + (o.revenueUsd || 0), 0);
    $("#sUsd").textContent = usd ? `$${usd.toFixed(2)}` : "—";
    const ai = orders.reduce((s, o) => s + (o.aiCostCents || 0), 0);
    $("#sAi").textContent = ai ? `$${(ai / 100).toFixed(4)}` : "—";
    if (!orders.length) return;
    $("#rows").innerHTML = orders
      .map((o) => {
        const items = o.cart.map((l) => `${esc(l.name)} × ${l.qty}`).join("<br>");
        const tx = o.txids.length
          ? `<a target="_blank" rel="noopener" href="https://${o.network === "mainnet" ? "mainnet" : "testnet"}.zcashexplorer.app/transactions/${o.txids[0]}">${o.txids[0].slice(0, 10)}…</a>${o.minedHeight ? `<br><span class="muted">блок ${o.minedHeight}</span>` : ""}`
          : `<span class="muted">—</span>`;
        return `<tr><td><strong>#${o.id}</strong><br><span class="muted">${new Date(o.createdAt).toLocaleTimeString("ru-RU")}</span></td>
          <td>${items}</td><td>${o.totalKzt} ₸<br><span class="muted">${o.amountZec} ZEC</span></td>
          <td><span class="pill ${o.status}">${LABEL[o.status] || o.status}</span></td><td>${tx}</td></tr>`;
      })
      .join("");
  } catch { /* retry */ }
}
refresh();
setInterval(refresh, 3000);
