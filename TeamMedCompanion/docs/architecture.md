# MedCompanion Architecture

## System Overview

```mermaid
flowchart LR
  subgraph Native["Native Android Shell (Kotlin)"]
    Bio["BiometricPrompt\n(App Lock)"]
    Alarm["AlarmManager + WorkManager\n(Doses, Snooze, Missed, Refill)"]
    Voice["SpeechRecognizer\n(Voice Input)"]
    Notif["Notification Channels\n(Taken / Snooze / Skip)"]
  end

  Bridge["JavascriptInterface 'Native'\n& window.onNativeLogs / onVoiceResult"]

  subgraph Web["WebView / Browser SPA (app/src/main/assets/web)"]
    Router["Hash Router\n(#/today, #/medicines, #/add, #/assistant, #/profile)"]
    UI["Elderly-Friendly UI\n(18px+ text, 56px+ targets, Canvas chart)"]
    DB["db.js\n(Cache + onSnapshot + Offline Queue)"]
    Agent["agent.js\n(Bounded 2-step Planner)"]
  end

  subgraph Cloud["Cloud Services"]
    Auth["Firebase Auth\n(Email / Password)"]
    FS["Cloud Firestore\n(IndexedDB Persistence)"]
    Gemini["Gemini API\n(gemini-flash-lite-latest)"]
  end

  Native <--> Bridge
  Bridge <--> Web
  DB <--> Auth
  DB <--> FS
  Agent <--> Gemini
```

## Firestore Data Model
All user data is scoped under `users/{uid}` and protected by `firestore.rules`:

- **`users/{uid}`**
  - `email`: `string`
  - `role`: `"patient" | "caregiver"`
  - `createdAt`: `timestamp`
- **`users/{uid}/medicines/{medicineId}`**
  - `name`: `string`
  - `dosage`: `string`
  - `times`: `string[]` (`"HH:mm"`)
  - `notes`: `string`
  - `stockCount`: `number`
  - `refillThreshold`: `number`
  - `active`: `boolean`
- **`users/{uid}/doseLogs/{logId}`**
  - `medicineId`: `string`
  - `scheduledAt`: `string` (`"YYYY-MM-DDTHH:mm"`)
  - `status`: `"taken" | "snoozed" | "missed" | "skipped"`
  - `loggedAt`: `string` (ISO-8601)
