// Settlements: who should pay whom to settle the group, and paying with Razorpay.
// Opened as /5._settlements_razorpay/code.html?group=<group id>
// Needs config.js and guard.js (window.sb, window.sessionReady) loaded first.

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2, minimumFractionDigits: 0 });
const money = (n) => inr.format(Math.round(n * 100) / 100);
const nameOf = (p) => p?.full_name || p?.email || "Someone";
const initial = (p) => (nameOf(p).trim()[0] || "?").toUpperCase();
const round2 = (n) => Math.round(n * 100) / 100;

const groupId = new URLSearchParams(window.location.search).get("group");
let me = null;
let group = null;
let transfers = []; // [{ from, to, amount, status: "pending" | "paid", paidAt, id }]
let activeFilter = "all";

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const profileOf = (id) => group.group_members.find((m) => m.user_id === id)?.profiles;
const who = (id) => (id === me.id ? "You" : nameOf(profileOf(id)).split(/[\s@]/)[0]);

// --------------------------------------------------------------------------
// Data and maths
// --------------------------------------------------------------------------

async function loadGroup() {
  const { data, error } = await sb
    .from("groups")
    .select(`
      id, name,
      group_members ( user_id, profiles ( full_name, email ) ),
      expenses ( amount, paid_by, expense_splits ( user_id, amount ) ),
      settlements ( id, from_user, to_user, amount, status, paid_at )
    `)
    .eq("id", groupId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Group not found, or you are not a member of it.");
  return data;
}

// Net balance per member (+ = others owe them), after paid settlements
function netBalances(g) {
  const net = {};
  for (const m of g.group_members) net[m.user_id] = 0;
  for (const e of g.expenses) {
    net[e.paid_by] = (net[e.paid_by] || 0) + Number(e.amount);
    for (const s of e.expense_splits) net[s.user_id] = (net[s.user_id] || 0) - Number(s.amount);
  }
  for (const st of g.settlements) {
    if (st.status !== "paid") continue;
    net[st.from_user] += Number(st.amount);
    net[st.to_user] -= Number(st.amount);
  }
  for (const id in net) net[id] = round2(net[id]);
  return net;
}

// Fewest payments: repeatedly match the person who owes most
// with the person who is owed most.
function simplify(net) {
  const debtors = Object.entries(net).filter(([, v]) => v < -0.005).map(([id, v]) => ({ id, amt: -v }));
  const creditors = Object.entries(net).filter(([, v]) => v > 0.005).map(([id, v]) => ({ id, amt: v }));
  const result = [];
  while (debtors.length && creditors.length) {
    debtors.sort((a, b) => b.amt - a.amt);
    creditors.sort((a, b) => b.amt - a.amt);
    const d = debtors[0], c = creditors[0];
    const amt = round2(Math.min(d.amt, c.amt));
    result.push({ from: d.id, to: c.id, amount: amt, status: "pending" });
    d.amt = round2(d.amt - amt);
    c.amt = round2(c.amt - amt);
    if (d.amt <= 0.005) debtors.shift();
    if (c.amt <= 0.005) creditors.shift();
  }
  return result;
}

// How many payments it would take without simplifying:
// one per pair of people who still owe each other something.
function pairwiseCount(g) {
  const owe = {}; // owe["a|b"] = what a owes b
  const add = (a, b, amt) => { owe[a + "|" + b] = (owe[a + "|" + b] || 0) + amt; };
  for (const e of g.expenses) {
    for (const s of e.expense_splits) if (s.user_id !== e.paid_by) add(s.user_id, e.paid_by, Number(s.amount));
  }
  for (const st of g.settlements) if (st.status === "paid") add(st.from_user, st.to_user, -Number(st.amount));
  const ids = g.group_members.map((m) => m.user_id);
  let count = 0;
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const diff = (owe[ids[i] + "|" + ids[j]] || 0) - (owe[ids[j] + "|" + ids[i]] || 0);
      if (Math.abs(diff) > 0.005) count++;
    }
  }
  return count;
}

// --------------------------------------------------------------------------
// Rendering
// --------------------------------------------------------------------------

function transferRow(t) {
  const row = el("article", "p-lg flex flex-col sm:flex-row sm:items-center justify-between gap-md hover:bg-surface-pearl transition-colors duration-state-change");

  const left = el("div", "flex items-center gap-md");
  const pair = el("div", "flex items-center -space-x-2 shrink-0");
  pair.setAttribute("aria-hidden", "true");
  pair.append(
    el("span", "w-10 h-10 rounded-full bg-surface-pearl text-ink-muted-80 border border-hairline ring-2 ring-canvas inline-flex items-center justify-center font-caption text-caption-strong", initial(profileOf(t.from))),
    el("span", "w-10 h-10 rounded-full bg-primary text-on-primary ring-2 ring-canvas inline-flex items-center justify-center font-caption text-caption-strong", initial(profileOf(t.to))),
  );
  const text = el("div", "flex flex-col gap-xxs");
  const titleRow = el("div", "flex flex-wrap items-center gap-xs");
  titleRow.append(el("h3", "font-body text-body-strong text-ink", `${who(t.from)} → ${who(t.to)}`));
  if (t.status === "paid") {
    titleRow.append(el("span", "inline-flex items-center gap-xxs bg-success-bg text-success rounded-pill px-sm py-xxs font-fine text-fine-print", "Paid"));
  } else {
    titleRow.append(el("span", "inline-flex items-center gap-xxs bg-warning-bg text-warning rounded-pill px-sm py-xxs font-fine text-fine-print", "To pay"));
  }
  let sub;
  if (t.status === "paid") {
    const when = t.paidAt ? new Date(t.paidAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "";
    sub = `Razorpay · ${when}`;
  } else if (t.from === me.id) {
    sub = "You can pay this now";
  } else if (t.to === me.id) {
    sub = `Waiting for ${who(t.from)} to pay you`;
  } else {
    sub = "Between other members";
  }
  text.append(titleRow, el("p", "font-caption text-caption text-ink-muted-80", sub));
  left.append(pair, text);

  const right = el("div", "flex items-center justify-between sm:justify-end gap-md pl-[76px] sm:pl-0 shrink-0");
  right.append(el("span", "font-tagline text-tagline text-ink tabular-nums", money(t.amount)));
  if (t.status === "pending" && t.from === me.id) {
    const pay = el("button", "h-9 inline-flex items-center justify-center gap-xs bg-primary text-on-primary rounded-pill px-md font-caption text-caption-strong transition-transform duration-state-change ease-state-change active:scale-95", `Pay ${money(t.amount)}`);
    pay.type = "button";
    pay.addEventListener("click", () => payWithRazorpay(t, pay));
    right.append(pay);
  }
  row.append(left, right);
  return row;
}

function render() {
  const net = netBalances(group);
  const pending = simplify(net);
  const paid = group.settlements
    .filter((s) => s.status === "paid")
    .sort((a, b) => new Date(b.paid_at) - new Date(a.paid_at))
    .map((s) => ({ id: s.id, from: s.from_user, to: s.to_user, amount: Number(s.amount), status: "paid", paidAt: s.paid_at }));
  transfers = [...pending, ...paid];

  // Top section
  document.title = `${group.name} — Settlements — SplitSure`;
  document.getElementById("back-label").textContent = `Back to ${group.name}`;
  document.getElementById("settle-meta").textContent =
    `${group.name} · ${pending.length} ${pending.length === 1 ? "transfer" : "transfers"} left`;
  const myNet = net[me.id] || 0;
  document.getElementById("hero-owe").textContent = money(Math.max(0, -myNet));
  document.getElementById("hero-owed").textContent = money(Math.max(0, myNet));
  const settledTotal = paid.reduce((s, t) => s + t.amount, 0);
  document.getElementById("hero-settled").textContent = money(settledTotal);
  const outstanding = pending.reduce((s, t) => s + t.amount, 0);
  const pct = settledTotal + outstanding > 0 ? Math.round((settledTotal / (settledTotal + outstanding)) * 100) : 100;
  document.getElementById("hero-progress-pill").textContent = outstanding === 0 ? "All settled" : `${pct}% settled`;
  document.getElementById("hero-progress-bar").style.width = pct + "%";

  // Debt simplifier
  const before = pairwiseCount(group);
  document.getElementById("simplifier-before").textContent = `${before} ${before === 1 ? "transfer" : "transfers"}`;
  document.getElementById("simplifier-after").textContent = `${pending.length} ${pending.length === 1 ? "transfer" : "transfers"}`;
  const saved = Math.max(0, before - pending.length);
  document.getElementById("simplifier-saved").textContent = saved ? `${saved} fewer ${saved === 1 ? "payment" : "payments"}` : "Already simplest";

  renderList();
}

function renderList() {
  const list = document.getElementById("transfer-list");
  const shown = transfers.filter((t) => activeFilter === "all" || t.status === activeFilter);
  if (shown.length === 0) {
    const msg = transfers.length === 0 ? "Everyone is settled up. Nothing to pay." : "Nothing here.";
    list.replaceChildren(el("p", "p-lg font-caption text-caption text-ink-muted-80", msg));
  } else {
    list.replaceChildren(...shown.map(transferRow));
  }
  document.getElementById("transfer-count-pill").textContent = String(shown.length);
  document.querySelectorAll(".transfer-filter-pill").forEach((p) => {
    const on = p.dataset.filter === activeFilter;
    p.className = "transfer-filter-pill h-8 px-md rounded-pill font-caption " +
      (on ? "bg-primary text-on-primary text-caption-strong" : "text-ink-muted-80 hover:text-ink text-caption");
  });
}

// --------------------------------------------------------------------------
// Razorpay
// --------------------------------------------------------------------------

// Calls our FastAPI backend with the user's login token
async function api(path, body) {
  const { data } = await sb.auth.getSession();
  const res = await fetch(SPLITSURE_CONFIG.API_BASE + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + data.session.access_token,
    },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.detail || `Server error ${res.status}`);
  return json;
}

let checkoutScript = null;
function loadCheckout() {
  checkoutScript ||= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://checkout.razorpay.com/v1/checkout.js";
    s.onload = resolve;
    s.onerror = () => reject(new Error("Could not load Razorpay Checkout"));
    document.head.append(s);
  });
  return checkoutScript;
}

async function payWithRazorpay(t, button) {
  const label = button.textContent;
  button.disabled = true;
  button.textContent = "Starting…"; // the backend may take ~30 s to wake up on the free plan

  try {
    await loadCheckout();
    const order = await api("/settlements/order", { group_id: group.id, to_user: t.to, amount: t.amount.toFixed(2) });

    const rzp = new Razorpay({
      key: order.key_id,
      order_id: order.order_id,
      amount: order.amount,
      currency: order.currency,
      name: "SplitSure",
      description: `${group.name}: pay ${nameOf(profileOf(t.to))}`,
      prefill: { email: me.email, name: me.user_metadata?.full_name || "" },
      theme: { color: "#0066cc" },
      handler: async (response) => {
        // Razorpay says it's paid; our backend double-checks the signature
        try {
          await api("/settlements/verify", response);
          await refresh();
        } catch (err) {
          alert("Payment received, but we could not confirm it: " + err.message);
        }
      },
      modal: { ondismiss: () => { button.disabled = false; button.textContent = label; } },
    });
    rzp.on("payment.failed", (resp) => alert("Payment failed: " + (resp.error?.description || "unknown error")));
    rzp.open();
  } catch (err) {
    alert("Could not start payment: " + err.message);
    button.disabled = false;
    button.textContent = label;
  }
}

// --------------------------------------------------------------------------
// Start
// --------------------------------------------------------------------------

async function refresh() {
  try {
    group = await loadGroup();
    render();
  } catch (err) {
    console.error(err);
    document.getElementById("settle-meta").textContent = "Could not load";
    document.getElementById("transfer-list").replaceChildren(el("p", "p-lg font-caption text-caption text-error", err.message));
  }
}

(async () => {
  if (!groupId) {
    window.location.replace("/2._groups_dashboard/code.html");
    return;
  }
  me = await window.sessionReady;

  document.querySelectorAll("a[data-group-link]").forEach((a) => {
    a.href = a.getAttribute("href") + "?group=" + encodeURIComponent(groupId);
  });
  document.querySelectorAll(".transfer-filter-pill").forEach((p) => {
    p.addEventListener("click", () => { activeFilter = p.dataset.filter; renderList(); });
  });

  await refresh();
})();
