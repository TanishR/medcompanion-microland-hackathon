# MedCompanion

An offline-first, elderly-friendly Android & Web medication companion app built with a native Kotlin shell, a zero-build vanilla JS WebView layer, Firebase Auth + Firestore, Android `AlarmManager` / `WorkManager`, and a bounded Gemini AI assistant.

## Problem Statement
Elderly patients managing multiple daily prescriptions (blood pressure, diabetes, supplements) often struggle with tiny text, cluttered UIs, missed doses when offline, and confusing medication schedules. Caregivers also lack a simple, trustworthy way to review adherence without compromising patient privacy.

## Who It Helps
- **Elderly Patients:** Minimum `18sp`/`18px` typography, `56dp`/`56px` touch targets, high-contrast light/dark themes, voice input, and reliable offline alarms.
- **Caregivers:** Biometric/PIN Caregiver Lock, weekly adherence summaries, and low-stock refill alerts.

## Feature Mapping (MicroLand Requirements)
| Requirement | Implementation |
| --- | --- |
| **Biometric Caregiver Lock** | `BiometricPrompt` (`BIOMETRIC_STRONG \| DEVICE_CREDENTIAL`) on launch & after 60s background timeout, with Caregiver Lock toggle (`Native.getLockEnabled` / `setLockEnabled`). |
| **Offline Cache & Local Alarms** | Firestore `enableIndexedDbPersistence` + in-memory cache + `AlarmManager` / `SharedPreferences` reminder & pending-log queue (`window.onNativeLogs`), supporting offline **Taken** logging. |
| **Dose Reminders & Missed-Dose Alerts** | Exact daily `AlarmManager.setExactAndAllowWhileIdle` alarms with **Taken / Snooze 10 min / Skip** actions, 30-min `MissedDoseWorker`, `BOOT_COMPLETED` rescheduling, and Firebase Cloud Messaging (`firebase-messaging`). |
| **Refill Reminders** | Low-stock refill alerts scheduled at a user-set time in **Profile → Timing** (default `9:00 AM`) via `Native.setRefillSettings`. |
| **Light / Dark Theme** | CSS design tokens (`localStorage`) toggled from **Profile → Appearance** and synced with native status/navigation bars via `Native.setTheme(mode)`. |
| **Voice Input** | Android `SpeechRecognizer` with partial results + `"Listening…"` overlay (`Native.startVoice`), `webkitSpeechRecognition` browser fallback, and `"add …"` voice command parsing. |
| **Agentic AI Assistant** | Bounded Gemini (`gemini-flash-lite-latest` + `gemini-flash-latest` fallback) planner returning structured JSON; **user approval required ("Approve selected") before any add/reminder action**; medicine suggestions are **read-only information with no dosing**. |
| **Web Interface** | Plain HTML/CSS/vanilla JS ES modules (`app/src/main/assets/web/`) also deployable to Firebase Hosting. |
| **Backend + DB** | Firebase Authentication (Email/Password) + Cloud Firestore (`users/{uid}/medicines`, `users/{uid}/doseLogs`). |

## Tech Stack
- **Native Android:** Kotlin, `FragmentActivity`, `WebView` + `WebViewAssetLoader`, `androidx.biometric`, `androidx.work`, `AlarmManager`, `SpeechRecognizer`, `ConnectivityManager`, `firebase-messaging`.
- **Web Layer:** HTML5, CSS3 (design tokens), Vanilla JS ES Modules (no build tools), Canvas 2D chart, Firebase JS SDK v10 CDN.
- **AI:** Gemini REST API (`gemini-flash-lite-latest` / `gemini-flash-latest`).

## Setup Steps
1. **Firebase Project:**
   - Enable **Email/Password** under **Authentication → Sign-in method**.
   - Create **Firestore Database** and deploy rules:
     ```sh
     firebase deploy --only firestore:rules
     ```
2. **Android Config:**
   - Place your `google-services.json` into `app/google-services.json` (git-ignored).
3. **Web & Gemini Config:**
   - Copy `app/src/main/assets/web/js/firebase-config.example.js` to `app/src/main/assets/web/js/firebase-config.js` (git-ignored) and paste your Firebase Web App config and `GEMINI_API_KEY`.
   - > **Production Security Note:** For production deployments, move `GEMINI_API_KEY` behind a Firebase Cloud Function (or backend proxy) so the API key is never shipped in client-side JS.

## How to Run
- **Android:**
  ```sh
  ./gradlew assembleDebug
  adb install -r app/build/outputs/apk/debug/app-debug.apk
  ```
- **Web Hosting (Browser):**
  ```sh
  firebase deploy --only hosting
  ```
  (Or serve `app/src/main/assets/web/` with any static HTTP server.)

## Performance, Scalability, Security
- **Performance:** Lazy-loads `js/chart.js` only on `#/today`, debounces medicine search by `250ms`, and caches `medicines` in memory via Firestore `onSnapshot` listeners.
- **Scalability:** Per-user subcollections (`users/{uid}/medicines`, `users/{uid}/doseLogs`) isolate user data and scale horizontally in Firestore.
- **Security:** `firestore.rules` enforces `request.auth.uid == uid` and denies all other paths; `WebView` disables `allowFileAccess` and `allowContentAccess`, serving local assets exclusively via `WebViewAssetLoader`.
