// Runs on every page except login: only logged-in users may see it.
const cfg = window.SPLITSURE_CONFIG;
const sb = supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_PUBLISHABLE_KEY);
window.sb = sb;

// Hide the page until we know who is looking at it
document.documentElement.style.visibility = "hidden";

sb.auth.getSession().then(({ data }) => {
  if (!data.session) {
    window.location.replace("/1._login/code.html"); // not logged in
  } else {
    window.currentUser = data.session.user;
    document.documentElement.style.visibility = ""; // show the page
  }
});

// Any link to the login page counts as "Log out"
document.addEventListener("click", async (event) => {
  const link = event.target.closest('a[href^="/1._login"]');
  if (!link) return;
  event.preventDefault();
  await sb.auth.signOut();
  window.location.href = link.getAttribute("href");
});
