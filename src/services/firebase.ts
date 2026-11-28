import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import { getDatabase } from 'firebase/database';

// Safely read env vars in both Vite browser and Node.js environments
const getEnv = (key: string, fallback: string): string => {
  try {
    if (typeof import.meta !== 'undefined' && (import.meta as any).env && (import.meta as any).env[key]) {
      return (import.meta as any).env[key];
    }
  } catch {}
  try {
    if (typeof process !== 'undefined' && process.env && process.env[key]) {
      return process.env[key]!;
    }
  } catch {}
  return fallback;
};

const firebaseConfig = {
  apiKey: getEnv("VITE_FIREBASE_API_KEY", "AIzaSyC1us7eXlX8XIB4p2CeTJURDJn7MP0CAxA"),
  authDomain: getEnv("VITE_FIREBASE_AUTH_DOMAIN", "smarthub-c8309.firebaseapp.com"),
  projectId: getEnv("VITE_FIREBASE_PROJECT_ID", "smarthub-c8309"),
  storageBucket: getEnv("VITE_FIREBASE_STORAGE_BUCKET", "smarthub-c8309.firebasestorage.app"),
  messagingSenderId: getEnv("VITE_FIREBASE_MESSAGING_SENDER_ID", "764172958278"),
  appId: getEnv("VITE_FIREBASE_APP_ID", "1:764172958278:web:9c4dc9d5f3616469046847"),
  measurementId: getEnv("VITE_FIREBASE_MEASUREMENT_ID", "G-5GQN0WR3D6")
};

// Initialize Firebase using existing app instance
const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const db = getFirestore(app);

// Initialize Firebase Realtime Database with the dedicated database URL
export const rtdb = getDatabase(
  app,
  "https://smarthub-c8309-default-rtdb.asia-southeast1.firebasedatabase.app/"
);

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export default app;
