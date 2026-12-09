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

// 3. Sign-in form
const signinForm = document.getElementById("signin-form");

if (signinForm) {
  signinForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const email = document.getElementById("signin-email").value.trim();
    const password = document.getElementById("password-input").value;

    const button = signinForm.querySelector('button[type="submit"]');
    const originalText = button.textContent;
    button.disabled = true;
    button.textContent = "Signing in...";

    const { error } = await sb.auth.signInWithPassword({ email, password });

    button.disabled = false;
    button.textContent = originalText;

    if (error) {
      alert("Sign in failed: " + error.message);
      return;
    }

    window.location.href = "/2._groups_dashboard/code.html";
  });
}
