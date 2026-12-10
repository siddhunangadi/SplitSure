// Runs on every page except login: only logged-in users may see it.
const cfg = window.SPLITSURE_CONFIG;
const sb = supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_PUBLISHABLE_KEY);
window.sb = sb;

// Hide the page until we know who is looking at it
document.documentElement.style.visibility = "hidden";

// Page scripts wait for this: `const user = await window.sessionReady;`
window.sessionReady = sb.auth.getSession().then(({ data }) => {
  if (!data.session) {
    window.location.replace("/1._login/code.html"); // not logged in
    return new Promise(() => {}); // never resolves: page code must not run
  }
  window.currentUser = data.session.user;

  // Header avatar next to "Log out": show the user's first initial
  const user = data.session.user;
  const initial = ((user.user_metadata?.full_name || user.email || "?").trim()[0] || "?").toUpperCase();
  const setAvatar = () => document.querySelectorAll('a[href^="/1._login"] > span.rounded-full, a[href^="/6._account"] > span.rounded-full')
    .forEach((s) => { s.textContent = initial; });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", setAvatar);
  else setAvatar();

  document.documentElement.style.visibility = ""; // show the page
  return data.session.user;
});

// Pages that need a group (Settle, Add Receipt) call this when the URL has none.
// One group: open it straight away. Several: ask which. None: back to the dashboard.
window.chooseGroup = async (title) => {
  await window.sessionReady;
  const here = window.location.pathname;
  const dashboard = "/2._groups_dashboard/code.html";
  const { data: groups, error } = await sb.from("groups").select("id, name").order("created_at", { ascending: false });
  if (error || !groups) { window.location.replace(dashboard); return; }
  if (groups.length === 0) {
    alert("Create or join a group first.");
    window.location.replace(dashboard);
    return;
  }
  const go = (id) => window.location.replace(here + "?group=" + encodeURIComponent(id));
  if (groups.length === 1) { go(groups[0].id); return; }

  const modal = document.createElement("div");
  modal.className = "fixed inset-0 z-50 bg-ink/40 flex items-center justify-center p-lg";
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  const box = document.createElement("div");
  box.className = "w-full max-w-sm bg-canvas border border-hairline rounded-lg p-lg flex flex-col gap-md";
  const h = document.createElement("h2");
  h.className = "font-tagline text-tagline text-ink";
  h.textContent = title;
  const list = document.createElement("div");
  list.className = "flex flex-col gap-xs max-h-[60vh] overflow-y-auto";
  for (const g of groups) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "h-11 px-lg rounded-pill bg-canvas-parchment border border-hairline text-left font-caption text-caption-strong text-ink hover:border-primary truncate";
    b.textContent = g.name;
    b.addEventListener("click", () => go(g.id));
    list.append(b);
  }
  const cancel = document.createElement("a");
  cancel.href = dashboard;
  cancel.className = "self-end font-caption text-caption-strong text-primary hover:underline";
  cancel.textContent = "Cancel";
  box.append(h, list, cancel);
  modal.append(box);
  document.body.append(modal);
};

// Phones: the top menu is hidden below 768 px, so add a bottom tab bar
function addBottomNav() {
  const tabs = [
    ["/2._groups_dashboard/", "group", "Groups"],
    ["/5._settlements_razorpay/", "payments", "Settle"],
    ["/6._account_logout/", "person", "Account"],
  ];
  // Ledger and upload pages belong to "Groups"
  const path = window.location.pathname;
  const current = path.startsWith("/5.") ? 1 : path.startsWith("/6.") ? 2 : 0;

  const nav = document.createElement("nav");
  nav.setAttribute("aria-label", "Bottom navigation");
  nav.className = "md:hidden fixed bottom-0 inset-x-0 z-40 bg-canvas border-t border-hairline grid grid-cols-3";
  nav.style.paddingBottom = "env(safe-area-inset-bottom)";
  tabs.forEach(([href, iconName, label], i) => {
    const a = document.createElement("a");
    a.href = href + "code.html";
    a.className = "h-16 flex flex-col items-center justify-center gap-xxs font-fine text-fine-print " +
      (i === current ? "text-primary" : "text-ink-muted-80");
    if (i === current) a.setAttribute("aria-current", "page");
    const icon = document.createElement("span");
    icon.className = "material-symbols-outlined";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = iconName;
    const text = document.createElement("span");
    text.textContent = label;
    a.append(icon, text);
    nav.append(a);
  });
  document.body.append(nav);
  document.body.classList.add("pb-20", "md:pb-0"); // keep content clear of the bar
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", addBottomNav);
else addBottomNav();

// Any link to the login page counts as "Log out"
document.addEventListener("click", async (event) => {
  const link = event.target.closest('a[href^="/1._login"]');
  if (!link) return;
  event.preventDefault();
  // On phones the header button shows only your initial (the "Log out" word is
  // hidden), so it looks like a profile button: open Account instead of logging out.
  const label = [...link.querySelectorAll("span")].find((s) => s.textContent.trim() === "Log out");
  if (label && label.offsetParent === null) {
    window.location.href = "/6._account_logout/code.html";
    return;
  }
  await sb.auth.signOut();
  window.location.href = link.getAttribute("href");
});
