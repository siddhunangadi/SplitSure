// Connects to Supabase and handles the sign-up form.

// 1. Create one Supabase connection, using the values from config.js
const cfg = window.SPLITSURE_CONFIG;
const sb = supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_PUBLISHABLE_KEY);
window.sb = sb; // so you can try it from the browser console

// 2. Sign-up form
const signupForm = document.getElementById("signup-form");

if (signupForm) {
  signupForm.addEventListener("submit", async (event) => {
    event.preventDefault(); // stop the old "just go to the dashboard" behaviour

    const fullName = document.getElementById("signup-name").value.trim();
    const email = document.getElementById("signup-email").value.trim();
    const password = document.getElementById("signup-password").value;

    const button = signupForm.querySelector('button[type="submit"]');
    button.disabled = true;
    button.textContent = "Creating account...";

    const { data, error } = await sb.auth.signUp({
      email,
      password,
      options: { data: { full_name: fullName } },
    });

    button.disabled = false;
    button.textContent = "Create Account";

    if (error) {
      alert("Sign up failed: " + error.message);
      return;
    }

    // Confirm email is off on dev, so Supabase logs the user in straight away
    if (data.session) {
      window.location.href = "/2._groups_dashboard/code.html";
    } else {
      alert("Check your email to confirm your account, then sign in.");
    }
  });
}
