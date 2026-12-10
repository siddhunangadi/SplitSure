// Groups dashboard: loads the user's groups from Supabase, shows balances,
// creates groups and joins groups by invite code.
// Needs guard.js (window.sb, window.sessionReady) loaded first.

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const money = (n) => inr.format(Math.round(n));
const signed = (n) => (n > 0 ? "+" : n < 0 ? "−" : "") + money(Math.abs(n));
const initial = (p) => ((p?.full_name || p?.email || "?").trim()[0] || "?").toUpperCase();
const firstName = (p) => (p?.full_name || p?.email || "Someone").split(/[\s@]/)[0];

const AVATAR_STYLES = [
  "bg-primary text-on-primary",
  "bg-success-bg text-success",
  "bg-canvas-parchment text-ink",
  "bg-surface-pearl text-ink-muted-80",
];

let groups = []; // [{ id, name, ..., balance, totalSpend, status }]
let activeFilter = "all";

// --------------------------------------------------------------------------
// Data
// --------------------------------------------------------------------------

// My balance in one group: what I paid + what I sent in settlements
// − my share of every bill − what others sent me.
function myBalance(group, userId) {
  let net = 0;
  for (const e of group.expenses) {
    if (e.paid_by === userId) net += Number(e.amount);
    for (const s of e.expense_splits) if (s.user_id === userId) net -= Number(s.amount);
  }
  for (const st of group.settlements) {
    if (st.status !== "paid") continue;
    if (st.from_user === userId) net += Number(st.amount);
    if (st.to_user === userId) net -= Number(st.amount);
  }
  return Math.round(net * 100) / 100;
}

async function loadGroups(user) {
  const { data, error } = await sb
    .from("groups")
    .select(`
      id, name, invite_code, created_at,
      group_members ( user_id, profiles ( full_name, email ) ),
      expenses ( id, description, amount, paid_by, spent_on, created_at, expense_splits ( user_id, amount ) ),
      settlements ( from_user, to_user, amount, status, paid_at )
    `)
    .order("created_at", { ascending: false });

  if (error) throw error;

  return data.map((g) => {
    const balance = myBalance(g, user.id);
    const totalSpend = g.expenses.reduce((sum, e) => sum + Number(e.amount), 0);
    const status = g.expenses.length === 0 ? "new" : balance === 0 ? "settled" : balance > 0 ? "owed" : "owe";
    return { ...g, balance, totalSpend, status };
  });
}

// --------------------------------------------------------------------------
// Rendering
// --------------------------------------------------------------------------

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function statusPill(group) {
  const pill = el("span", "inline-flex items-center gap-xs bg-canvas-parchment border border-hairline rounded-pill px-sm py-xxs shrink-0");
  const labels = { new: "New", settled: "Settled", owed: "You're owed", owe: "You owe" };
  if (group.status === "settled" || group.status === "new") {
    pill.classList.add("text-success");
    const icon = el("span", "material-symbols-outlined text-[12px]", "check_circle");
    icon.setAttribute("aria-hidden", "true");
    pill.append(icon);
  } else {
    pill.classList.add("text-ink");
    const dot = el("span", "w-2 h-2 rounded-full " + (group.status === "owed" ? "bg-primary" : "bg-error"));
    dot.setAttribute("aria-hidden", "true");
    pill.append(dot);
  }
  pill.append(el("span", "font-fine text-fine-print", labels[group.status]));
  return pill;
}

function groupCard(group) {
  const card = el("a", "h-full bg-canvas border border-hairline rounded-lg p-lg flex flex-col justify-between gap-lg hover:border-primary transition-colors duration-state-change");
  card.href = "/3._group_ledger/code.html?group=" + encodeURIComponent(group.id);

  // Top: name, subtitle, status
  const top = el("div", "flex flex-col gap-md");
  const header = el("div", "flex items-start justify-between gap-sm");
  const titles = el("div", "flex flex-col gap-xxs");
  titles.append(el("h2", "font-tagline text-tagline text-ink", group.name));
  const month = new Date(group.created_at).toLocaleDateString("en-IN", { month: "short", year: "numeric" });
  const n = group.expenses.length;
  titles.append(el("span", "font-fine text-fine-print text-ink-muted-80", `${month} · ${n} ${n === 1 ? "expense" : "expenses"}`));
  header.append(titles, statusPill(group));

  // Members: up to 4 initials, then "+N"
  const membersRow = el("div", "flex items-center justify-between");
  const avatars = el("div", "flex -space-x-2");
  const members = group.group_members;
  members.slice(0, members.length > 4 ? 3 : 4).forEach((m, i) => {
    avatars.append(el("span", `w-7 h-7 rounded-full ${AVATAR_STYLES[i % 4]} border-2 border-canvas inline-flex items-center justify-center font-fine text-fine-print`, initial(m.profiles)));
  });
  if (members.length > 4) {
    avatars.append(el("span", `w-7 h-7 rounded-full ${AVATAR_STYLES[3]} border-2 border-canvas inline-flex items-center justify-center font-fine text-fine-print`, "+" + (members.length - 3)));
  }
  const memberLabel = `${members.length} ${members.length === 1 ? "member" : "members"} · code ${group.invite_code}`;
  membersRow.append(avatars, el("span", "font-fine text-fine-print text-ink-muted-80", memberLabel));
  top.append(header, membersRow);

  // Bottom: total spend and my balance
  const bottom = el("div", "pt-md border-t border-divider-soft flex items-center justify-between");
  const left = el("div");
  left.append(el("p", "font-fine text-fine-print text-ink-muted-80", "Total spend"));
  left.append(el("p", "font-body text-body-strong text-ink tabular-nums", money(group.totalSpend)));
  const right = el("div", "text-right");
  right.append(el("p", "font-fine text-fine-print text-ink-muted-80", group.balance < 0 ? "You owe" : "Your balance"));
  const colour = group.balance > 0 ? "text-primary" : group.balance < 0 ? "text-error" : "text-ink";
  right.append(el("p", `font-body text-body-strong ${colour} tabular-nums`, signed(group.balance)));
  bottom.append(left, right);

  card.append(top, bottom);
  return card;
}

function renderGroups() {
  const grid = document.getElementById("groups-grid");
  const search = document.getElementById("group-search").value.trim().toLowerCase();

  const visible = groups.filter((g) => {
    if (activeFilter === "owed" && g.status !== "owed") return false;
    if (activeFilter === "settled" && g.status !== "settled") return false;
    return !search || g.name.toLowerCase().includes(search);
  });

  grid.replaceChildren(...visible.map(groupCard));
  if (visible.length === 0) {
    const msg = groups.length === 0
      ? "No groups yet. Click “New Group” to create one, or join one with an invite code."
      : "No groups match.";
    grid.append(el("p", "md:col-span-3 font-caption text-caption text-ink-muted-80", msg));
  }

  // Filter buttons: counts and which one is selected
  const counts = {
    all: groups.length,
    owed: groups.filter((g) => g.status === "owed").length,
    settled: groups.filter((g) => g.status === "settled").length,
  };
  const names = { all: "All", owed: "Owed to you", settled: "Settled" };
  document.querySelectorAll("[data-filter]").forEach((btn) => {
    const key = btn.dataset.filter;
    btn.textContent = `${names[key]} (${counts[key]})`;
    const on = key === activeFilter;
    btn.className = on
      ? "h-9 px-md rounded-pill bg-primary text-on-primary font-caption text-caption-strong"
      : "h-9 px-md rounded-pill bg-canvas text-ink-muted-80 border border-hairline font-caption text-caption hover:text-ink";
  });
}

function renderSummary() {
  const total = groups.reduce((sum, g) => sum + g.balance, 0);
  const nonZero = groups.filter((g) => g.balance !== 0).length;
  document.getElementById("balance-label").textContent = total < 0 ? "Total you owe" : "Total owed to you";
  document.getElementById("balance-total").textContent = signed(total);
  document.getElementById("balance-groups").textContent = nonZero === 0 ? "All settled up" : `Across ${nonZero} ${nonZero === 1 ? "group" : "groups"}`;
}

function renderActivity() {
  const box = document.getElementById("recent-activity");
  const items = groups
    .flatMap((g) => g.expenses.map((e) => ({ ...e, group: g })))
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
    .slice(0, 5);

  if (items.length === 0) {
    box.replaceChildren(el("p", "py-sm font-caption text-caption text-ink-muted-80", "No expenses yet."));
    return;
  }

  box.replaceChildren(...items.map((e) => {
    const row = el("div", "py-sm flex items-center justify-between gap-md");
    const left = el("div", "flex items-center gap-sm");
    const iconWrap = el("span", "w-9 h-9 rounded-full bg-canvas-parchment border border-hairline inline-flex items-center justify-center text-ink");
    const icon = el("span", "material-symbols-outlined text-caption", "receipt_long");
    icon.setAttribute("aria-hidden", "true");
    iconWrap.append(icon);
    const payer = e.group.group_members.find((m) => m.user_id === e.paid_by);
    const text = el("div");
    text.append(el("p", "font-caption text-caption-strong text-ink", e.description));
    text.append(el("p", "font-fine text-fine-print text-ink-muted-80", `${e.group.name} · paid by ${firstName(payer?.profiles)}`));
    left.append(iconWrap, text);
    row.append(left, el("span", "font-caption text-caption-strong text-ink tabular-nums", money(Number(e.amount))));
    return row;
  }));
}

function renderAll() {
  renderSummary();
  renderGroups();
  renderActivity();
}

// --------------------------------------------------------------------------
// New group / join group modal
// --------------------------------------------------------------------------

function setupModal(user) {
  const modal = document.getElementById("new-group-modal");
  const form = document.getElementById("new-group-form");
  const nameInput = document.getElementById("new-group-name");
  const codeInput = document.getElementById("new-group-code");
  const submitBtn = form.querySelector('button[type="submit"]');

  const open = () => { modal.classList.remove("hidden"); nameInput.focus(); };
  const close = () => { modal.classList.add("hidden"); form.reset(); submitBtn.textContent = "Create Group"; };

  document.getElementById("open-new-group-btn").addEventListener("click", open);
  document.getElementById("close-new-group-btn").addEventListener("click", close);
  document.getElementById("cancel-new-group-btn").addEventListener("click", close);
  modal.addEventListener("click", (e) => { if (e.target === modal) close(); });

  // The button says "Join Group" when a code is typed
  codeInput.addEventListener("input", () => {
    submitBtn.textContent = codeInput.value.trim() ? "Join Group" : "Create Group";
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = nameInput.value.trim();
    const code = codeInput.value.trim();
    if (!name && !code) {
      alert("Type a group name, or an invite code to join a group.");
      return;
    }

    const label = submitBtn.textContent;
    submitBtn.disabled = true;
    submitBtn.textContent = code ? "Joining..." : "Creating...";

    const { error } = code
      ? await sb.rpc("join_group", { code })
      : await sb.from("groups").insert({ name, created_by: user.id });

    submitBtn.disabled = false;
    submitBtn.textContent = label;

    if (error) {
      alert((code ? "Could not join: " : "Could not create group: ") + error.message);
      return;
    }

    close();
    await refresh(user);
  });
}

// --------------------------------------------------------------------------
// Start
// --------------------------------------------------------------------------

async function refresh(user) {
  try {
    groups = await loadGroups(user);
    renderAll();
  } catch (err) {
    console.error(err);
    document.getElementById("groups-grid").replaceChildren(
      el("p", "md:col-span-3 font-caption text-caption text-error", "Could not load your groups: " + err.message)
    );
  }
}

(async () => {
  const user = await window.sessionReady;

  document.querySelectorAll("[data-filter]").forEach((btn) => {
    btn.addEventListener("click", () => { activeFilter = btn.dataset.filter; renderGroups(); });
  });
  document.getElementById("group-search").addEventListener("input", renderGroups);

  setupModal(user);
  await refresh(user);
})();
