// Picks the backend and Supabase project based on which site this page is open on.
(function () {
  const host = window.location.hostname;

  const PROD = {
    API_BASE: "https://splitsure-production.onrender.com",
    SUPABASE_URL: "TODO_PROD_SUPABASE_URL",
    SUPABASE_PUBLISHABLE_KEY: "TODO_PROD_PUBLISHABLE_KEY",
  };

  const DEV = {
    API_BASE: "https://splitsure-development.onrender.com",
    SUPABASE_URL: "https://mrnjhposcweymrqelsix.supabase.co",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_IKoVmjQEpPL7I7ukC9JgwA_DSJCkdAu",
  };

  let config;
  if (host === "splitsure-umber.vercel.app") {
    config = PROD;
  } else if (host === "localhost" || host === "127.0.0.1") {
    config = { ...DEV, API_BASE: "http://127.0.0.1:8000" };
  } else {
    config = DEV;
  }

  window.SPLITSURE_CONFIG = config;
})();