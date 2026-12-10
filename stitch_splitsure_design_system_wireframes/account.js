// Account: your profile, where you stand in each group, and every payment
// you made or received. Needs config.js and guard.js (window.sb, window.sessionReady).

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2, minimumFractionDigits: 0 });
const money = (n) => inr.format(Math.round(n * 100) / 100);
const signed = (n) => (n > 0 ? "+" : n < 0 ? "−" : "") + money(Math.abs(n));
const nameOf = (p) => p?.full_name || p?.email || "Someone";
const initials = (name) => name.split(/[\s@]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "?";

let me = null;
let profile = null;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// My net balance in one group (+ = others owe me), same rule as the ledger
function myNet(g) {
  let net = 0;
  for (const e of g.expenses) {
    if (e.paid_by === me.id) net += Number(e.amount);
    for (const s of e.expense_splits) if (s.user_id === me.id) net -= Number(s.amount);
  }
  for (const s of g.settlements) {
    if (s.status !== "paid") continue;
    if (s.from_user === me.id) net += Number(s.amount);
    if (s.to_user === me.id) net -= Number(s.amount);
  }
  return Math.round(net * 100) / 100;
}

function renderProfile() {
  const name = profile?.full_name || me.user_metadata?.full_name || me.email;
  document.getElementById("hero-name").textContent = name;
  document.getElementById("hero-initials").textContent = initials(name);
  const since = new Date(profile?.created_at || me.created_at).toLocaleDateString("en-IN", { month: "short", year: "numeric" });
  document.getElementById("hero-meta").textContent = `${me.email} · Member since ${since}`;
  document.title = `${name} — Account — SplitSure`;
}

function renderGroups(groups) {
  const list = document.getElementById("group-list");
  document.getElementById("stat-groups").textContent = String(groups.length);

  const total = groups.reduce((sum, g) => sum + myNet(g), 0);
  const bal = document.getElementById("stat-balance");
  bal.textContent = signed(total);
  bal.className = "font-tagline text-tagline tabular-nums " + (total > 0 ? "text-success" : total < 0 ? "text-error" : "text-ink");

  if (groups.length === 0) {
    list.replaceChildren(el("p", "py-sm font-caption text-caption text-ink-muted-80", "You're not in any group yet."));
    return;
  }
  list.replaceChildren(...groups.map((g) => {
    const net = myNet(g);
    const a = el("a", "py-sm flex items-center justify-between gap-md hover:bg-surface-pearl rounded-md px-xs -mx-xs");
    a.href = "/3._group_ledger/code.html?group=" + encodeURIComponent(g.id);
    const left = el("div", "flex flex-col min-w-0");
    left.append(
      el("span", "font-body text-body-strong text-ink truncate", g.name),
      el("span", "font-fine text-fine-print text-ink-muted-80", `${g.group_members.length} ${g.group_members.length === 1 ? "member" : "members"}`),
    );
    const status = net > 0 ? ["text-success", `Owed ${money(net)}`]
      : net < 0 ? ["text-error", `You owe ${money(-net)}`]
      : ["text-ink-muted-80", "Settled"];
    a.append(left, el("span", "font-caption text-caption-strong tabular-nums shrink-0 " + status[0], status[1]));
    return a;
  }));
}

function renderPayments(groups) {
  const people = {};
  const groupName = {};
  for (const g of groups) {
    groupName[g.id] = g.name;
    for (const m of g.group_members) people[m.user_id] = m.profiles;
  }
  const who = (id) => (id === me.id ? "You" : nameOf(people[id]).split(/[\s@]/)[0]);

  const payments = groups
    .flatMap((g) => g.settlements.map((s) => ({ ...s, group_id: g.id })))
    .filter((s) => s.status === "paid" && (s.from_user === me.id || s.to_user === me.id))
    .sort((a, b) => new Date(b.paid_at) - new Date(a.paid_at));

  const sent = payments.filter((s) => s.from_user === me.id).reduce((t, s) => t + Number(s.amount), 0);
  const received = payments.filter((s) => s.to_user === me.id).reduce((t, s) => t + Number(s.amount), 0);
  document.getElementById("stat-sent").textContent = money(sent);
  document.getElementById("stat-received").textContent = money(received);
  document.getElementById("payment-count").textContent = String(payments.length);

  const list = document.getElementById("payment-list");
  if (payments.length === 0) {
    list.replaceChildren(el("p", "py-sm font-caption text-caption text-ink-muted-80", "No payments yet. Settle up from a group's Settlements page."));
    return;
  }
  list.replaceChildren(...payments.map((s) => {
    const out = s.from_user === me.id;
    const row = el("div", "py-sm flex items-center justify-between gap-md");
    const left = el("div", "flex items-center gap-md min-w-0");
    const iconWrap = el("span", "w-10 h-10 rounded-full inline-flex items-center justify-center shrink-0 border border-hairline " +
      (out ? "bg-canvas-parchment text-ink" : "bg-success-bg text-success"));
    const ic = el("span", "material-symbols-outlined text-body", out ? "north_east" : "south_west");
    ic.setAttribute("aria-hidden", "true");
    iconWrap.append(ic);
    const text = el("div", "flex flex-col min-w-0");
    const when = new Date(s.paid_at).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
    text.append(
      el("span", "font-body text-body-strong text-ink truncate", out ? `You paid ${who(s.to_user)}` : `${who(s.from_user)} paid you`),
      el("span", "font-fine text-fine-print text-ink-muted-80 truncate", `${groupName[s.group_id]} · ${when} · Razorpay`),
    );
    left.append(iconWrap, text);
    row.append(left, el("span", "font-body text-body-strong tabular-nums shrink-0 " + (out ? "text-ink" : "text-success"),
      (out ? "−" : "+") + money(Number(s.amount))));
    return row;
  }));
}

function setupEditName() {
  const modal = document.getElementById("edit-profile-modal");
  const form = document.getElementById("edit-profile-form");
  const nameInput = document.getElementById("input-name");
  const close = () => modal.classList.add("hidden");

  document.getElementById("open-edit-profile-btn").addEventListener("click", () => {
    nameInput.value = profile?.full_name || "";
    document.getElementById("input-email").value = me.email;
    modal.classList.remove("hidden");
    nameInput.focus();
  });
  modal.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", close));
  modal.addEventListener("click", (e) => { if (e.target === modal) close(); });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const full_name = nameInput.value.trim();
    if (!full_name) return;
    const { data, error } = await sb.from("profiles").update({ full_name }).eq("id", me.id).select().single();
    if (error) { alert("Could not save: " + error.message); return; }
    await sb.auth.updateUser({ data: { full_name } }); // keep the login record in step
    profile = data;
    renderProfile();
    close();
  });
}

(async () => {
  me = await window.sessionReady;
  setupEditName();

  const [{ data: prof }, { data: groups, error }] = await Promise.all([
    sb.from("profiles").select("full_name, email, created_at").eq("id", me.id).maybeSingle(),
    sb.from("groups").select(`
      id, name,
      group_members ( user_id, profiles ( full_name, email ) ),
      expenses ( amount, paid_by, expense_splits ( user_id, amount ) ),
      settlements ( from_user, to_user, amount, status, paid_at )
    `).order("created_at", { ascending: false }),
  ]);

  profile = prof;
  renderProfile();
  if (error) {
    document.getElementById("group-list").replaceChildren(el("p", "py-sm font-caption text-caption text-error", error.message));
    return;
  }
  renderGroups(groups);
  renderPayments(groups);
})();
