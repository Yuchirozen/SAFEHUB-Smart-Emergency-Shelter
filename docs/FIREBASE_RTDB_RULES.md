# SAFEHUB — Firebase Realtime Database Security Rules & Architecture

This document defines the security architecture and rules for the SAFEHUB Firebase Realtime Database (`smarthub-c8309-default-rtdb`).

---

## 1. Overview & Telemetry Path

- **Project ID**: `smarthub-c8309`
- **Database URL**: `https://smarthub-c8309-default-rtdb.asia-southeast1.firebasedatabase.app`
- **Device ID**: `SAFEHUB_ESP32_01`
- **Telemetry Node**: `/sensorData/SAFEHUB_ESP32_01`

---

## 2. Currently Deployed & Active Rules

The following rules have been published directly in the Firebase Console under **Realtime Database** &rarr; **Rules**:

```json
{
  "rules": {
    "sensorData": {
      ".read": true,
      "SAFEHUB_ESP32_01": {
        ".write": true
      }
    }
  }
}
```

### Security Properties:
1. **Scope-Limited Writing**: Only `/sensorData/SAFEHUB_ESP32_01` can be written to by the ESP32. Writing to root (`/`) or any other device nodes is blocked.
2. **Safe Reading**: The web frontend (`/sensors` page and Admin Hardware Dashboard) can subscribe and read live sensor streams via Firebase RTDB `onValue` listeners without requiring user authentication overhead during edge operations.
3. **No Root Pollution**: No other paths in the database can be created or modified.

---

## 3. Production Hardened Rules (With Device Authentication)

For final production deployment, edge devices authenticate using Firebase Auth or Database Secrets:

```json
{
  "rules": {
    "sensorData": {
      ".read": "auth != null",
      "SAFEHUB_ESP32_01": {
        ".write": "auth != null && (auth.uid === 'SAFEHUB_ESP32_01' || auth.token.admin === true)",
        ".validate": "newData.hasChildren(['deviceId', 'timestamp', 'flameSensor'])"
      }
    }
  }
}
```
