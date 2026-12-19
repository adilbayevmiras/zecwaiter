const $ = (s) => document.querySelector(s);
const session = crypto.randomUUID();
const state = { history: [], cart: [], order: null, busy: false, poll: null };

const fmtKzt = (n) => `${Number(n).toLocaleString("ru-RU")} ₸`;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function addMsg(role, text, extra = "") {
  const div = document.createElement("div");
  div.className = `msg ${role}`;
  div.innerHTML = `<div class="bubble">${esc(text)}${extra}</div>`;
  $("#messages").appendChild(div);
  $("#messages").scrollTop = $("#messages").scrollHeight;
  return div;
}

function renderCart() {
  const list = $("#cartList");
  if (!state.cart.length) {
    list.innerHTML = `<li class="muted">Пока пусто — просто напишите официанту.</li>`;
  } else {
    list.innerHTML = state.cart
      .map((l) => `<li><span>${esc(l.name)} × ${l.qty}</span><span>${fmtKzt(l.lineKzt)}</span></li>`)
      .join("");
  }
  const total = state.cart.reduce((s, l) => s + l.lineKzt, 0);
  $("#total").textContent = fmtKzt(total);
  $("#payBtn").disabled = !state.cart.length || Boolean(state.order);
}

async function api(path, body) {
  const res = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
  return j;
}

async function say(text) {
  if (state.busy || !text.trim()) return;
  state.busy = true;
  $("#sendBtn").disabled = true;
  addMsg("user", text);
  state.history.push({ role: "user", text });
  const typing = addMsg("assistant typing", "Официант думает…");
  try {
    const r = await api("/api/chat", { history: state.history, cart: state.cart, session });
    typing.remove();
    const cost = r.costCents != null ? `<span class="cost">ИИ-ответ стоил ${(r.costCents / 100).toFixed(4)} $ · ${esc(r.model)} via Overpay</span>` : "";
    addMsg("assistant", r.reply, cost);
    state.history.push({ role: "assistant", text: r.reply });
    if (!state.order) {
      state.cart = r.cart;
      renderCart();
      if (r.checkout && state.cart.length) await checkout();
    }
  } catch (e) {
    typing.remove();
    addMsg("assistant error", `Ошибка: ${e.message}`);
  } finally {
    state.busy = false;
    $("#sendBtn").disabled = false;
    $("#input").focus();
  }
}

async function checkout() {
  if (state.order || !state.cart.length) return;
  $("#payBtn").disabled = true;
  try {
    const o = await api("/api/orders", { cart: state.cart, session });
    state.order = o;
    $("#checkout").classList.remove("hidden");
    $("#orderId").textContent = `#${o.id}`;
    $("#qr").src = o.qr;
    $("#amountZec").textContent = o.amountZec;
    $("#amountKzt").textContent = `(${fmtKzt(o.totalKzt)} по курсу ${Math.round(o.rateKzt).toLocaleString("ru-RU")} ₸/ZEC)`;
    $("#walletLink").href = o.paymentUri;
    addMsg("assistant", `Заказ #${o.id} оформлен: ${o.amountZec} ZEC. Отсканируйте QR справа — как только платёж появится в сети, я передам заказ на кухню.`);
    renderCart();
    renderStatus(o);
    state.poll = setInterval(pollOrder, 4000);
  } catch (e) {
    addMsg("assistant error", `Не получилось оформить заказ: ${e.message}`);
    $("#payBtn").disabled = false;
  }
}

function renderStatus(o) {
  const order = ["awaiting_payment", "seen_unconfirmed", "paid"];
  const idx = order.indexOf(o.status);
  document.querySelectorAll("#steps li").forEach((li, i) => {
    li.classList.toggle("done", idx >= 0 && i < idx);
    li.classList.toggle("now", i === idx);
  });
  const st = $("#status");
  if (o.status === "paid") {
    st.textContent = `Оплачено ✅ Заказ #${o.id} уже на кухне.`;
    st.className = "status ok";
  } else if (o.status === "underpaid") {
    st.textContent = `Пришло меньше нужной суммы (${Number(o.receivedZats) / 1e8} ZEC). Доплатите разницу с тем же memo.`;
    st.className = "status warn";
  } else if (o.status === "seen_unconfirmed") {
    st.textContent = "Платёж виден в сети, ждём включения в блок (~1–2 мин)…";
  }
  if (o.txids && o.txids.length) {
    const t = o.txids[0];
    const explorer = o.network === "mainnet" ? "https://mainnet.zcashexplorer.app/transactions/" : "https://testnet.zcashexplorer.app/transactions/";
    $("#txInfo").innerHTML = `tx: <a href="${explorer}${t}" target="_blank" rel="noopener">${t.slice(0, 10)}…${t.slice(-6)}</a>${o.minedHeight ? ` · блок ${o.minedHeight}` : ""}`;
  }
}

async function pollOrder() {
  if (!state.order) return;
  try {
    const o = await api(`/api/orders/${state.order.id}`);
    const was = state.order.status;
    state.order = o;
    renderStatus(o);
    if (o.status === "paid" && was !== "paid") {
      clearInterval(state.poll);
      addMsg("assistant", `Оплата получена — спасибо! Заказ #${o.id} готовим, заберите у стойки через пару минут ☕`);
    }
  } catch { /* keep polling */ }
}

$("#form").addEventListener("submit", (e) => {
  e.preventDefault();
  const v = $("#input").value;
  $("#input").value = "";
  say(v);
});
$("#chips").addEventListener("click", (e) => {
  const t = e.target.closest("button");
  if (t) say(t.dataset.say);
});
$("#payBtn").addEventListener("click", checkout);
$("#copyUri").addEventListener("click", async () => {
  if (!state.order) return;
  await navigator.clipboard.writeText(state.order.paymentUri);
  $("#copyUri").textContent = "Скопировано ✓";
  setTimeout(() => ($("#copyUri").textContent = "Скопировать ссылку"), 1500);
});

(async () => {
  try {
    const c = await api("/api/config");
    $("#cafe").textContent = c.cafe;
    $("#netBadge").textContent = c.network;
    if (!c.ai.configured) addMsg("assistant error", "ИИ не настроен: добавьте OVERPAY_TOKEN в .env");
  } catch { /* offline */ }
  addMsg("assistant", "Сәлем! Я ИИ-официант AITU Coffee Point. Что будете заказывать? Можно писать по-русски, по-казахски или по-английски.");
  renderCart();
})();
