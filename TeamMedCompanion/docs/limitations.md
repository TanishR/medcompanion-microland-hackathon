# Known Limitations & Next Steps

1. **Client-Side Gemini API Key:**
   - Currently `GEMINI_API_KEY` is read in `app/src/main/assets/web/js/firebase-config.js` for hackathon simplicity.
   - **Next Step:** Proxy Gemini requests through a Firebase Cloud Function (`httpsCallable` or authenticated HTTPS endpoint) so the key is never exposed to clients.

2. **Caregiver Push Notifications:**
   - `firebase-messaging` is integrated in the Android app, but automated caregiver push alerts on missed doses require a server-side trigger (e.g., Cloud Function on `doseLogs` writes).
   - **Next Step:** Add a Firestore `onWrite` Cloud Function to send FCM notifications to linked caregiver devices.

3. **Drug Interaction Database:**
   - The AI assistant provides general precautions and always directs users to *"Ask your doctor or pharmacist"*, rather than querying a certified clinical drug-interaction database.
   - **Next Step:** Integrate a vetted clinical API (e.g., RxNorm / OpenFDA) for deterministic interaction checks.

4. **Multi-Account Caregiver Linking:**
   - Users can select `patient` or `caregiver` roles in their profile, but cross-UID caregiver-to-patient pairing is not yet implemented in `firestore.rules`.
   - **Next Step:** Add an invite-code pairing flow and update `firestore.rules` to grant read access to paired caregivers.
