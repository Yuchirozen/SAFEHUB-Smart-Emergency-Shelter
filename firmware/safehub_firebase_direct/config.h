#ifndef SAFEHUB_CONFIG_H
#define SAFEHUB_CONFIG_H

// ============================================================
// WIFI CONFIGURATION (Replace with your local Wi-Fi credentials)
// ============================================================
#define WIFI_SSID       "YOUR_WIFI_SSID"
#define WIFI_PASSWORD   "YOUR_WIFI_PASSWORD"
#define WIFI_TIMEOUT_MS 20000

// ============================================================
// FIREBASE CONFIGURATION
// ============================================================
#define FIREBASE_RTDB_URL \
  "https://smarthub-c8309-default-rtdb.asia-southeast1.firebasedatabase.app"

#define FIREBASE_RTDB_PATH \
  "/sensorData/SAFEHUB_ESP32_01.json"

#define FIREBASE_ENTRANCE_PATH \
  "/shelterEvents/entrance/arrival.json"

#define FIREBASE_GATE_EVENT_PATH \
  "/shelterEvents/gate/latest.json"

#define FIREBASE_AUTH_KEY ""

// ============================================================
// DEVICE CONFIGURATION
// ============================================================
#define DEVICE_ID  "SAFEHUB_ESP32_01"
#define SHELTER_ID "shelter_central_high"

// ============================================================
// SENSOR FEATURE FLAGS
// Use numeric 1 or 0 ONLY
// ============================================================
#define ENABLE_DHT11          1
#define ENABLE_FLAME          1
#define ENABLE_FLAME_ANALOG   0
#define ENABLE_IR1            1
#define ENABLE_IR2            1
#define ENABLE_BUZZER         1

// ============================================================
// PIN CONFIGURATION
// ============================================================
#define PIN_FLAME_DO     21
#define PIN_FLAME_AO     35

#define PIN_DHT          4
#define DHTTYPE          DHT11

#define PIN_IR1          33
#define PIN_IR2          27

#define PIN_BUZZER      13
#define PIN_STATUS_LED   2

// ============================================================
// SENSOR POLARITY CONFIGURATION
// Active-LOW (1): Pin is pulled to GND (LOW / 0) on detection/activation.
// Active-HIGH (0): Pin is driven to VCC (HIGH / 1) on detection/activation.
// ============================================================

// Flame sensor digital output (GPIO 21):
// 1 = Active-LOW (LM393 DO goes LOW when flame is detected)
// 0 = Active-HIGH (DO goes HIGH when flame is detected)
#define FLAME_ACTIVE_LOW     1

// Entrance IR sensor (GPIO 33):
// 1 = Active-LOW (Sensor DO goes LOW when person/obstacle detected)
// 0 = Active-HIGH (Sensor DO goes HIGH when person/obstacle detected)
#define IR1_ACTIVE_LOW       1

// Exit IR sensor (GPIO 27):
// 1 = Active-LOW (Sensor DO goes LOW when person/obstacle detected)
// 0 = Active-HIGH (Sensor DO goes HIGH when person/obstacle detected)
#define IR2_ACTIVE_LOW       1

// Backwards-compatibility alias for legacy code
#define IR_ACTIVE_LOW        IR1_ACTIVE_LOW

#define FLAME_ANALOG_THRESH 1800

// ============================================================
// BUZZER POLARITY & TIMING
// BUZZER_ACTIVE_LOW:
//   0 = Active-HIGH (Sounds on HIGH/3.3V, silent on LOW/GND) - Default for direct piezo / NPN driver
//   1 = Active-LOW  (Sounds on LOW/GND, silent on HIGH/3.3V) - Set to 1 if using an active-LOW PNP module
// ============================================================
#define BUZZER_ACTIVE_LOW    0

// Duration of short alert beep for IR entry/exit (milliseconds)
#define BUZZER_IR_BEEP_MS    180

// Lockout duration after detection before re-trigger is permitted (milliseconds)
#define ENTRANCE_DEBOUNCE_MS 3000
#define EXIT_DEBOUNCE_MS     3000

// Real-time serial monitor reporting interval (milliseconds)
#define DIAGNOSTIC_INTERVAL_MS 1000

// ============================================================
// TIMING
// ============================================================
#define UPLOAD_INTERVAL_MS   5000
#define WIFI_RETRY_MS        10000

#endif
