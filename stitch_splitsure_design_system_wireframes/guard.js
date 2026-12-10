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

// Any link to the login page counts as "Log out"
document.addEventListener("click", async (event) => {
  const link = event.target.closest('a[href^="/1._login"]');
  if (!link) return;
  event.preventDefault();
  await sb.auth.signOut();
  window.location.href = link.getAttribute("href");
});
