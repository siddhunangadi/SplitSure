// Group ledger: one group's expenses, balances and member spend.
// Opened as /3._group_ledger/code.html?group=<group id>
// Needs guard.js (window.sb, window.sessionReady) loaded first.

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2, minimumFractionDigits: 0 });
const money = (n) => inr.format(Math.round(n * 100) / 100);
const signed = (n) => (n > 0 ? "+" : n < 0 ? "−" : "") + money(Math.abs(n));
const nameOf = (p) => p?.full_name || p?.email || "Someone";
const firstName = (p) => nameOf(p).split(/[\s@]/)[0];
const initial = (p) => (nameOf(p).trim()[0] || "?").toUpperCase();

const AVATAR_STYLES = [
  "bg-primary text-on-primary",
  "bg-success-bg text-success",
  "bg-canvas-parchment text-ink border border-hairline",
  "bg-surface-pearl text-ink-muted-80 border border-hairline",
];

const groupId = new URLSearchParams(window.location.search).get("group");
let me = null;
let group = null;   // the loaded group
let stats = {};     // user_id -> { paid, share, net }
let activeFilter = "all";
let selectedMember = null;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function icon(name, className = "material-symbols-outlined text-body") {
  const node = el("span", className, name);
  node.setAttribute("aria-hidden", "true");
  return node;
}

// --------------------------------------------------------------------------
// Data
// --------------------------------------------------------------------------

async function loadGroup() {
  const { data, error } = await sb
    .from("groups")
    .select(`
      id, name, invite_code, created_at, created_by,
      group_members ( user_id, role, profiles ( full_name, email ) ),
      expenses ( id, description, amount, paid_by, spent_on, created_at, created_by, receipt_url,
                 expense_splits ( user_id, amount ) ),
      settlements ( id, from_user, to_user, amount, status, paid_at )
    `)
    .eq("id", groupId)
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new Error("Group not found, or you are not a member of it.");

  data.expenses.sort((a, b) => (b.spent_on.localeCompare(a.spent_on)) || (new Date(b.created_at) - new Date(a.created_at)));
  // Put "me" first in the member list
  data.group_members.sort((a, b) => (a.user_id === me.id ? -1 : b.user_id === me.id ? 1 : 0));
  return data;
}

// For every member: what they paid, their share, and net (+ = others owe them)
function computeStats(g) {
  const s = {};
  for (const m of g.group_members) s[m.user_id] = { paid: 0, share: 0, net: 0 };
  for (const e of g.expenses) {
    if (s[e.paid_by]) s[e.paid_by].paid += Number(e.amount);
    for (const sp of e.expense_splits) if (s[sp.user_id]) s[sp.user_id].share += Number(sp.amount);
  }
  for (const id in s) s[id].net = s[id].paid - s[id].share;
  for (const st of g.settlements) {
    if (st.status !== "paid") continue;
    if (s[st.from_user]) s[st.from_user].net += Number(st.amount);
    if (s[st.to_user]) s[st.to_user].net -= Number(st.amount);
  }
  for (const id in s) s[id].net = Math.round(s[id].net * 100) / 100;
  return s;
}

const memberProfile = (userId) => group.group_members.find((m) => m.user_id === userId)?.profiles;
const displayName = (userId) => (userId === me.id ? "You" : firstName(memberProfile(userId)));

// --------------------------------------------------------------------------
// Rendering
// --------------------------------------------------------------------------

function renderHero() {
  document.title = `${group.name} — Group Ledger — SplitSure`;
  document.getElementById("group-name").textContent = group.name;

  const avatars = document.getElementById("group-avatars");
  avatars.replaceChildren(...group.group_members.slice(0, 5).map((m, i) =>
    el("span", `w-8 h-8 rounded-full ${AVATAR_STYLES[i % 4]} ring-2 ring-canvas inline-flex items-center justify-center font-fine text-fine-print`, initial(m.profiles))
  ));

  const month = new Date(group.created_at).toLocaleDateString("en-IN", { month: "short", year: "numeric" });
  const n = group.group_members.length;
  document.getElementById("group-meta").textContent = `${month} · ${n} ${n === 1 ? "member" : "members"} · invite code ${group.invite_code}`;

  const total = group.expenses.reduce((sum, e) => sum + Number(e.amount), 0);
  const mine = stats[me.id];
  document.getElementById("stat-total").textContent = money(total);
  document.getElementById("stat-paid").textContent = money(mine.paid);
  document.getElementById("stat-share").textContent = money(mine.share);

  const pill = document.getElementById("net-pill");
  const amount = document.getElementById("net-amount");
  amount.textContent = signed(mine.net);
  if (mine.net > 0) {
    pill.textContent = "Owed to you";
    pill.className = "font-fine text-fine-print text-success bg-success-bg rounded-pill px-sm py-xxs";
    amount.className = "font-display text-display-lg text-success tabular-nums";
  } else if (mine.net < 0) {
    pill.textContent = "You owe";
    pill.className = "font-fine text-fine-print text-error bg-error-bg rounded-pill px-sm py-xxs";
    amount.className = "font-display text-display-lg text-error tabular-nums";
  } else {
    pill.textContent = "Settled";
    pill.className = "font-fine text-fine-print text-ink-muted-80 bg-canvas border border-hairline rounded-pill px-sm py-xxs";
    amount.className = "font-display text-display-lg text-ink tabular-nums";
  }
}

function expenseRow(e) {
  const myPart = e.expense_splits.find((s) => s.user_id === me.id);
  const iPaid = e.paid_by === me.id;
  const category = iPaid ? "paid" : myPart ? "owe" : "other";

  const row = el("article", "p-lg flex flex-col sm:flex-row sm:items-center justify-between gap-md hover:bg-surface-pearl transition-colors duration-state-change");

  const left = el("div", "flex items-start gap-md");
  const iconWrap = el(e.receipt_url ? "button" : "span", "w-11 h-11 rounded-full bg-canvas-parchment border border-hairline text-primary inline-flex items-center justify-center shrink-0");
  iconWrap.append(icon(e.receipt_url ? "receipt_long" : "payments"));
  if (e.receipt_url) {
    iconWrap.type = "button";
    iconWrap.title = "View receipt photo";
    iconWrap.classList.add("hover:border-primary");
    iconWrap.addEventListener("click", () => openReceipt(e.receipt_url));
  }
  const text = el("div", "flex flex-col gap-xxs");
  const titleRow = el("div", "flex flex-wrap items-center gap-xs");
  titleRow.append(el("span", "font-body text-body-strong text-ink", e.description));
  if (e.created_by === me.id) {
    const del = el("button", "text-ink-muted-48 hover:text-error inline-flex items-center", "");
    del.type = "button";
    del.title = "Delete this expense";
    del.setAttribute("aria-label", "Delete " + e.description);
    del.append(icon("delete", "material-symbols-outlined text-caption"));
    del.addEventListener("click", () => deleteExpense(e));
    titleRow.append(del);
  }

  const n = e.expense_splits.length;
  const amounts = [...new Set(e.expense_splits.map((s) => Number(s.amount).toFixed(2)))];
  const splitText = n === group.group_members.length
    ? `Split equally (${n})`
    : e.expense_splits.map((s) => displayName(s.user_id)).join(", ");
  const eachText = amounts.length === 1 ? ` · ${money(Number(amounts[0]))} each` : "";
  const date = new Date(e.spent_on + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  text.append(titleRow, el("p", "font-caption text-caption text-ink-muted-80", `${date} · Paid by ${displayName(e.paid_by)} · ${splitText}${eachText}`));
  left.append(iconWrap, text);

  const right = el("div", "flex sm:flex-col items-center sm:items-end justify-between gap-xxs pl-[60px] sm:pl-0 shrink-0");
  right.append(el("span", "font-body text-body-strong text-ink tabular-nums", money(Number(e.amount))));
  if (iPaid) {
    const lent = Number(e.amount) - Number(myPart?.amount || 0);
    right.append(el("span", "font-caption text-caption-strong text-success tabular-nums", lent > 0 ? `You lent ${money(lent)}` : "Only you"));
  } else if (myPart) {
    right.append(el("span", "font-caption text-caption-strong text-error tabular-nums", `You borrowed ${money(Number(myPart.amount))}`));
  } else {
    right.append(el("span", "font-caption text-caption text-ink-muted-80", "Not involved"));
  }

  row.append(left, right);
  row.dataset.category = category;
  return row;
}

// A paid settle-up shown in the feed, e.g. "You paid SIDDHU · ₹500"
function settlementRow(s) {
  const row = el("article", "p-lg flex flex-col sm:flex-row sm:items-center justify-between gap-md bg-success-bg/40 hover:bg-surface-pearl transition-colors duration-state-change");
  const left = el("div", "flex items-start gap-md");
  const iconWrap = el("span", "w-11 h-11 rounded-full bg-success-bg border border-hairline text-success inline-flex items-center justify-center shrink-0");
  iconWrap.append(icon("check_circle"));
  const text = el("div", "flex flex-col gap-xxs");
  const to = s.to_user === me.id ? "you" : displayName(s.to_user);
  text.append(
    el("span", "font-body text-body-strong text-ink", `${displayName(s.from_user)} paid ${to}`),
    el("p", "font-caption text-caption text-ink-muted-80",
      `${new Date(s.paid_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })} · Settled via Razorpay`),
  );
  left.append(iconWrap, text);
  const right = el("div", "flex sm:flex-col items-center sm:items-end justify-between gap-xxs pl-[60px] sm:pl-0 shrink-0");
  right.append(
    el("span", "font-body text-body-strong text-ink tabular-nums", money(Number(s.amount))),
    el("span", "font-caption text-caption-strong text-success", "Settlement"),
  );
  row.append(left, right);
  return row;
}

// When something happened, for sorting the feed newest first
function expenseTime(e) {
  const created = new Date(e.created_at);
  return created.toLocaleDateString("en-CA") === e.spent_on ? created : new Date(e.spent_on + "T12:00:00");
}

function renderFeed() {
  const feed = document.getElementById("expense-feed");
  const items = group.expenses
    .filter((e) => {
      if (activeFilter === "all") return true;
      if (activeFilter === "paid") return e.paid_by === me.id;
      return e.paid_by !== me.id && e.expense_splits.some((s) => s.user_id === me.id);
    })
    .map((e) => ({ time: expenseTime(e), node: () => expenseRow(e) }));
  if (activeFilter === "all") {
    for (const s of group.settlements) {
      if (s.status === "paid") items.push({ time: new Date(s.paid_at), node: () => settlementRow(s) });
    }
  }
  const rows = items.sort((a, b) => b.time - a.time).map((i) => i.node());

  if (rows.length === 0) {
    const msg = group.expenses.length === 0 ? "No expenses yet. Click “Add Expense” to add the first one." : "Nothing here.";
    feed.replaceChildren(el("p", "p-lg font-caption text-caption text-ink-muted-80", msg));
  } else {
    feed.replaceChildren(...rows);
  }
  document.getElementById("expense-count-pill").textContent = String(rows.length);

  document.querySelectorAll(".filter-pill").forEach((p) => {
    const on = p.dataset.filter === activeFilter;
    p.setAttribute("aria-selected", on ? "true" : "false");
    p.className = on
      ? "filter-pill h-8 px-md rounded-pill bg-primary text-on-primary font-caption text-caption-strong transition-colors duration-state-change"
      : "filter-pill h-8 px-md rounded-pill text-ink-muted-80 hover:text-ink font-caption text-caption transition-colors duration-state-change";
  });
}

function renderMemberBars() {
  const box = document.getElementById("member-bars");
  const members = group.group_members;
  const maxPaid = Math.max(1, ...members.map((m) => stats[m.user_id].paid));
  box.style.gridTemplateColumns = `repeat(${Math.min(members.length, 6)}, minmax(0, 1fr))`;
  if (!selectedMember) selectedMember = me.id;

  box.replaceChildren(...members.map((m) => {
    const s = stats[m.user_id];
    const active = m.user_id === selectedMember;
    const btn = el("button", "group flex flex-col items-center gap-xs rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-primary");
    btn.type = "button";
    btn.setAttribute("role", "option");
    btn.setAttribute("aria-selected", active ? "true" : "false");
    const track = el("div", "w-full h-[144px] flex items-end");
    const fill = el("div", "w-full rounded-md transition-all duration-state-change ease-state-change " +
      (active ? "bg-primary" : s.paid === 0 ? "bg-canvas-parchment border border-hairline" : "bg-surface-chip-translucent group-hover:bg-hairline"));
    fill.style.height = Math.max(6, Math.round((s.paid / maxPaid) * 100)) + "%";
    track.append(fill);
    btn.append(track, el("span", "font-caption " + (active ? "text-caption-strong text-primary" : "text-caption text-ink-muted-80"), displayName(m.user_id)));
    btn.addEventListener("click", () => { selectedMember = m.user_id; renderMemberBars(); });
    return btn;
  }));

  const s = stats[selectedMember];
  document.getElementById("member-stat-paid").textContent = money(s.paid);
  document.getElementById("member-stat-name").textContent = selectedMember === me.id ? "You" : nameOf(memberProfile(selectedMember));
  document.getElementById("member-stat-share").textContent = "Share " + money(s.share);
  const net = document.getElementById("member-stat-net");
  net.textContent = signed(s.net);
  net.className = "font-body text-body-strong tabular-nums " + (s.net > 0 ? "text-success" : s.net < 0 ? "text-error" : "text-ink-muted-80");
}

function renderAll() {
  renderHero();
  renderFeed();
  renderMemberBars();
}

// --------------------------------------------------------------------------
// Add / delete expense
// --------------------------------------------------------------------------

function buildExpenseModal() {
  const modal = el("div", "hidden fixed inset-0 z-50 bg-ink/40 flex items-center justify-center p-lg");
  modal.id = "expense-modal";
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  modal.innerHTML = `
    <div class="w-full max-w-md bg-canvas border border-hairline rounded-lg p-xl flex flex-col gap-lg max-h-[90vh] overflow-y-auto">
      <div class="flex items-center justify-between gap-md">
        <h2 class="font-tagline text-tagline text-ink">Add expense</h2>
        <button type="button" data-close aria-label="Close" class="w-9 h-9 rounded-full bg-canvas-parchment border border-hairline inline-flex items-center justify-center text-ink hover:border-primary">
          <span class="material-symbols-outlined text-caption" aria-hidden="true">close</span>
        </button>
      </div>
      <form class="flex flex-col gap-md">
        <label class="flex flex-col gap-xs">
          <span class="font-caption text-caption-strong text-ink">What was it for?</span>
          <input name="description" type="text" required maxlength="200" placeholder="e.g. Dinner at Thalassa" class="w-full h-11 bg-canvas text-ink font-caption text-caption border border-hairline rounded-pill px-lg placeholder:text-ink-muted-48 focus:border-primary-focus focus:ring-1 focus:ring-primary-focus">
        </label>
        <div class="grid grid-cols-2 gap-sm">
          <label class="flex flex-col gap-xs">
            <span class="font-caption text-caption-strong text-ink">Amount (₹)</span>
            <input name="amount" type="number" required min="0.01" step="0.01" inputmode="decimal" placeholder="0.00" class="w-full h-11 bg-canvas text-ink font-caption text-caption border border-hairline rounded-pill px-lg tabular-nums focus:border-primary-focus focus:ring-1 focus:ring-primary-focus">
          </label>
          <label class="flex flex-col gap-xs">
            <span class="font-caption text-caption-strong text-ink">Date</span>
            <input name="spent_on" type="date" required class="w-full h-11 bg-canvas text-ink font-caption text-caption border border-hairline rounded-pill px-lg focus:border-primary-focus focus:ring-1 focus:ring-primary-focus">
          </label>
        </div>
        <label class="flex flex-col gap-xs">
          <span class="font-caption text-caption-strong text-ink">Paid by</span>
          <select name="paid_by" class="w-full h-11 bg-canvas text-ink font-caption text-caption border border-hairline rounded-pill px-lg focus:border-primary-focus focus:ring-1 focus:ring-primary-focus"></select>
        </label>
        <fieldset class="flex flex-col gap-xs">
          <legend class="font-caption text-caption-strong text-ink pb-xs">Split equally between</legend>
          <div data-split-list class="flex flex-col gap-xs"></div>
          <p data-split-preview class="font-fine text-fine-print text-ink-muted-80"></p>
        </fieldset>
        <div class="flex items-center justify-end gap-sm pt-xs">
          <button type="button" data-close class="h-10 px-lg rounded-pill bg-canvas-parchment text-ink border border-hairline font-caption text-caption-strong hover:border-primary">Cancel</button>
          <button type="submit" class="h-10 px-lg rounded-pill bg-primary text-on-primary font-caption text-caption-strong transition-transform duration-state-change ease-state-change active:scale-95">Add Expense</button>
        </div>
      </form>
    </div>`;
  document.body.append(modal);

  const form = modal.querySelector("form");
  const close = () => { modal.classList.add("hidden"); form.reset(); };
  modal.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", close));
  modal.addEventListener("click", (e) => { if (e.target === modal) close(); });

  const preview = () => {
    const amount = Number(form.amount.value) || 0;
    const n = form.querySelectorAll('input[name="split"]:checked').length;
    modal.querySelector("[data-split-preview]").textContent = n && amount ? `${money(amount / n)} each for ${n} ${n === 1 ? "person" : "people"}` : "";
  };
  form.addEventListener("input", preview);

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const split = [...form.querySelectorAll('input[name="split"]:checked')].map((c) => c.value);
    if (split.length === 0) { alert("Tick at least one person to split with."); return; }

    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = true;
    submit.textContent = "Saving...";

    const { error } = await sb.rpc("add_expense", {
      p_group_id: group.id,
      p_description: form.description.value.trim(),
      p_amount: Number(form.amount.value),
      p_paid_by: form.paid_by.value,
      p_split_with: split,
      p_spent_on: form.spent_on.value,
    });

    submit.disabled = false;
    submit.textContent = "Add Expense";
    if (error) { alert("Could not add expense: " + error.message); return; }
    close();
    await refresh();
  });

  return {
    open() {
      // Fill the people lists from the current members
      form.paid_by.replaceChildren(...group.group_members.map((m) => {
        const o = el("option", "", m.user_id === me.id ? "You" : nameOf(m.profiles));
        o.value = m.user_id;
        return o;
      }));
      form.paid_by.value = me.id;
      modal.querySelector("[data-split-list]").replaceChildren(...group.group_members.map((m) => {
        const label = el("label", "flex items-center gap-sm font-caption text-caption text-ink");
        const box = el("input", "rounded border-hairline text-primary focus:ring-primary-focus");
        box.type = "checkbox";
        box.name = "split";
        box.value = m.user_id;
        box.checked = true;
        label.append(box, document.createTextNode(m.user_id === me.id ? "You" : nameOf(m.profiles)));
        return label;
      }));
      form.spent_on.value = new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD, local date
      preview();
      modal.classList.remove("hidden");
      form.description.focus();
    },
  };
}

// Receipts are private: get a link that works for 60 seconds
async function openReceipt(path) {
  const tab = window.open("", "_blank"); // open now, so the popup blocker allows it
  const { data, error } = await sb.storage.from("receipts").createSignedUrl(path, 60);
  if (error) { tab?.close(); alert("Could not open receipt: " + error.message); return; }
  if (tab) tab.location.href = data.signedUrl;
  else window.location.href = data.signedUrl;
}

async function deleteExpense(e) {
  if (!confirm(`Delete “${e.description}” (${money(Number(e.amount))})? This cannot be undone.`)) return;
  const { error } = await sb.from("expenses").delete().eq("id", e.id);
  if (error) { alert("Could not delete: " + error.message); return; }
  await refresh();
}

// --------------------------------------------------------------------------
// Start
// --------------------------------------------------------------------------

async function refresh() {
  try {
    group = await loadGroup();
    stats = computeStats(group);
    renderAll();
  } catch (err) {
    console.error(err);
    document.getElementById("group-name").textContent = "Could not load group";
    document.getElementById("expense-feed").replaceChildren(el("p", "p-lg font-caption text-caption text-error", err.message));
  }
}

(async () => {
  if (!groupId) {
    window.location.replace("/2._groups_dashboard/code.html");
    return;
  }
  me = await window.sessionReady;

  // Pass the group on to the upload and settlements pages
  document.querySelectorAll("a[data-group-link]").forEach((a) => {
    const url = new URL(a.getAttribute("href"), window.location.origin);
    url.searchParams.set("group", groupId);
    a.href = url.pathname + url.search;
  });

  document.querySelectorAll(".filter-pill").forEach((p) => {
    p.addEventListener("click", () => { activeFilter = p.dataset.filter; renderFeed(); });
  });

  const expenseModal = buildExpenseModal();
  document.getElementById("add-expense-btn").addEventListener("click", () => { if (group) expenseModal.open(); });

  await refresh();
})();
