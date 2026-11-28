import { GEMINI_API_KEY } from "./firebase-config.js";
import { listDoseLogs, listMedicines, saveMedicine } from "./db.js";

const GEMINI_MODELS = [
  "gemini-flash-lite-latest",
  "gemini-flash-latest",
];
const REQUEST_TIMEOUT_MS = 8000;
const MAX_TOOL_STEPS = 2;

const PLAN_SYSTEM_PROMPT = `You are MedCompanion, a cautious, elderly-friendly medication schedule assistant.
Respond ONLY with a single valid JSON object (no markdown fences, no extra text) with this exact schema:
{
  "summary": "Plain-language 1-3 sentence overview.",
  "reasoning": "Plain-language explanation of why this schedule and precautions are suggested.",
  "suggestions": [
    {
      "name": "Over-the-counter medicine name",
      "whatItIsFor": "What symptom it is commonly used for",
      "cautions": "Compare against user's current medicines; include 'Ask your doctor or pharmacist'."
    }
  ],
  "proposedActions": [
    {
      "type": "add_medicine" | "set_reminder",
      "params": { ... }
    }
  ],
  "warnings": ["string"]
}

Rules:
- For "add_medicine", params must be: { "name": string, "dosage": string, "times": ["HH:mm"], "notes": string, "stockCount": number, "refillThreshold": number }.
- For "set_reminder", params must be: { "medicineId": string|null, "name": string, "times": ["HH:mm"] }.
- ONLY return "add_medicine" for medicines the user EXPLICITLY named in their message.
- When the user asks what medicine to take for a symptom, put at most 3 common over-the-counter options in "suggestions" (never in "proposedActions").
- For "suggestions": do NOT give dose amounts, frequency, or duration. Compare each suggestion against the user's current medicines list and put any possible conflict in "cautions" with the exact words "Ask your doctor or pharmacist".
- When suggesting for symptoms, include a warning in "warnings" telling the user to see a doctor if symptoms are severe, last more than 2-3 days, or if they are elderly or have other conditions.
- NEVER give dosing advice beyond what the user explicitly typed (if dosage is not given, use "As prescribed").
- Any warning about drug interactions or doubts MUST include the exact phrase: "Ask your doctor or pharmacist".
- Do NOT include any medical disclaimer text in your JSON (the app displays its own footer disclaimer).
- Keep language simple, calm, and easy for an elderly user to read.`;

const SUMMARY_SYSTEM_PROMPT = `You are MedCompanion, an elderly-friendly adherence assistant.
Given the user's medicines and last 7 days of dose logs, write a warm, plain-language weekly adherence summary (3-5 short sentences) suitable for sharing with a caregiver.
Do not give medical or dosing advice. Include a reminder to consult a doctor or pharmacist for any concerns.`;

function isKeyConfigured() {
  return Boolean(GEMINI_API_KEY && !GEMINI_API_KEY.startsWith("YOUR_"));
}

async function callGemini(systemPrompt, userText, { jsonMode = false } = {}) {
  if (!navigator.onLine) {
    throw new Error("OFFLINE");
  }
  if (!isKeyConfigured()) {
    throw new Error("NO_KEY");
  }

  const body = {
    system_instruction: { parts: [{ text: systemPrompt }] },
    contents: [{ role: "user", parts: [{ text: userText }] }],
    generationConfig: jsonMode
      ? { responseMimeType: "application/json", temperature: 0.2 }
      : { temperature: 0.3 },
  };

  let lastErr = null;
  for (const model of GEMINI_MODELS) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (res.ok) {
        const data = await res.json();
        const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!text) throw new Error("EMPTY_RESPONSE");
        return text;
      }

      let detail = "";
      try {
        const errJson = await res.json();
        detail = errJson?.error?.message || "";
      } catch {
        // Ignore error body parse failure
      }
      lastErr = new Error(`HTTP_${res.status}:${detail}`);

      if (res.status !== 503 && res.status !== 429 && res.status !== 404) {
        throw lastErr;
      }
    } catch (err) {
      clearTimeout(timer);
      if (err?.name === "AbortError") {
        lastErr = new Error("TIMEOUT");
        continue;
      }
      throw err;
    }
  }
  throw lastErr || new Error("EMPTY_RESPONSE");
}

function parsePlanJson(rawText) {
  const cleaned = rawText
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();

  const parsed = JSON.parse(cleaned);
  const rawActions = Array.isArray(parsed.proposedActions) ? parsed.proposedActions : [];
  return {
    summary: String(parsed.summary || "Here is a suggested plan for your review."),
    reasoning: String(parsed.reasoning || "Organized for simple daily consistency."),
    suggestions: Array.isArray(parsed.suggestions) ? parsed.suggestions.slice(0, 3) : [],
    proposedActions: rawActions.filter((a) => a?.type === "add_medicine" || a?.type === "set_reminder"),
    warnings: Array.isArray(parsed.warnings) ? parsed.warnings.map(String) : [],
  };
}

function friendlyError(err) {
  console.error("Assistant error:", err);
  if (err?.message === "OFFLINE" || !navigator.onLine) {
    return "You appear to be offline. The AI assistant requires an internet connection, while your saved medicines and reminders continue to work offline.";
  }
  if (err?.message === "NO_KEY") {
    return "Gemini API key is not configured yet. Paste your key into js/firebase-config.js to enable the AI assistant.";
  }
  if (err?.message === "TIMEOUT") {
    return "The assistant took too long to respond. Please try again in a moment.";
  }
  if (err instanceof SyntaxError) {
    return "The assistant returned an unexpected response format. Please try rephrasing your request.";
  }
  if (err?.message?.startsWith("HTTP_")) {
    const [, statusAndDetail] = err.message.split("HTTP_");
    const [status, ...rest] = statusAndDetail.split(":");
    const detail = rest.join(":").trim();
    return `Gemini API error (${status})${detail ? `: ${detail}` : ". Please check your Gemini API key in js/firebase-config.js."}`;
  }
  return `Could not reach the assistant right now (${err?.message || "network error"}). Please try again in a moment.`;
}

/**
 * Bounded agentic planner (max 2 steps). Never writes to DB directly.
 */
export async function runAssistantPlan(uid, userGoal) {
  let step = 0;
  try {
    // Step 1: Gather current medicine context
    step++;
    const medicines = await listMedicines(uid);
    const medContext = medicines.map((m) => ({
      id: m.id,
      name: m.name,
      dosage: m.dosage,
      times: m.times,
      active: m.active,
    }));

    if (step >= MAX_TOOL_STEPS) {
      throw new Error("STEP_LIMIT");
    }

    // Step 2: Request structured JSON plan from Gemini 2.5 Flash
    step++;
    const prompt = `User goal: ${userGoal}\n\nCurrent medicines in user's list:\n${JSON.stringify(medContext)}`;
    const raw = await callGemini(PLAN_SYSTEM_PROMPT, prompt, { jsonMode: true });
    const plan = parsePlanJson(raw);
    return { ok: true, plan, stepsUsed: step };
  } catch (err) {
    return { ok: false, error: friendlyError(err), stepsUsed: step };
  }
}

/**
 * Executes only the user-approved actions using db.js functions.
 */
export async function applyApprovedActions(uid, approvedActions) {
  const existingMeds = await listMedicines(uid);
  let appliedCount = 0;
  const notes = [];

  for (const action of approvedActions) {
    const type = action?.type;
    const p = action?.params || {};

    if (type === "add_medicine" && p.name) {
      await saveMedicine(uid, {
        name: String(p.name),
        dosage: String(p.dosage || "As prescribed"),
        times: Array.isArray(p.times) && p.times.length ? p.times : ["08:00"],
        notes: String(p.notes || ""),
        stockCount: Number(p.stockCount) || 30,
        refillThreshold: Number(p.refillThreshold) || 5,
        active: true,
      });
      appliedCount++;
      notes.push(`Added ${p.name}`);
    } else if (type === "set_reminder" && Array.isArray(p.times) && p.times.length) {
      const target =
        existingMeds.find((m) => m.id === p.medicineId) ||
        existingMeds.find((m) => m.name.toLowerCase() === String(p.name || "").toLowerCase());
      if (target) {
        await saveMedicine(
          uid,
          {
            ...target,
            times: p.times,
            active: true,
          },
          target.id
        );
        appliedCount++;
        notes.push(`Updated reminder for ${target.name}`);
      } else if (p.name) {
        await saveMedicine(uid, {
          name: String(p.name),
          dosage: "As prescribed",
          times: p.times,
          notes: "",
          stockCount: 30,
          refillThreshold: 5,
          active: true,
        });
        appliedCount++;
        notes.push(`Added reminder for ${p.name}`);
      }
    } else if (type === "flag_warning") {
      appliedCount++;
      notes.push(`Noted precaution: ${p.title || p.message || "Ask your doctor or pharmacist"}`);
    }
  }

  return { appliedCount, notes };
}

/**
 * Parses a voice command starting with "add" into { name, dosage, times } without saving.
 */
export async function parseVoiceAddCommand(sentence) {
  const sysPrompt = `Extract medication details from the user's spoken sentence.
Respond ONLY with valid JSON: { "name": string, "dosage": string, "times": ["HH:mm"] }.
If dosage is not mentioned, use "".
If times are not mentioned, use ["08:00"]. Use 24-hour HH:mm format.`;

  try {
    const raw = await callGemini(sysPrompt, sentence, { jsonMode: true });
    const cleaned = raw
      .trim()
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/```\s*$/i, "")
      .trim();
    const parsed = JSON.parse(cleaned);
    return {
      ok: true,
      name: String(parsed.name || "").trim(),
      dosage: String(parsed.dosage || "").trim(),
      times: Array.isArray(parsed.times) && parsed.times.length ? parsed.times.map(String) : ["08:00"],
    };
  } catch (err) {
    return { ok: false, error: friendlyError(err) };
  }
}

/**
 * Quick action: Summarize last 7 days of doseLogs for sharing with a caregiver.
 */
export async function summarizeWeek(uid) {
  const sevenDaysAgo = new Date();
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
  const sinceIso = sevenDaysAgo.toISOString().slice(0, 10);

  const [medicines, logs] = await Promise.all([
    listMedicines(uid),
    listDoseLogs(uid, sinceIso),
  ]);

  const takenCount = logs.filter((l) => l.status === "taken").length;
  const missedCount = logs.filter((l) => l.status === "missed").length;
  const snoozedCount = logs.filter((l) => l.status === "snoozed").length;

  try {
    const prompt = `Medicines: ${JSON.stringify(medicines.map((m) => ({ name: m.name, dosage: m.dosage, times: m.times })))}\nLast 7 days logs: ${JSON.stringify(logs)}`;
    const summary = await callGemini(SUMMARY_SYSTEM_PROMPT, prompt, { jsonMode: false });
    return { ok: true, summary, stats: { takenCount, missedCount, snoozedCount } };
  } catch (err) {
    // Offline/no-key deterministic fallback so the user still gets a useful caregiver summary
    const fallback = `Over the last 7 days, you logged ${takenCount} taken dose(s), ${snoozedCount} snoozed dose(s), and ${missedCount} missed dose(s) across ${medicines.length} medicine(s).`;
    return {
      ok: true,
      summary: fallback,
      note: friendlyError(err),
      stats: { takenCount, missedCount, snoozedCount },
    };
  }
}
