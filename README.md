# MedCompanion — MicroLand Hackathon

**Team:** TeamMedCompanion

MedCompanion is an offline-first, elderly-friendly medication companion for Android and the web. It combines clear interfaces, exact medication reminders, local-first data storage, biometric or PIN protection, voice input, adherence insights, and an approval-based Gemini assistant.

The Android app uses a native Kotlin shell with a vanilla JavaScript WebView interface, while the web experience runs as a zero-build static application backed by Firebase.

## Highlights

- **Reliable reminders** — Exact Android `AlarmManager` alerts for every scheduled dose
- **Offline-first use** — Cached medicines and pending dose actions remain available without connectivity
- **Senior-friendly UI** — Large typography, high-contrast themes, and accessible touch targets
- **Caregiver protection** — Optional biometric or device credential lock
- **Voice commands** — Add medicines and interact hands-free with speech recognition
- **AI-assisted entry** — Gemini converts medication details into a structured draft that requires user approval before saving
- **Adherence tracking** — Taken, snoozed, and missed doses feed a simple weekly view
- **Cross-platform access** — Native Android app and Firebase-hosted web interface

## Requirements Covered

| Hackathon requirement | MedCompanion implementation |
| --- | --- |
| Biometric login | `BiometricPrompt` with strong biometrics or device credentials |
| Caregiver lock | Optional PIN/credential protection with a configurable background timeout |
| Offline cache | Firestore persistence, local in-memory data, and queued pending actions |
| Push/local notifications | Exact offline alarms, notification actions, missed-dose checks, and refill reminders |
| Dark/light theme | Persistent CSS themes synchronized with native Android system bars |
| Voice input | Android `SpeechRecognizer` plus browser speech recognition fallback |
| Agentic AI with approval | Two-stage Gemini planning and an explicit “Approve & Save” action |
| Web interface | Plain HTML, CSS, and ES modules deployable to Firebase Hosting |
| Backend and database | Firebase Authentication and per-user Firestore subcollections |

## Key Features

### Medication Management

- Add, edit, search, and remove medicines
- Configure dose names, times, quantities, refill thresholds, and schedules
- Review medicines in an uncluttered, large-text interface

### Reminders and Dose Actions

- Schedule exact daily alarms with Android `AlarmManager`
- Act directly from notifications:
  - **Taken**
  - **Snooze 10 minutes**
  - **Skip**
- Detect doses missed after a configurable grace period
- Receive 9 AM refill alerts for low stock
- Restore alarms after device restart

### Offline Operation

- Cache Firestore data through IndexedDB in the web app
- Store reminder state and pending logs locally on Android
- Continue using the interface while offline
- Synchronize actions when connectivity returns

### Voice and AI

- Dictate medicine details through Android or browser speech recognition
- Parse common voice commands such as “add Aspirin 100 mg twice daily”
- Ask Gemini for a medication-entry plan in structured JSON
- Display the parsed result for review
- Save only after the user explicitly approves

### Adherence and Insights

- Record taken, missed, skipped, and snoozed doses
- View a weekly adherence chart
- Review medication status and refill needs

## Tech Stack

| Layer | Technology |
| --- | --- |
| Android shell | Kotlin, `FragmentActivity`, `WebView`, `WebViewAssetLoader` |
| Android security | `androidx.biometric`, PIN/device credentials |
| Reminders | `AlarmManager`, Android WorkManager |
| Voice | `SpeechRecognizer` |
| Web interface | HTML5, CSS3, Vanilla JavaScript ES modules |
| Authentication | Firebase Authentication — Email/Password |
| Database | Cloud Firestore |
| Hosting | Firebase Hosting |
| AI | Gemini REST API |
| Charting | Canvas 2D |

No web build step or frontend framework is required.

## Repository Structure

```text
medcompanion-microland-hackathon/
├── README.md                     # This project overview
└── TeamMedCompanion/             # Android and web application
    ├── app/
    │   ├── src/main/java/        # Kotlin native implementation
    │   └── src/main/assets/web/  # HTML, CSS, and JavaScript interface
    ├── docs/                     # Additional project documentation
    ├── firestore.rules           # Firestore authorization rules
    ├── firebase.json             # Firebase Hosting configuration
    ├── build.gradle.kts          # Project Gradle configuration
    └── gradlew                   # Gradle wrapper
```

## Getting Started

### Prerequisites

- Android Studio or a compatible JDK/Android SDK
- Android device or emulator running a supported Android version
- A Firebase project
- Node.js and Firebase CLI for web hosting
- A Gemini API key for AI-assisted entry

### 1. Clone the Repository

```bash
git clone https://github.com/adityaryan29/medcompanion-microland-hackathon.git
cd medcompanion-microland-hackathon/TeamMedCompanion
```

### 2. Configure Firebase Authentication

1. Create or select a Firebase project.
2. Open **Authentication → Sign-in method**.
3. Enable **Email/Password**.
4. Create a Firestore database.

### 3. Configure Android

Download `google-services.json` from the Firebase project settings and place it at:

```text
TeamMedCompanion/app/google-services.json
```

This file is intentionally ignored by Git and must not be committed.

### 4. Configure the Web Interface

Copy the example configuration:

```bash
cp app/src/main/assets/web/js/firebase-config.example.js \
   app/src/main/assets/web/js/firebase-config.js
```

Then add your Firebase Web App configuration and Gemini API key to `firebase-config.js`.

> **Security note:** A client-shipped API key is suitable for a hackathon demo only. Before production use, move Gemini requests behind a Firebase Cloud Function or authenticated backend proxy and never expose a privileged key in the Android or web bundle.

### 5. Deploy Firestore Rules

```bash
firebase login
firebase deploy --only firestore:rules
```

## Running MedCompanion

### Android

From `TeamMedCompanion/`:

```bash
./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

Alternatively, open `TeamMedCompanion/` in Android Studio and run the `app` configuration on a physical device or emulator.

### Web with Firebase Hosting

From `TeamMedCompanion/`:

```bash
firebase deploy --only hosting
```

### Web with a Local Static Server

The app can also be served without Firebase Hosting:

```bash
cd app/src/main/assets/web
python3 -m http.server 8080
```

Open `http://localhost:8080` in a browser.

## App Usage

1. Create an account or sign in.
2. Add medicines manually or by voice.
3. Review AI-generated medication details before approval if using Gemini assistance.
4. Set dose times and medicine quantities.
5. Enable caregiver lock or configure the background timeout.
6. Mark doses as taken, skipped, or snoozed from the app or notification.
7. Review weekly adherence and refill status.

## Data Model

MedCompanion separates data by authenticated user:

```text
users/{uid}/medicines/{medicineId}
users/{uid}/doseLogs/{logId}
```

Firestore rules require the authenticated user ID to match the `uid` in the data path. All other paths are denied.

## Architecture

```text
┌─────────────────────────┐
│ Android UI / Web UI     │
│ HTML, CSS, JavaScript   │
└────────────┬────────────┘
             │ WebView bridge or browser APIs
┌────────────▼────────────┐
│ Kotlin Native Services  │
│ Biometrics · Alarms     │
│ Speech · WorkManager    │
└────────────┬────────────┘
             │
┌────────────▼────────────┐
│ Firebase                │
│ Auth · Firestore · Hosting│
└─────────────────────────┘
```

The web layer remains usable without a build pipeline, while the native Android bridge supplies platform capabilities that browsers cannot provide reliably.

## Accessibility and Senior-Friendly Design

- Minimum 18sp/18px text throughout core interfaces
- Large 56dp/56px touch targets
- High-contrast light and dark themes
- Minimal navigation and clear screen hierarchy
- Direct, descriptive labels for medication actions
- Voice entry for users who prefer speaking over typing

## Security and Privacy

- Firebase authentication protects account access
- Firestore rules enforce ownership by authenticated user
- Android assets are served through `WebViewAssetLoader` with file/content access disabled
- Caregiver lock can require strong biometrics or a device credential
- Sensitive configuration files are excluded from Git
- AI entries require explicit review and approval before data is written
- API keys and credentials should never be committed to the repository

## Performance and Reliability

- Lazy-loads the chart module only where needed
- Debounces medicine search
- Caches medicines in memory and Firestore
- Uses exact alarms and missed-dose workers for dependable scheduling
- Queues offline actions and logs for later synchronization

## Troubleshooting

### Firebase data is not loading

- Confirm Email/Password authentication is enabled
- Verify `google-services.json` is in `app/`
- Confirm `firebase-config.js` contains the correct Web App configuration
- Check that Firestore rules have been deployed

### Android reminders do not fire

- Verify exact-alarm and notification permissions
- Disable battery optimization for MedCompanion if your device restricts alarms
- Confirm the medicine schedule was saved successfully
- Restart the app and reinstall alarms after a reboot

### Gemini cannot process a request

- Verify the Gemini API key
- Confirm network connectivity
- Check the API/model availability
- Remember that no generated draft is saved until explicit approval

## Testing

```bash
cd TeamMedCompanion
./gradlew test
./gradlew connectedAndroidTest
```

Use a physical Android device for biometric authentication and exact-alarm testing because emulator behavior can differ from production hardware.

## Production Considerations

- Store Gemini credentials server-side behind an authenticated proxy
- Add Firebase App Check and stronger abuse controls
- Review and expand Firestore rules for new collections and fields
- Add automated integration and accessibility tests
- Add a privacy policy and data-retention process before handling real patient data
- MedCompanion is an assistive tool, not a replacement for professional medical advice

## Additional Documentation

- [Application README](TeamMedCompanion/README.md)
- [Project rules](TeamMedCompanion/RULES.md)

## License

A license has not yet been specified for this repository. Add a `LICENSE` file before redistributing or using the project in a public production environment.
