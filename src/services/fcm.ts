// src/services/fcm.ts
// Firebase Cloud Messaging (FCM) Push Notification Token Management
// Secure client-side token registration for registered SAFEHUB users.

import { getMessaging, getToken, onMessage } from 'firebase/messaging';
import { doc, setDoc } from 'firebase/firestore';
import app, { db } from './firebase';

export interface FCMRegistrationResult {
  supported: boolean;
  permission: NotificationPermission;
  token: string | null;
  error?: string;
}

/**
 * Checks browser support for Web Push / Firebase Cloud Messaging
 */
export function isPushNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window && 'serviceWorker' in navigator;
}

/**
 * Requests push notification permission and registers FCM device token for authenticated user.
 * Tokens are securely stored under Firestore 'user_fcm_tokens' associated with user UID.
 */
export async function registerPushNotificationToken(uid: string): Promise<FCMRegistrationResult> {
  if (!isPushNotificationSupported()) {
    return {
      supported: false,
      permission: 'denied',
      token: null,
      error: 'Push notifications are not supported in this browser environment.'
    };
  }

  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      return {
        supported: true,
        permission,
        token: null,
        error: 'Notification permission was not granted by the user.'
      };
    }

    const messaging = getMessaging(app);

    // Retrieve FCM Device Registration Token
    const currentToken = await getToken(messaging, {
      vapidKey: import.meta.env.VITE_FIREBASE_VAPID_KEY || undefined
    });

    if (currentToken) {
      // Store token associated with user securely in Firestore
      const tokenRef = doc(db, 'user_fcm_tokens', `${uid}_${currentToken.slice(-12)}`);
      await setDoc(
        tokenRef,
        {
          uid,
          token: currentToken,
          deviceType: navigator.userAgent.includes('Mobile') ? 'mobile' : 'desktop',
          registeredAt: Date.now(),
          lastActiveAt: Date.now()
        },
        { merge: true }
      );

      return {
        supported: true,
        permission,
        token: currentToken
      };
    } else {
      return {
        supported: true,
        permission,
        token: null,
        error: 'No registration token available. Check FCM configuration.'
      };
    }
  } catch (err: any) {
    return {
      supported: true,
      permission: Notification.permission,
      token: null,
      error: err.message
    };
  }
}

/**
 * Listens for incoming FCM messages while app is in foreground
 */
export function setupForegroundMessageListener(
  onPayload: (payload: any) => void
): (() => void) | null {
  if (!isPushNotificationSupported()) return null;

  try {
    const messaging = getMessaging(app);
    return onMessage(messaging, (payload) => {
      onPayload(payload);
    });
  } catch {
    return null;
  }
}
