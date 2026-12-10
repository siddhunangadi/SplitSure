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

// 4. "Forgot?" sends a reset link to the email typed in the sign-in form
document.getElementById("forgot-link")?.addEventListener("click", async (event) => {
  event.preventDefault();
  const typed = document.getElementById("signin-email").value.trim();
  const email = (prompt("Enter your account email to get a password reset link:", typed) || "").trim();
  if (!email) return;
  const { error } = await sb.auth.resetPasswordForEmail(email, {
    redirectTo: window.location.origin + "/1._login/code.html",
  });
  alert(error ? "Could not send reset email: " + error.message
              : "If that email has an account, a reset link is on its way. Open it on this device.");
});

// 5. Coming back from the reset email: ask for the new password
sb.auth.onAuthStateChange(async (event) => {
  if (event !== "PASSWORD_RECOVERY") return;
  const password = prompt("Choose a new password (at least 6 characters):");
  if (!password) return;
  const { error } = await sb.auth.updateUser({ password });
  if (error) { alert("Could not change password: " + error.message); return; }
  alert("Password changed. You're signed in.");
  window.location.href = "/2._groups_dashboard/code.html";
});
