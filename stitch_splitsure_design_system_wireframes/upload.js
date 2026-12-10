// Add Receipt: pick a bill photo, Gemini reads it (via our backend),
// the user checks the details, and we save the expense with the photo attached.
// Opened as /4._upload_ai_verify/code.html?group=<group id>
// Needs config.js and guard.js (window.sb, window.sessionReady) loaded first.

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2, minimumFractionDigits: 0 });
const money = (n) => inr.format(Math.round(n * 100) / 100);
const nameOf = (p) => p?.full_name || p?.email || "Someone";

const groupId = new URLSearchParams(window.location.search).get("group");
let me = null;
let group = null;
let photo = null; // { blob, base64, type } after shrinking

const form = document.getElementById("receipt-form");
const fileInput = document.getElementById("receipt-file-input");

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function setStatus(text, tone) {
  const s = document.getElementById("scan-status");
  const tones = {
    busy: "bg-canvas-parchment text-primary border border-hairline",
    ok: "bg-success-bg text-success",
    warn: "bg-warning-bg text-warning",
    error: "bg-error-bg text-error",
  };
  s.className = "inline-flex items-center gap-xs rounded-pill px-md py-xxs font-caption text-caption-strong " + tones[tone];
  s.textContent = text;
}

// --------------------------------------------------------------------------
// Photo: shrink to max 1600 px JPEG (fast upload, fits Gemini and storage)
// --------------------------------------------------------------------------

async function shrinkImage(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  const base64 = await new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.readAsDataURL(blob);
  });
  return { blob, base64, type: "image/jpeg" };
}

async function handleFile(file) {
  if (!file || !file.type.startsWith("image/")) {
    alert("Please choose a photo (JPG, PNG or WebP).");
    return;
  }
  document.getElementById("receipt-file-meta").textContent = file.name;
  document.getElementById("file-button-label").textContent = "Replace Photo";
  setStatus("Reading photo…", "busy");

  try {
    photo = await shrinkImage(file);
  } catch {
    setStatus("Could not open this image", "error");
    return;
  }
  const img = document.getElementById("receipt-img");
  img.src = URL.createObjectURL(photo.blob);
  img.classList.remove("hidden");
  document.getElementById("drop-zone").classList.add("hidden");

  await scanWithAI();
}

// --------------------------------------------------------------------------
// AI scan
// --------------------------------------------------------------------------

async function scanWithAI() {
  setStatus("AI is reading the bill…", "busy"); // the backend may take ~30 s to wake up
  try {
    const { data } = await sb.auth.getSession();
    const res = await fetch(SPLITSURE_CONFIG.API_BASE + "/receipts/scan", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + data.session.access_token },
      body: JSON.stringify({ image_base64: photo.base64, mime_type: photo.type }),
    });
    const result = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(result.detail || `Server error ${res.status}`);
    showResult(result);
  } catch (err) {
    setStatus("AI couldn't read it, fill in by hand", "error");
    showAiCard(null, err.message);
  }
}

function showResult(r) {
  if (r.merchant && !form.description.value) form.description.value = r.merchant;
  if (r.total != null) form.amount.value = r.total.toFixed(2);
  if (r.date && /^\d{4}-\d{2}-\d{2}$/.test(r.date)) form.spent_on.value = r.date;
  updatePreview();

  if (r.check === "match") setStatus("Bill verified", "ok");
  else setStatus("Check the amount", "warn");
  showAiCard(r);
}

function showAiCard(r, errorText) {
  document.getElementById("ai-card").classList.remove("hidden");
  const check = document.getElementById("ai-check");
  const items = document.getElementById("ai-items");
  const notes = document.getElementById("ai-notes");
  items.replaceChildren();

  if (!r) {
    check.className = "rounded-md p-md font-caption text-caption bg-error-bg text-error";
    check.textContent = errorText;
    notes.textContent = "";
    return;
  }

  const messages = {
    match: ["bg-success-bg text-success", `Items add up to the total (${money(r.items_sum)}).`],
    mismatch: ["bg-warning-bg text-warning", `Items add up to ${money(r.items_sum)}, but the total says ${money(r.total ?? 0)}. Please check the amount.`],
    no_total: ["bg-warning-bg text-warning", "Couldn't find a total on the bill. Please type the amount."],
    no_items: ["bg-warning-bg text-warning", "Found a total but no item lines. Please double-check it."],
  };
  const [cls, text] = messages[r.check];
  check.className = "rounded-md p-md font-caption text-caption " + cls;
  check.textContent = text;
  if (r.currency && r.currency !== "INR") check.textContent += ` Note: the bill is in ${r.currency}, saved as ₹.`;

  items.replaceChildren(...r.items.map((i) => {
    const li = el("li", "flex items-center justify-between gap-md py-xs font-caption text-caption");
    li.append(el("span", "text-ink truncate", i.name), el("span", "text-ink-muted-80 tabular-nums shrink-0", money(i.amount)));
    return li;
  }));
  if (r.total != null) {
    const li = el("li", "flex items-center justify-between gap-md py-xs font-caption text-caption-strong");
    li.append(el("span", "text-ink", "Total"), el("span", "text-ink tabular-nums", money(r.total)));
    items.append(li);
  }
  notes.textContent = r.notes;
}

// --------------------------------------------------------------------------
// Form
// --------------------------------------------------------------------------

function fillPeople() {
  const label = (m) => (m.user_id === me.id ? "You" : nameOf(m.profiles));
  form.paid_by.replaceChildren(...group.group_members.map((m) => {
    const o = el("option", "", label(m));
    o.value = m.user_id;
    return o;
  }));
  form.paid_by.value = me.id;
  document.getElementById("split-list").replaceChildren(...group.group_members.map((m) => {
    const row = el("label", "flex items-center gap-sm font-caption text-caption text-ink");
    const box = el("input", "rounded border-hairline text-primary focus:ring-primary-focus");
    box.type = "checkbox";
    box.name = "split";
    box.value = m.user_id;
    box.checked = true;
    row.append(box, document.createTextNode(label(m)));
    return row;
  }));
}

function updatePreview() {
  const amount = Number(form.amount.value) || 0;
  const n = form.querySelectorAll('input[name="split"]:checked').length;
  document.getElementById("split-preview").textContent =
    n && amount ? `${money(amount / n)} each for ${n} ${n === 1 ? "person" : "people"}` : "";
}

async function save(e) {
  e.preventDefault();
  const split = [...form.querySelectorAll('input[name="split"]:checked')].map((c) => c.value);
  if (split.length === 0) { alert("Tick at least one person to split with."); return; }

  const button = document.getElementById("save-btn");
  button.disabled = true;
  button.textContent = "Saving…";

  try {
    // 1. Upload the photo (if any) to the group's private folder
    let receiptPath = null;
    if (photo) {
      receiptPath = `${group.id}/${crypto.randomUUID()}.jpg`;
      const { error } = await sb.storage.from("receipts").upload(receiptPath, photo.blob, { contentType: photo.type });
      if (error) throw new Error("Photo upload failed: " + error.message);
    }

    // 2. Save the expense and its split
    const { error } = await sb.rpc("add_expense", {
      p_group_id: group.id,
      p_description: form.description.value.trim(),
      p_amount: Number(form.amount.value),
      p_paid_by: form.paid_by.value,
      p_split_with: split,
      p_spent_on: form.spent_on.value,
      p_receipt_url: receiptPath,
    });
    if (error) throw new Error(error.message);

    window.location.href = "/3._group_ledger/code.html?group=" + encodeURIComponent(group.id);
  } catch (err) {
    alert("Could not save: " + err.message);
    button.disabled = false;
    button.textContent = "Save & Split";
  }
}

// --------------------------------------------------------------------------
// Start
// --------------------------------------------------------------------------

(async () => {
  if (!groupId) {
    window.location.replace("/2._groups_dashboard/code.html");
    return;
  }
  me = await window.sessionReady;

  document.querySelectorAll("a[data-group-link]").forEach((a) => {
    a.href = a.getAttribute("href") + "?group=" + encodeURIComponent(groupId);
  });

  const { data, error } = await sb
    .from("groups")
    .select("id, name, group_members ( user_id, profiles ( full_name, email ) )")
    .eq("id", groupId)
    .maybeSingle();
  if (error || !data) {
    alert("Could not load this group.");
    window.location.replace("/2._groups_dashboard/code.html");
    return;
  }
  group = data;
  group.group_members.sort((a, b) => (a.user_id === me.id ? -1 : b.user_id === me.id ? 1 : 0));
  document.title = `${group.name} — Add Receipt — SplitSure`;
  document.getElementById("back-label").textContent = `Back to ${group.name}`;

  fillPeople();
  form.spent_on.value = new Date().toLocaleDateString("en-CA");
  form.addEventListener("input", updatePreview);
  form.addEventListener("submit", save);
  fileInput.addEventListener("change", () => handleFile(fileInput.files[0]));

  // Drag and drop onto the photo box
  const zone = document.getElementById("drop-zone");
  zone.addEventListener("dragover", (e) => { e.preventDefault(); zone.classList.add("border-primary"); });
  zone.addEventListener("dragleave", () => zone.classList.remove("border-primary"));
  zone.addEventListener("drop", (e) => {
    e.preventDefault();
    zone.classList.remove("border-primary");
    handleFile(e.dataTransfer.files[0]);
  });
})();
