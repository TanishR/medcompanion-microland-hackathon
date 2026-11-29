import { getRefillSettings, initDb, logDose, onAuthChanged, subscribeDoseLogs, subscribeMedicines, syncNativeReminders } from "./db.js";
import { initRouter, parseHash } from "./router.js";
import {
  applyTheme,
  getSavedTheme,
  hasCompletedOnboarding,
  renderAddView,
  renderAssistantView,
  renderAuthScreen,
  renderMedicinesView,
  renderOnboarding,
  renderProfileView,
  renderTodayView,
} from "./ui.js";

const mainEl = document.getElementById("app-main");
const navEl = document.getElementById("bottom-nav");
const headerThemeBtn = document.getElementById("header-theme-btn");

let currentUser = null;
let stopRouter = null;

applyTheme(getSavedTheme());

async function loadSvgSprite() {
  try {
    const res = await fetch("icons/sprite.svg");
    if (!res.ok) return;
    const svgText = await res.text();
    const host = document.getElementById("svg-sprite-host");
    if (host) host.innerHTML = svgText;
  } catch {
    // Ignore if sprite cannot be fetched
  }
}

window.onNativeLogs = async (logsInput) => {
  if (!currentUser) return;
  const logs = typeof logsInput === "string" ? JSON.parse(logsInput) : logsInput;
  if (!Array.isArray(logs) || !logs.length) return;

  for (const item of logs) {
    if (!item?.medicineId || !item?.scheduledAt || !item?.status) continue;
    await logDose(currentUser.uid, {
      medicineId: item.medicineId,
      scheduledAt: item.scheduledAt,
      status: item.status,
      loggedAt: item.loggedAt || null,
    });
  }
  window.Native?.ackNativeLogs?.();

  if (parseHash().route === "today") {
    await renderTodayView(mainEl, currentUser);
  }
};

headerThemeBtn?.addEventListener("click", () => {
  const next = getSavedTheme() === "dark" ? "light" : "dark";
  applyTheme(next);
  if (currentUser && parseHash().route === "profile") {
    renderProfileView(mainEl, currentUser);
  } else if (currentUser && parseHash().route === "today") {
    renderTodayView(mainEl, currentUser);
  }
});

async function renderRoute({ route, params }) {
  if (!currentUser) {
    navEl.hidden = true;
    renderAuthScreen(mainEl);
    return;
  }

  navEl.hidden = false;
  switch (route) {
    case "today":
      await renderTodayView(mainEl, currentUser);
      break;
    case "medicines":
      await renderMedicinesView(mainEl, currentUser, params);
      break;
    case "add":
      await renderAddView(mainEl, currentUser, params);
      break;
    case "assistant":
      renderAssistantView(mainEl, currentUser);
      break;
    case "profile":
      await renderProfileView(mainEl, currentUser);
      break;
    default:
      await renderTodayView(mainEl, currentUser);
  }
}

async function startApp() {
  await initDb();
  onAuthChanged(async (user) => {
    currentUser = user;
    if (!user) {
      if (stopRouter) {
        stopRouter();
        stopRouter = null;
      }
      navEl.hidden = true;
      renderAuthScreen(mainEl);
      return;
    }

    subscribeMedicines(user.uid);
    subscribeDoseLogs(user.uid);

    if (!stopRouter) {
      stopRouter = initRouter(renderRoute);
    } else {
      renderRoute(parseHash());
    }

    const refill = await getRefillSettings(user.uid);
    window.Native?.setRefillSettings?.(refill.refillTime, refill.refillEnabled);
    await syncNativeReminders(user.uid);
    const pending = window.Native?.getPendingLogs?.();
    if (pending && pending !== "[]") {
      await window.onNativeLogs(pending);
    }
  });
}

async function boot() {
  await loadSvgSprite();
  if (!hasCompletedOnboarding()) {
    navEl.hidden = true;
    renderOnboarding(mainEl, startApp);
    return;
  }
  startApp();
}

boot();
