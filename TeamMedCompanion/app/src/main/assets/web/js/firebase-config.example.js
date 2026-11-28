// Copy this file to firebase-config.js and fill in your Firebase Web App and Gemini keys.
// Leave placeholder values as-is to run in local offline demo mode.
export const firebaseConfig = {
  apiKey: "YOUR_FIREBASE_API_KEY",
  authDomain: "YOUR_PROJECT_ID.firebaseapp.com",
  projectId: "YOUR_PROJECT_ID",
  storageBucket: "YOUR_PROJECT_ID.firebasestorage.app",
  messagingSenderId: "YOUR_MESSAGING_SENDER_ID",
  appId: "YOUR_FIREBASE_APP_ID",
};

// Optional: Gemini API key for the #/assistant tab (move behind a Cloud Function proxy for production).
export const GEMINI_API_KEY = "YOUR_GEMINI_API_KEY";
