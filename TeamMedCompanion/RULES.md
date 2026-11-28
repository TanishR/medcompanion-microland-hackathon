# MedCompanion Project Rules

These rules are mandatory across all native (Kotlin) and web (`assets/web/`) code in **MedCompanion**.

## 1. Elderly-Friendly UI
- **Minimum text size:** `18sp` (CSS `18px` / `1.125rem`) for all body text, labels, and controls. Headings and primary actions should be larger (`22sp`–`32sp`).
- **Minimum touch targets:** `56dp` × `56dp` (CSS `56px` × `56px`) for every interactive element (buttons, toggles, list rows, icon controls), with generous spacing between adjacent targets.
- **High contrast:** Maintain WCAG AAA contrast (`>= 7:1` for normal text, `>= 4.5:1` for large text) in both light and dark themes. Avoid low-contrast muted placeholders or thin hairline borders.
- **Clarity & predictability:** Use plain, unambiguous language, clear visible focus rings, and zero hidden gestures.

## 2. Light & Dark Theme
- Support both **Light** and **Dark** themes seamlessly, respecting the system preference (`prefers-color-scheme`) by default and allowing an explicit user toggle.
- Never hardcode light-only or dark-only colors; use semantic CSS custom properties.

## 3. Offline-First Architecture
- All core features (medication schedules, dose logs, reminders, local storage via IndexedDB/DOM storage, and `assets/web/` UI) must work completely offline without network access.
- Network calls (e.g., Firebase Cloud Messaging or optional AI assistance) must degrade gracefully when offline.

## 4. Never Auto-Act Without User Approval
- Never schedule, modify, delete, or mark medications as taken, send messages/alerts, or trigger external actions automatically.
- Always require an explicit, clearly labeled user confirmation before committing any state-changing or safety-critical action.

## 5. Medical Disclaimer on All AI Output
- Every AI-generated response, summary, or suggestion must include a clear, prominent medical disclaimer stating that it is for informational purposes only and is not a substitute for professional medical advice, diagnosis, or treatment.
