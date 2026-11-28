import { applyApprovedActions, parseVoiceAddCommand, runAssistantPlan, summarizeWeek } from "./agent.js";
import {
  deleteMedicine,
  getMedicine,
  getRefillSettings,
  getUserProfile,
  isUsingLocalFallback,
  listDoseLogs,
  listMedicines,
  logDose,
  saveMedicine,
  saveRefillSettings,
  seedDemoData,
  signIn,
  signOutUser,
  signUp,
  updateUserRole,
} from "./db.js";
import { navigate } from "./router.js";

function esc(str) {
  const div = document.createElement("div");
  div.textContent = str ?? "";
  return div.innerHTML;
}

function formatDateKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatTime12h(hhmm) {
  if (!hhmm || !hhmm.includes(":")) return hhmm || "";
  const [hStr, mStr] = hhmm.split(":");
  const h = Number(hStr);
  const suffix = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${mStr} ${suffix}`;
}

export function showToast(message) {
  if (window.Native && typeof window.Native.showToast === "function") {
    window.Native.showToast(message);
  }
  const el = document.getElementById("app-toast");
  if (!el) return;
  el.textContent = message;
  el.classList.add("visible");
  clearTimeout(el._timer);
  el._timer = setTimeout(() => el.classList.remove("visible"), 3200);
}

window.onVoiceError = (_fieldId, message) => {
  showToast(message || "Voice input failed. Please try again.");
};

function triggerVoice(fieldId) {
  if (typeof window.Native?.startVoice === "function") {
    window.Native.startVoice(fieldId);
    return;
  }
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    window.onVoiceError(fieldId, "Voice input is not supported in this browser.");
    return;
  }
  const rec = new SpeechRec();
  rec.lang = "en-US";
  rec.interimResults = false;
  rec.onresult = (evt) => {
    const transcript = evt.results?.[0]?.[0]?.transcript;
    if (transcript && typeof window.onVoiceResult === "function") {
      window.onVoiceResult(fieldId, transcript);
    }
  };
  rec.onerror = (evt) => {
    window.onVoiceError(fieldId, `Voice error: ${evt?.error || "unavailable"}`);
  };
  rec.start();
  showToast("Listening…");
}

export function applyTheme(mode) {
  const resolved = mode === "dark" ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", resolved);
  localStorage.setItem("medcompanion_theme", resolved);
  if (window.Native && typeof window.Native.setTheme === "function") {
    window.Native.setTheme(resolved);
  }
  const headerBtn = document.getElementById("header-theme-btn");
  if (headerBtn) {
    headerBtn.textContent = resolved === "dark" ? "☀️ Light" : "🌙 Dark";
  }
}

export function getSavedTheme() {
  const saved = localStorage.getItem("medcompanion_theme");
  if (saved === "light" || saved === "dark") return saved;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function confirmAction({ title, message, confirmLabel = "Confirm" }) {
  return new Promise((resolve) => {
    const dialog = document.getElementById("confirm-dialog");
    const titleEl = document.getElementById("confirm-title");
    const msgEl = document.getElementById("confirm-message");
    const okBtn = document.getElementById("confirm-ok");
    const cancelBtn = document.getElementById("confirm-cancel");

    titleEl.textContent = title;
    msgEl.textContent = message;
    okBtn.textContent = confirmLabel;

    const cleanup = (result) => {
      okBtn.removeEventListener("click", onOk);
      cancelBtn.removeEventListener("click", onCancel);
      dialog.removeEventListener("cancel", onCancel);
      if (dialog.open) dialog.close();
      resolve(result);
    };

    const onOk = () => cleanup(true);
    const onCancel = () => cleanup(false);

    okBtn.addEventListener("click", onOk);
    cancelBtn.addEventListener("click", onCancel);
    dialog.addEventListener("cancel", onCancel);
    dialog.showModal();
  });
}

export function hasCompletedOnboarding() {
  return localStorage.getItem("medcompanion_onboarded") === "1";
}

export function renderOnboarding(container, onDone) {
  const slides = [
    {
      title: "Welcome to MedCompanion",
      body: "Keep track of your daily medicines, dosages, and stock levels in one calm, easy-to-read place—online or offline.",
    },
    {
      title: "Reminders & Your Control",
      body: "Get timely reminders with Taken, Snooze, and Skip buttons. Our AI assistant suggests plans, but nothing is ever saved without your approval.",
    },
    {
      title: "Private & Protected",
      body: "Your medication list is protected by your personal account and your device's fingerprint or PIN lock.",
    },
  ];
  let idx = 0;

  const draw = () => {
    const slide = slides[idx];
    const isLast = idx === slides.length - 1;
    container.innerHTML = `
      <section class="card stack" aria-labelledby="onboard-title">
        <div class="onboarding-dots" aria-hidden="true">
          ${slides.map((_, i) => `<span class="dot ${i === idx ? "active" : ""}"></span>`).join("")}
        </div>
        <h2 id="onboard-title">${esc(slide.title)}</h2>
        <p>${esc(slide.body)}</p>
        <div class="action-row">
          <button type="button" id="onboard-skip" class="btn btn-secondary">Skip</button>
          <button type="button" id="onboard-next" class="btn btn-primary">${isLast ? "Get Started" : "Next"}</button>
        </div>
      </section>
    `;

    const finish = () => {
      localStorage.setItem("medcompanion_onboarded", "1");
      onDone();
    };

    container.querySelector("#onboard-skip").addEventListener("click", finish);
    container.querySelector("#onboard-next").addEventListener("click", () => {
      if (isLast) {
        finish();
      } else {
        idx++;
        draw();
      }
    });
  };

  draw();
}

function renderSkeleton(container, label = "Loading…") {
  container.innerHTML = `
    <section class="card stack" aria-busy="true" aria-label="${esc(label)}">
      <div class="skeleton"></div>
      <div class="skeleton skeleton-lg"></div>
      <div class="skeleton"></div>
    </section>
  `;
}

function friendlyAuthError(err) {
  const msg = err?.message || "";
  if (msg.includes("auth/invalid-credential") || msg.includes("auth/wrong-password")) {
    return "Incorrect email or password. Please try again.";
  }
  if (msg.includes("auth/user-not-found")) {
    return "No account found with that email. Try Sign Up.";
  }
  if (msg.includes("auth/email-already-in-use")) {
    return "An account with this email already exists. Try Sign In.";
  }
  if (msg.includes("auth/network-request-failed")) {
    return "Network error. Check your internet connection and try again.";
  }
  return msg || "Authentication failed. Please check your details.";
}

export function renderAuthScreen(container) {
  let mode = "signin";

  const draw = () => {
    const demoNote = isUsingLocalFallback()
      ? `<p class="banner banner-info">Offline / Demo Mode: Paste your Firebase config in <code>js/firebase-config.js</code> when ready for cloud sync.</p>`
      : "";

    container.innerHTML = `
      <section class="card auth-card" aria-labelledby="auth-heading">
        <h2 id="auth-heading">${mode === "signin" ? "Sign In" : "Create Account"}</h2>
        ${demoNote}
        <div class="tab-row" role="tablist">
          <button type="button" class="btn ${mode === "signin" ? "btn-primary" : "btn-secondary"}" data-auth-mode="signin">Sign In</button>
          <button type="button" class="btn ${mode === "signup" ? "btn-primary" : "btn-secondary"}" data-auth-mode="signup">Sign Up</button>
        </div>
        <form id="auth-form" class="stack">
          <div class="field">
            <label for="auth-email">Email</label>
            <input id="auth-email" type="email" required autocomplete="email" placeholder="you@example.com" />
          </div>
          <div class="field">
            <label for="auth-password">Password</label>
            <input id="auth-password" type="password" required minlength="6" autocomplete="${mode === "signin" ? "current-password" : "new-password"}" placeholder="At least 6 characters" />
          </div>
          ${
            mode === "signup"
              ? `<div class="field">
                  <label for="auth-role">I am a</label>
                  <select id="auth-role">
                    <option value="patient">Patient</option>
                    <option value="caregiver">Caregiver</option>
                  </select>
                </div>`
              : ""
          }
          <p id="auth-error" class="error-text" role="alert" hidden></p>
          <button type="submit" class="btn btn-primary">${mode === "signin" ? "Sign In" : "Create Account"}</button>
        </form>
      </section>
    `;

    container.querySelectorAll("[data-auth-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        mode = btn.getAttribute("data-auth-mode");
        draw();
      });
    });

    const form = container.querySelector("#auth-form");
    const errEl = container.querySelector("#auth-error");
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      errEl.hidden = true;
      const email = container.querySelector("#auth-email").value.trim();
      const password = container.querySelector("#auth-password").value;
      const roleEl = container.querySelector("#auth-role");
      const role = roleEl ? roleEl.value : "patient";
      try {
        if (mode === "signin") {
          await signIn(email, password);
        } else {
          await signUp(email, password, role);
        }
      } catch (err) {
        const friendly = friendlyAuthError(err);
        errEl.textContent = friendly;
        errEl.hidden = false;
        showToast(friendly);
      }
    });
  };

  draw();
}

function buildDailyStats(medicines, doseLogs) {
  const activeMeds = medicines.filter((m) => m.active);
  const logMap = new Map();
  for (const log of doseLogs) {
    logMap.set(`${log.medicineId}|${log.scheduledAt}`, log);
  }

  const days = [];
  const today = new Date();
  let totalScheduled = 0;
  let totalTaken = 0;

  for (let offset = 6; offset >= 0; offset--) {
    const d = new Date(today);
    d.setDate(today.getDate() - offset);
    const key = formatDateKey(d);
    const label = d.toLocaleDateString(undefined, { weekday: "short" });
    let dayScheduled = 0;
    let dayTaken = 0;

    for (const med of activeMeds) {
      for (const t of med.times || []) {
        dayScheduled++;
        const log = logMap.get(`${med.id}|${key}T${t}`);
        if (log?.status === "taken") {
          dayTaken++;
        }
      }
    }

    totalScheduled += dayScheduled;
    totalTaken += dayTaken;
    const pct = dayScheduled > 0 ? Math.round((dayTaken / dayScheduled) * 100) : 0;
    days.push({ key, label, scheduled: dayScheduled, taken: dayTaken, pct });
  }

  const overallPct = totalScheduled > 0 ? Math.round((totalTaken / totalScheduled) * 100) : 0;
  return { days, overallPct, totalScheduled, totalTaken, logMap };
}

export async function renderTodayView(container, user) {
  renderSkeleton(container, "Loading today's schedule");

  const sevenDaysAgo = new Date();
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
  const [medicines, doseLogs] = await Promise.all([
    listMedicines(user.uid),
    listDoseLogs(user.uid, formatDateKey(sevenDaysAgo)),
  ]);

  const todayKey = formatDateKey(new Date());
  const now = new Date();
  const nowHHMM = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  const { days, overallPct, totalTaken, totalScheduled, logMap } = buildDailyStats(medicines, doseLogs);

  const refillMeds = medicines.filter((m) => m.active && Number(m.stockCount) <= Number(m.refillThreshold));

  const todayDoses = [];
  for (const med of medicines.filter((m) => m.active)) {
    for (const time of med.times || []) {
      const scheduledAt = `${todayKey}T${time}`;
      const log = logMap.get(`${med.id}|${scheduledAt}`);
      let status = log?.status || "due";
      if (!log && time < nowHHMM) {
        status = "missed";
      }
      todayDoses.push({ med, time, scheduledAt, status, log });
    }
  }
  todayDoses.sort((a, b) => a.time.localeCompare(b.time));

  const refillHtml = refillMeds.length
    ? `<section class="card banner-warn" aria-labelledby="refill-heading">
        <h2 id="refill-heading">Refill Alerts (${refillMeds.length})</h2>
        <ul class="stack-sm list-plain">
          ${refillMeds
            .map(
              (m) => `<li class="row-between">
                <span><strong>${esc(m.name)}</strong>: ${m.stockCount} left (min ${m.refillThreshold})</span>
                <button type="button" class="btn btn-secondary" data-edit-med="${esc(m.id)}">Restock</button>
              </li>`
            )
            .join("")}
        </ul>
      </section>`
    : "";

  const dosesHtml = todayDoses.length
    ? todayDoses
        .map(
          ({ med, time, scheduledAt, status }) => `
        <article class="card dose-card status-${esc(status)}">
          <div class="row-between">
            <div>
              <h3>${esc(med.name)}</h3>
              <p class="muted">${esc(med.dosage)} • <strong>${formatTime12h(time)}</strong></p>
              ${med.notes ? `<p class="notes">${esc(med.notes)}</p>` : ""}
            </div>
            <span class="badge badge-${esc(status)}">${esc(status.toUpperCase())}</span>
          </div>
          <div class="action-row">
            <button
              type="button"
              class="btn btn-primary"
              data-dose-action="taken"
              data-med-id="${esc(med.id)}"
              data-scheduled="${esc(scheduledAt)}"
              ${status === "taken" ? "disabled" : ""}
            >
              ${status === "taken" ? "✓ Taken" : "Taken"}
            </button>
            <button
              type="button"
              class="btn btn-secondary"
              data-dose-action="snoozed"
              data-med-id="${esc(med.id)}"
              data-scheduled="${esc(scheduledAt)}"
            >
              Snooze 10 min
            </button>
          </div>
        </article>`
        )
        .join("")
    : `<section class="card">
        <p>No active doses scheduled for today. Add a medicine or load demo data from your Profile.</p>
        <div class="action-row">
          <button type="button" class="btn btn-primary" id="today-add-btn">Add Medicine</button>
          <button type="button" class="btn btn-secondary" id="today-profile-btn">Go to Profile</button>
        </div>
      </section>`;

  container.innerHTML = `
    ${refillHtml}
    <section class="card" aria-labelledby="adherence-heading">
      <div class="row-between">
        <div>
          <h2 id="adherence-heading">7-Day Adherence</h2>
          <p class="muted">${totalTaken} of ${totalScheduled} scheduled doses taken</p>
        </div>
        <div class="big-stat">${overallPct}%</div>
      </div>
      <canvas id="adherence-canvas" aria-label="Weekly adherence bar chart"></canvas>
    </section>
    <section class="stack" aria-labelledby="today-doses-heading">
      <h2 id="today-doses-heading">Today's Doses</h2>
      ${dosesHtml}
    </section>
  `;

  const { drawAdherenceChart } = await import("./chart.js");
  drawAdherenceChart(container.querySelector("#adherence-canvas"), days);

  container.querySelector("#today-add-btn")?.addEventListener("click", () => navigate("add"));
  container.querySelector("#today-profile-btn")?.addEventListener("click", () => navigate("profile"));
  container.querySelectorAll("[data-edit-med]").forEach((btn) => {
    btn.addEventListener("click", () => navigate("add", { id: btn.getAttribute("data-edit-med") }));
  });

  container.querySelectorAll("[data-dose-action]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const action = btn.getAttribute("data-dose-action");
      const medicineId = btn.getAttribute("data-med-id");
      const scheduledAt = btn.getAttribute("data-scheduled");
      try {
        await logDose(user.uid, { medicineId, scheduledAt, status: action });
        showToast(action === "taken" ? "Dose marked as taken." : "Snoozed for 10 minutes.");
        await renderTodayView(container, user);
      } catch (err) {
        console.error("Dose action failed:", err);
        showToast("Could not update dose status.");
      }
    });
  });
}

export async function renderMedicinesView(container, user, params = null) {
  renderSkeleton(container, "Loading medicines");
  const medicines = await listMedicines(user.uid);
  let searchTerm = "";
  let filter = params?.get("filter") === "low" ? "low" : params?.get("filter") === "active" ? "active" : "all";

  const drawList = () => {
    const filtered = medicines.filter((m) => {
      const matchesSearch =
        !searchTerm ||
        m.name.toLowerCase().includes(searchTerm) ||
        (m.dosage || "").toLowerCase().includes(searchTerm);
      if (!matchesSearch) return false;
      if (filter === "active") return m.active;
      if (filter === "low") return Number(m.stockCount) <= Number(m.refillThreshold);
      return true;
    });

    const listEl = container.querySelector("#meds-list");
    if (!filtered.length) {
      listEl.innerHTML = medicines.length
        ? `<section class="card"><p>No medicines match your search or filter.</p></section>`
        : `<section class="card stack">
            <p>You have not added any medicines yet.</p>
            <div class="action-row">
              <button type="button" class="btn btn-primary" id="empty-add-med">Add Medicine</button>
              <button type="button" class="btn btn-secondary" id="empty-go-profile">Load Demo Data</button>
            </div>
          </section>`;
      listEl.querySelector("#empty-add-med")?.addEventListener("click", () => navigate("add"));
      listEl.querySelector("#empty-go-profile")?.addEventListener("click", () => navigate("profile"));
      return;
    }

    listEl.innerHTML = filtered
      .map((m) => {
        const isLow = Number(m.stockCount) <= Number(m.refillThreshold);
        const timesLabel = (m.times || []).map(formatTime12h).join(", ") || "No times set";
        return `
          <article class="card">
            <div class="row-between">
              <div>
                <h3>${esc(m.name)}</h3>
                <p class="muted">${esc(m.dosage)} • ${esc(timesLabel)}</p>
                <p class="muted">Stock: <strong>${m.stockCount}</strong> (Refill at ${m.refillThreshold})</p>
              </div>
              <div class="badge-col">
                <span class="badge ${m.active ? "badge-taken" : "badge-missed"}">${m.active ? "ACTIVE" : "PAUSED"}</span>
                ${isLow ? `<span class="badge badge-snoozed">LOW STOCK</span>` : ""}
              </div>
            </div>
            <div class="action-row">
              <button type="button" class="btn btn-secondary" data-edit="${esc(m.id)}">Edit</button>
              <button type="button" class="btn btn-danger" data-delete="${esc(m.id)}" data-name="${esc(m.name)}">Delete</button>
            </div>
          </article>
        `;
      })
      .join("");

    listEl.querySelectorAll("[data-edit]").forEach((btn) => {
      btn.addEventListener("click", () => navigate("add", { id: btn.getAttribute("data-edit") }));
    });

    listEl.querySelectorAll("[data-delete]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const medId = btn.getAttribute("data-delete");
        const medName = btn.getAttribute("data-name");
        const ok = await confirmAction({
          title: "Delete Medicine?",
          message: `Are you sure you want to delete "${medName}"? This cannot be undone.`,
          confirmLabel: "Delete",
        });
        if (!ok) return;
        await deleteMedicine(user.uid, medId);
        showToast(`${medName} deleted.`);
        await renderMedicinesView(container, user);
      });
    });
  };

  container.innerHTML = `
    <section class="card stack">
      <div class="row-between">
        <h2>Medicines</h2>
        <button type="button" class="btn btn-primary" id="meds-add-btn">+ Add</button>
      </div>
      <div class="field">
        <label for="meds-search">Search medicines</label>
        <input id="meds-search" type="search" placeholder="Search by name or dosage…" />
      </div>
      <div class="chip-row" role="group" aria-label="Filter medicines">
        <button type="button" class="btn chip ${filter === "all" ? "active" : ""}" data-filter="all" aria-pressed="${filter === "all"}">All</button>
        <button type="button" class="btn chip ${filter === "active" ? "active" : ""}" data-filter="active" aria-pressed="${filter === "active"}">Active</button>
        <button type="button" class="btn chip ${filter === "low" ? "active" : ""}" data-filter="low" aria-pressed="${filter === "low"}">Low stock</button>
      </div>
    </section>
    <section id="meds-list" class="stack"></section>
  `;

  container.querySelector("#meds-add-btn").addEventListener("click", () => navigate("add"));
  let searchDebounce = null;
  container.querySelector("#meds-search").addEventListener("input", (e) => {
    clearTimeout(searchDebounce);
    const val = e.target.value.trim().toLowerCase();
    searchDebounce = setTimeout(() => {
      searchTerm = val;
      drawList();
    }, 250);
  });

  container.querySelectorAll("[data-filter]").forEach((chip) => {
    chip.addEventListener("click", () => {
      filter = chip.getAttribute("data-filter");
      container.querySelectorAll("[data-filter]").forEach((c) => {
        const active = c === chip;
        c.classList.toggle("active", active);
        c.setAttribute("aria-pressed", String(active));
      });
      drawList();
    });
  });

  drawList();
}

export async function renderAddView(container, user, params) {
  const editId = params.get("id");
  const prefillName = params.get("prefillName") || "";
  const prefillDosage = params.get("prefillDosage") || "";
  const prefillTimesRaw = params.get("prefillTimes") || "";
  let existing = null;
  if (editId) {
    existing = await getMedicine(user.uid, editId);
  }

  let times = existing?.times?.length
    ? [...existing.times]
    : prefillTimesRaw
      ? prefillTimesRaw.split(",").filter(Boolean)
      : ["08:00"];

  container.innerHTML = `
    <section class="card stack">
      <h2>${existing ? "Edit Medicine" : "Add Medicine"}</h2>
      <form id="med-form" class="stack">
        <div class="field">
          <label for="med-name">Medicine Name</label>
          <div class="input-with-btn">
            <input id="med-name" type="text" required value="${esc(existing?.name || prefillName)}" placeholder="e.g., Amlodipine" />
            <button type="button" id="voice-name-btn" class="btn btn-secondary" aria-label="Speak medicine name">🎤 Mic</button>
          </div>
        </div>
        <div class="field">
          <label for="med-dosage">Dosage</label>
          <input id="med-dosage" type="text" required value="${esc(existing?.dosage || prefillDosage)}" placeholder="e.g., 5 mg — 1 tablet" />
        </div>
        <div class="field">
          <label>Reminder Times</label>
          <div id="times-list" class="stack-sm"></div>
          <button type="button" id="add-time-btn" class="btn btn-secondary">+ Add Time</button>
        </div>
        <div class="field">
          <label for="med-notes">Notes</label>
          <div class="input-with-btn">
            <textarea id="med-notes" rows="3" placeholder="e.g., Take after breakfast">${esc(existing?.notes || "")}</textarea>
            <button type="button" id="voice-notes-btn" class="btn btn-secondary" aria-label="Speak notes">🎤 Mic</button>
          </div>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="med-stock">Stock Count</label>
            <input id="med-stock" type="number" min="0" required value="${existing?.stockCount ?? 30}" />
          </div>
          <div class="field">
            <label for="med-threshold">Refill Alert At</label>
            <input id="med-threshold" type="number" min="0" required value="${existing?.refillThreshold ?? 5}" />
          </div>
        </div>
        <label class="checkbox-row">
          <input id="med-active" type="checkbox" ${existing ? (existing.active ? "checked" : "") : "checked"} />
          <span>Active medicine</span>
        </label>
        <p id="med-form-error" class="error-text" role="alert" hidden></p>
        <div class="action-row">
          <button type="submit" id="save-med-btn" class="btn btn-primary">${existing ? "Save Changes" : "Save Medicine"}</button>
          <button type="button" id="cancel-med-btn" class="btn btn-secondary">Cancel</button>
        </div>
      </form>
    </section>
  `;

  const timesListEl = container.querySelector("#times-list");
  const drawTimes = () => {
    timesListEl.innerHTML = times
      .map(
        (t, i) => `
      <div class="input-with-btn">
        <input type="time" class="time-input" data-time-idx="${i}" value="${esc(t)}" required />
        ${
          times.length > 1
            ? `<button type="button" class="btn btn-danger" data-remove-time="${i}" aria-label="Remove time">✕</button>`
            : ""
        }
      </div>`
      )
      .join("");

    timesListEl.querySelectorAll(".time-input").forEach((inp) => {
      inp.addEventListener("change", (e) => {
        const idx = Number(inp.getAttribute("data-time-idx"));
        times[idx] = e.target.value;
      });
    });

    timesListEl.querySelectorAll("[data-remove-time]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-remove-time"));
        times.splice(idx, 1);
        drawTimes();
      });
    });
  };
  drawTimes();

  container.querySelector("#add-time-btn").addEventListener("click", () => {
    times.push("20:00");
    drawTimes();
  });

  // Expose voice callback for Native bridge & browser fallback
  window.onVoiceResult = (field, text) => {
    if (!text) return;
    if (field === "name") {
      const nameInput = document.getElementById("med-name");
      if (nameInput) nameInput.value = text;
    } else if (field === "notes") {
      const notesInput = document.getElementById("med-notes");
      if (notesInput) notesInput.value = text;
    }
  };

  container.querySelector("#voice-name-btn").addEventListener("click", () => {
    triggerVoice("name");
  });

  container.querySelector("#voice-notes-btn").addEventListener("click", () => {
    triggerVoice("notes");
  });

  container.querySelector("#cancel-med-btn").addEventListener("click", () => navigate("medicines"));

  container.querySelector("#med-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = container.querySelector("#med-form-error");
    const saveBtn = container.querySelector("#save-med-btn");
    errEl.hidden = true;
    saveBtn.disabled = true;
    saveBtn.textContent = "Saving…";

    try {
      const validTimes = times.filter(Boolean);
      await saveMedicine(
        user.uid,
        {
          name: container.querySelector("#med-name").value,
          dosage: container.querySelector("#med-dosage").value,
          times: validTimes,
          notes: container.querySelector("#med-notes").value,
          stockCount: container.querySelector("#med-stock").value,
          refillThreshold: container.querySelector("#med-threshold").value,
          active: container.querySelector("#med-active").checked,
        },
        editId
      );
      showToast(existing ? "Medicine updated." : "Medicine saved.");
      navigate("medicines");
    } catch (err) {
      const msg = err?.message || String(err);
      errEl.textContent = msg.includes("permission")
        ? "Permission denied by Firestore. Publish the users/{userId} security rule in Firebase Console → Firestore Database → Rules."
        : `Could not save medicine: ${msg}`;
      errEl.hidden = false;
      saveBtn.disabled = false;
      saveBtn.textContent = existing ? "Save Changes" : "Save Medicine";
    }
  });
}

function formatProposedAction(action) {
  const type = action?.type;
  const p = action?.params || {};
  if (type === "add_medicine") {
    const times = Array.isArray(p.times) ? p.times.map(formatTime12h).join(", ") : "08:00";
    return `Add medicine: ${p.name || "Medicine"} (${p.dosage || "As prescribed"}) at ${times}`;
  }
  if (type === "set_reminder") {
    const times = Array.isArray(p.times) ? p.times.map(formatTime12h).join(", ") : "";
    return `Set reminder for ${p.name || "medicine"} at ${times}`;
  }
  if (type === "flag_warning") {
    return `Precaution: ${p.title ? p.title + " — " : ""}${p.message || "Ask your doctor or pharmacist"}`;
  }
  return `Action: ${type || "Update"}`;
}

export function renderAssistantView(container, user) {
  const examplePrompt = "I have BP and diabetes meds, make a simple schedule and precautions";

  container.innerHTML = `
    <section class="card stack">
      <h2>Medicine Assistant</h2>

      <div class="stack-sm">
        <button type="button" id="example-prompt-btn" class="btn btn-secondary">
          Try example: "${examplePrompt}"
        </button>
        <button type="button" id="summarize-week-btn" class="btn btn-secondary">
          Summarize my week
        </button>
      </div>

      <form id="assistant-form" class="stack">
        <div class="field">
          <label for="assistant-prompt">How can I help with your schedule?</label>
          <div class="input-with-btn">
            <textarea id="assistant-prompt" rows="3" required placeholder="Describe your medicines or ask a schedule question…"></textarea>
            <button type="button" id="assistant-voice-btn" class="btn btn-secondary" aria-label="Speak your question">🎤 Mic</button>
          </div>
        </div>
        <button type="submit" class="btn btn-primary">Ask Assistant</button>
      </form>
    </section>

    <div id="assistant-output" class="stack">
      <section class="card stack-sm">
        <h3>Ready to Help</h3>
        <p class="muted">Ask a question above, tap the example prompt, or tap <strong>Summarize my week</strong> to prepare an update for your caregiver.</p>
      </section>
    </div>

    <footer class="card disclaimer-inline" role="note">
      <strong>Medical Disclaimer:</strong> MedCompanion AI is for information only and does not replace advice from your doctor or pharmacist.
    </footer>
  `;

  const promptEl = container.querySelector("#assistant-prompt");
  const outputEl = container.querySelector("#assistant-output");

  window.onVoiceResult = async (field, text) => {
    if (field !== "assistant" || !text) return;
    if (promptEl) promptEl.value = text;

    if (text.trim().toLowerCase().startsWith("add")) {
      outputEl.innerHTML = `<section class="card"><p>Parsing medicine details from voice…</p></section>`;
      const parsed = await parseVoiceAddCommand(text);
      if (parsed.ok && parsed.name) {
        showToast("Review medicine details and tap Save.");
        navigate("add", {
          prefillName: parsed.name,
          prefillDosage: parsed.dosage,
          prefillTimes: parsed.times.join(","),
        });
      } else {
        showToast(parsed.error || "Could not parse medicine details.");
        outputEl.innerHTML = "";
      }
    }
  };

  container.querySelector("#example-prompt-btn").addEventListener("click", () => {
    promptEl.value = examplePrompt;
    promptEl.focus();
  });

  container.querySelector("#assistant-voice-btn").addEventListener("click", () => {
    triggerVoice("assistant");
  });

  container.querySelector("#summarize-week-btn").addEventListener("click", async () => {
    outputEl.innerHTML = `<section class="card"><p>Summarizing your last 7 days…</p></section>`;
    const res = await summarizeWeek(user.uid);
    outputEl.innerHTML = `
      <article class="card stack">
        <h3>Weekly Adherence Summary</h3>
        <p>${esc(res.summary).replace(/\n/g, "<br/>")}</p>
        ${res.note ? `<p class="muted">${esc(res.note)}</p>` : ""}
        <button type="button" id="copy-summary-btn" class="btn btn-secondary">Copy Summary for Caregiver</button>
      </article>
    `;
    outputEl.querySelector("#copy-summary-btn")?.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(res.summary);
        showToast("Summary copied to clipboard.");
      } catch {
        showToast("Select and copy the summary text above.");
      }
    });
  });

  container.querySelector("#assistant-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const goal = promptEl.value.trim();
    if (!goal) return;

    outputEl.innerHTML = `<section class="card"><p>Thinking (bounded 2-step plan)…</p></section>`;
    const result = await runAssistantPlan(user.uid, goal);

    if (!result.ok) {
      outputEl.innerHTML = `
        <article class="card stack">
          <h3>Assistant Unavailable</h3>
          <p>${esc(result.error)}</p>
        </article>
      `;
      return;
    }

    const { summary, reasoning, suggestions, proposedActions, warnings } = result.plan;
    const editableActions = (proposedActions || []).filter(
      (a) => a?.type === "add_medicine" || a?.type === "set_reminder"
    );

    const suggestionsHtml = suggestions?.length
      ? `<section class="card stack">
          <h3>Suggestions (for information only)</h3>
          <ul class="stack list-plain">
            ${suggestions
              .map(
                (s) => `<li class="stack-sm">
                  <strong>${esc(s.name)}</strong>
                  <p>${esc(s.whatItIsFor)}</p>
                  <p class="muted">${esc(s.cautions)}</p>
                </li>`
              )
              .join("")}
          </ul>
          <p class="muted">To track a medicine, add it yourself from the Add page after speaking to your doctor.</p>
        </section>`
      : "";

    const warningsHtml = warnings.length
      ? `<section class="card banner-warn stack-sm">
          <h3>Warnings & Precautions</h3>
          <ul class="stack-sm list-plain">
            ${warnings.map((w) => `<li>• ${esc(w)}</li>`).join("")}
          </ul>
        </section>`
      : "";

    const actionsHtml = editableActions.length
      ? `<section class="card stack">
          <h3>Proposed Actions (Review Before Saving)</h3>
          <div id="proposed-actions-list" class="stack-sm">
            ${editableActions
              .map(
                (act, idx) => `
              <label class="checkbox-row">
                <input type="checkbox" class="proposed-action-cb" data-action-idx="${idx}" checked />
                <span>${esc(formatProposedAction(act))}</span>
              </label>`
              )
              .join("")}
          </div>
          <button type="button" id="approve-actions-btn" class="btn btn-primary">Approve selected</button>
        </section>`
      : "";

    outputEl.innerHTML = `
      <section class="card stack-sm">
        <h3>Summary</h3>
        <p>${esc(summary)}</p>
      </section>
      <section class="card stack-sm">
        <h3>Why this plan</h3>
        <p>${esc(reasoning)}</p>
      </section>
      ${suggestionsHtml}
      ${warningsHtml}
      ${actionsHtml}
    `;

    outputEl.querySelector("#approve-actions-btn")?.addEventListener("click", async () => {
      const checked = [...outputEl.querySelectorAll(".proposed-action-cb:checked")].map((cb) =>
        editableActions[Number(cb.getAttribute("data-action-idx"))]
      );
      if (!checked.length) {
        showToast("Select at least one action to approve.");
        return;
      }
      const btn = outputEl.querySelector("#approve-actions-btn");
      btn.disabled = true;
      btn.textContent = "Saving…";

      const { appliedCount, notes } = await applyApprovedActions(user.uid, checked);
      showToast(`Saved ${appliedCount} approved action(s).`);
      outputEl.innerHTML = `
        <section class="card stack">
          <h3>Changes Saved</h3>
          <ul class="stack-sm list-plain">
            ${notes.map((n) => `<li>✓ ${esc(n)}</li>`).join("")}
          </ul>
          <button type="button" id="go-today-after-approve" class="btn btn-primary">View Today's Schedule</button>
        </section>
      `;
      outputEl.querySelector("#go-today-after-approve")?.addEventListener("click", () => navigate("today"));
    });
  });
}

export async function renderProfileView(container, user) {
  renderSkeleton(container, "Loading profile");
  const [profile, refill] = await Promise.all([
    getUserProfile(user.uid),
    getRefillSettings(user.uid),
  ]);
  const currentTheme = getSavedTheme();
  const hasNativeLock = typeof window.Native?.getLockEnabled === "function";
  const lockEnabled = hasNativeLock ? window.Native.getLockEnabled() : false;
  const isDebug = Boolean(window.Native?.isDebugBuild?.());

  container.innerHTML = `
    <section class="card stack">
      <h2>Profile & Settings</h2>
      <p><strong>Signed in as:</strong> ${esc(user.email || "Offline User")}</p>
      <p class="muted">Storage: ${isUsingLocalFallback() ? "Local Offline Store (Demo)" : "Cloud Firestore + Offline IndexedDB"}</p>

      <div class="field">
        <label for="profile-role">Account Role</label>
        <div class="input-with-btn">
          <select id="profile-role">
            <option value="patient" ${profile.role === "patient" ? "selected" : ""}>Patient</option>
            <option value="caregiver" ${profile.role === "caregiver" ? "selected" : ""}>Caregiver</option>
          </select>
          <button type="button" id="save-role-btn" class="btn btn-primary">Save</button>
        </div>
      </div>

      ${
        hasNativeLock
          ? `<label class="checkbox-row">
              <input id="caregiver-lock-toggle" type="checkbox" ${lockEnabled ? "checked" : ""} />
              <span>Caregiver lock (require unlock on launch / resume)</span>
            </label>`
          : ""
      }

      <div class="field stack-sm">
        <h3>Timing</h3>
        <label class="checkbox-row">
          <input id="refill-enabled-toggle" type="checkbox" ${refill.refillEnabled ? "checked" : ""} />
          <span>Refill reminder</span>
        </label>
        <label for="refill-time-input">Refill reminder time (<span id="refill-time-12h">${esc(formatTime12h(refill.refillTime))}</span>)</label>
        <div class="input-with-btn">
          <input id="refill-time-input" type="time" value="${esc(refill.refillTime)}" />
          <button type="button" id="save-refill-btn" class="btn btn-primary">Save</button>
        </div>
        <button type="button" id="reset-refill-btn" class="btn btn-secondary">Reset to 9:00 AM</button>
        ${
          isDebug
            ? `<button type="button" id="test-refill-notif-btn" class="btn btn-secondary">Test refill notification now</button>`
            : ""
        }
      </div>

      <div class="field">
        <label>Display Theme</label>
        <div class="action-row">
          <button type="button" id="theme-light-btn" class="btn ${currentTheme === "light" ? "btn-primary" : "btn-secondary"}">☀️ Light</button>
          <button type="button" id="theme-dark-btn" class="btn ${currentTheme === "dark" ? "btn-primary" : "btn-secondary"}">🌙 Dark</button>
        </div>
      </div>

      <div class="field">
        <label>Sample Data</label>
        <button type="button" id="seed-demo-btn" class="btn btn-secondary">Load demo data</button>
        <p id="seed-demo-status" class="muted" aria-live="polite"></p>
      </div>

      <button type="button" id="signout-btn" class="btn btn-danger">Sign Out</button>
    </section>
  `;

  container.querySelector("#caregiver-lock-toggle")?.addEventListener("change", (e) => {
    window.Native.setLockEnabled(Boolean(e.target.checked));
    showToast(e.target.checked ? "Caregiver lock enabled." : "Caregiver lock disabled.");
  });

  container.querySelector("#save-role-btn").addEventListener("click", async () => {
    const role = container.querySelector("#profile-role").value;
    await updateUserRole(user.uid, role);
    showToast(`Role updated to ${role}.`);
  });

  const refillTimeInput = container.querySelector("#refill-time-input");
  const refill12hEl = container.querySelector("#refill-time-12h");
  refillTimeInput?.addEventListener("input", () => {
    if (refill12hEl && refillTimeInput.value) {
      refill12hEl.textContent = formatTime12h(refillTimeInput.value);
    }
  });

  container.querySelector("#save-refill-btn").addEventListener("click", async () => {
    const refillEnabled = Boolean(container.querySelector("#refill-enabled-toggle").checked);
    const refillTime = refillTimeInput.value || "09:00";
    await saveRefillSettings(user.uid, { refillTime, refillEnabled });
    showToast(
      refillEnabled
        ? `Refill reminder set for ${formatTime12h(refillTime)}`
        : "Refill reminder turned off."
    );
  });

  container.querySelector("#reset-refill-btn").addEventListener("click", async () => {
    refillTimeInput.value = "09:00";
    if (refill12hEl) refill12hEl.textContent = formatTime12h("09:00");
    container.querySelector("#refill-enabled-toggle").checked = true;
    await saveRefillSettings(user.uid, { refillTime: "09:00", refillEnabled: true });
    showToast("Refill reminder set for 9:00 AM");
  });

  container.querySelector("#test-refill-notif-btn")?.addEventListener("click", () => {
    window.Native?.testRefillNotification?.();
    showToast("Triggered test refill notification (if any medicine is low stock).");
  });

  container.querySelector("#theme-light-btn").addEventListener("click", () => {
    applyTheme("light");
    renderProfileView(container, user);
  });

  container.querySelector("#theme-dark-btn").addEventListener("click", () => {
    applyTheme("dark");
    renderProfileView(container, user);
  });

  container.querySelector("#seed-demo-btn").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const statusEl = container.querySelector("#seed-demo-status");
    btn.disabled = true;
    btn.textContent = "Loading demo data…";
    statusEl.textContent = "";
    try {
      const added = await seedDemoData(user.uid);
      const msg = added > 0 ? `Added ${added} sample medicines.` : "Demo medicines are already loaded.";
      statusEl.textContent = msg;
      showToast(msg);
    } catch (err) {
      console.error("Load demo data failed:", err);
      const msg = `Failed to load demo data: ${err?.message || err}`;
      statusEl.textContent = msg;
      showToast(msg);
    } finally {
      btn.disabled = false;
      btn.textContent = "Load demo data";
    }
  });

  container.querySelector("#signout-btn").addEventListener("click", async () => {
    await signOutUser();
  });
}
