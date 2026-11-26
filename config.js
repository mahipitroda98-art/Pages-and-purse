// ============================================================
//  Chapters — your settings. This is the only file you edit.
// ============================================================

// 1) Your Gmail address. Only this account can use the app.
export const ALLOWED_EMAIL = "YOUR_EMAIL@gmail.com";

// 2) Paste your Firebase web config here (Firebase console →
//    Project settings → Your apps → Web app → "SDK setup and configuration").
export const firebaseConfig = {
  apiKey: "PASTE_HERE",
  authDomain: "PASTE_HERE",
  projectId: "PASTE_HERE",
  storageBucket: "PASTE_HERE",
  messagingSenderId: "PASTE_HERE",
  appId: "PASTE_HERE",
};

// 3) Currency symbol shown in the app.
export const CURRENCY = "₹";

// 4) Secret for SMS auto-capture (iPhone Shortcuts). Must match firestore.rules.
//    Keep it private. You can change it, but change it in both files.
export const SMS_SECRET = "VM0HaEVzuOE02dMEJTKl824Lcjp4";
