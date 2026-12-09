// Picks the backend address based on which site this page is open on.
(function () {
  const host = window.location.hostname;

  let apiBase;
  if (host === "splitsure-umber.vercel.app") {
    apiBase = "https://YOUR-PROD-URL.onrender.com";   // production
  } else if (host === "localhost" || host === "127.0.0.1") {
    apiBase = "http://127.0.0.1:8000";                // your laptop
  } else {
    apiBase = "https://YOUR-DEV-URL.onrender.com";    // Vercel previews
  }

  window.SPLITSURE_CONFIG = { API_BASE: apiBase };
})();