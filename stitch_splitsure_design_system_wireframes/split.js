// The "Split between" box used by both Add Expense forms
// (the popup on the ledger and the Add Receipt page).
//
// Two ways to split:
//   Equally   — the total is shared evenly by the ticked people.
//   By amount — you type how much each ticked person owes; it must add up to the total.
// Untick the payer to record that they paid only for the others.

(() => {
  const toPaise = (v) => Math.round((Number(v) || 0) * 100);

  function tag(name, className, text) {
    const node = document.createElement(name);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  // box: an empty <fieldset>. opts: { getTotal(), getPayer(), money(n) }
  window.makeSplitEditor = (box, { getTotal, getPayer, money }) => {
    let mode = "equal";
    let rows = [];
    let labelOf = () => "";

    box.innerHTML = `
      <div class="flex items-center justify-between gap-sm pb-xs">
        <span class="font-caption text-caption-strong text-ink">Split between</span>
        <div class="inline-flex bg-canvas-parchment border border-hairline rounded-pill p-xxs" role="group" aria-label="How to split">
          <button type="button" data-mode="equal" class="h-8 px-md rounded-pill font-caption text-caption-strong">Equally</button>
          <button type="button" data-mode="exact" class="h-8 px-md rounded-pill font-caption text-caption-strong">By amount</button>
        </div>
      </div>
      <div data-rows class="flex flex-col gap-xs"></div>
      <p data-note class="font-fine text-fine-print text-ink-muted-80"></p>`;
    const list = box.querySelector("[data-rows]");
    const note = box.querySelector("[data-note]");
    const modeButtons = [...box.querySelectorAll("[data-mode]")];

    modeButtons.forEach((b) => b.addEventListener("click", () => {
      mode = b.dataset.mode;
      update();
      if (mode === "exact") rows.find((r) => r.box.checked)?.share.focus();
    }));

    function update() {
      modeButtons.forEach((b) => {
        const on = b.dataset.mode === mode;
        b.classList.toggle("bg-primary", on);
        b.classList.toggle("text-on-primary", on);
        b.classList.toggle("text-ink", !on);
        b.setAttribute("aria-pressed", String(on));
      });
      rows.forEach((r) => {
        r.share.classList.toggle("hidden", mode !== "exact");
        r.share.disabled = !r.box.checked;
        if (!r.box.checked) r.share.value = "";
      });

      const ticked = rows.filter((r) => r.box.checked);
      const total = Number(getTotal()) || 0;
      const parts = [];
      let warn = false;

      if (mode === "equal") {
        if (ticked.length && total) {
          parts.push(`${money(total / ticked.length)} each for ${ticked.length} ${ticked.length === 1 ? "person" : "people"}`);
        }
      } else if (!total) {
        parts.push("Type the total amount first.");
      } else {
        const left = toPaise(total) - ticked.reduce((sum, r) => sum + toPaise(r.share.value), 0);
        warn = left !== 0;
        parts.push(left === 0 ? "Adds up to the total ✓" : left > 0 ? `${money(left / 100)} left to assign` : `${money(-left / 100)} more than the total`);
      }

      const payer = getPayer();
      if (payer && ticked.length && !ticked.some((r) => r.id === payer)) {
        parts.push(`${labelOf(payer)} paid for the others only`);
      }

      note.textContent = parts.join(" · ");
      note.classList.toggle("text-warning", warn);
      note.classList.toggle("text-ink-muted-80", !warn);
    }

    return {
      update,

      // members: [{ user_id, ... }], label(userId) gives "You" or a name
      setMembers(members, label) {
        labelOf = label;
        mode = "equal";
        rows = members.map((m) => {
          const row = tag("div", "flex items-center gap-sm min-h-9");
          const name = tag("label", "flex items-center gap-sm flex-1 min-w-0 font-caption text-caption text-ink cursor-pointer");
          const check = tag("input", "rounded border-hairline text-primary focus:ring-primary-focus");
          check.type = "checkbox";
          check.name = "split";
          check.value = m.user_id;
          check.checked = true;
          name.append(check, tag("span", "truncate", label(m.user_id)));
          const share = tag("input", "hidden w-28 h-9 bg-canvas text-ink font-caption text-caption border border-hairline rounded-pill px-md text-right tabular-nums focus:border-primary-focus focus:ring-1 focus:ring-primary-focus disabled:opacity-40");
          share.type = "number";
          share.min = "0.01";
          share.step = "0.01";
          share.inputMode = "decimal";
          share.placeholder = "0.00";
          share.setAttribute("aria-label", `Amount for ${label(m.user_id)}`);
          row.append(name, share);
          check.addEventListener("change", update);
          share.addEventListener("input", update);
          return { id: m.user_id, box: check, share, row };
        });
        list.replaceChildren(...rows.map((r) => r.row));
        update();
      },

      // Returns { error } or { ids } (equal) or { ids, amounts } (by amount)
      read() {
        const ticked = rows.filter((r) => r.box.checked);
        if (ticked.length === 0) return { error: "Tick at least one person to split with." };
        const ids = ticked.map((r) => r.id);
        if (mode === "equal") return { ids };

        const amounts = ticked.map((r) => toPaise(r.share.value) / 100);
        if (amounts.some((a) => !(a > 0))) return { error: "Type an amount for each ticked person (or untick them)." };
        const total = Number(getTotal()) || 0;
        const left = toPaise(total) - amounts.reduce((s, a) => s + toPaise(a), 0);
        if (left !== 0) {
          return { error: `The amounts must add up to ${money(total)} — ${left > 0 ? money(left / 100) + " still left" : money(-left / 100) + " too much"}.` };
        }
        return { ids, amounts };
      },
    };
  };

  // Save with the right database function for the split type
  window.saveExpense = (base, split) => split.amounts
    ? window.sb.rpc("add_expense_exact", { ...base, p_amount: toPaise(base.p_amount) / 100, p_split_with: split.ids, p_amounts: split.amounts })
    : window.sb.rpc("add_expense", { ...base, p_split_with: split.ids });
})();
