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
  await sb.auth.signOut();
  window.location.href = link.getAttribute("href");
});
