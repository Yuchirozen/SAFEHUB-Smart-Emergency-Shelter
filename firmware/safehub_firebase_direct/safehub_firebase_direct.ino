/*
 * ============================================================
 * SAFEHUB ESP32 EDGE CONTROLLER
 * Multi-Sensor Firebase RTDB Firmware
 * ============================================================
 *
 * Board: ESP32 Dev Module (DevKit V1)
 *
 * Hardware Pinout:
 *   Flame DO : GPIO 21 (Input, active fire detection)
 *   Flame AO : GPIO 35 (Optional analog reading)
 *   DHT11    : GPIO 4  (Temperature & humidity)
 *   IR Entry : GPIO 33 (Entrance motion / gate detection)
 *   IR Exit  : GPIO 27 (Exit motion / occupancy reduction)
 *   Buzzer   : GPIO 13 (Multi-priority acoustic alert)
 *   LED      : GPIO 2  (Wi-Fi heartbeat indicator)
 *
 * Firebase:
 *   smarthub-c8309
 *
 * Device:
 *   SAFEHUB_ESP32_01
 * ============================================================
 */

#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <time.h>
#include <ArduinoJson.h>
#include <math.h>

#include "config.h"

// ============================================================
// CONDITIONAL DHT SUPPORT
// ============================================================
#if ENABLE_DHT11
#include <DHT.h>
DHT dht(PIN_DHT, DHTTYPE);
#endif

// ============================================================
// GLOBAL STATE & TIMERS
// ============================================================
WiFiClientSecure secureClient;

unsigned long lastUploadTime = 0;
unsigned long lastWifiRetryTime = 0;
unsigned long lastDiagPrintTime = 0;

bool ntpSynced = false;
bool currentFlameDetected = false;

// Raw GPIO readings (updated every loop)
int rawEntrancePin = HIGH;
int rawExitPin     = HIGH;
int rawFlamePin    = HIGH;

// Interpreted sensor states
bool ir1CurrentDetected = false;
bool ir2CurrentDetected = false;

// Edge-detection latching: prevents continuous re-triggering while a person stands in front
bool ir1PersonLatched = false;
bool ir2PersonLatched = false;

unsigned long lastEntranceTriggerTime = 0;
unsigned long lastExitTriggerTime     = 0;

// Non-blocking Buzzer State
bool isBuzzerSounding = false;
const char* buzzerActiveReason = "IDLE";
unsigned long buzzerBeepEndTime = 0;
bool buzzerBeepActive = false;

// Non-blocking Firebase gate event queuing (Entrance GPIO 33 + Exit GPIO 27)
bool pendingArrivalFirebaseEvent = false;
uint64_t pendingArrivalTimestamp = 0;
bool pendingExitFirebaseEvent = false;
uint64_t pendingExitTimestamp = 0;
int shelterOccupancy = 0;

// ============================================================
// FUNCTION DECLARATIONS
// ============================================================
void connectWiFi();
void maintainWiFi();
void initNTP();
uint64_t getCurrentEpochMs();

void setBuzzerHardware(bool soundOn);
void triggerBuzzerBeep(unsigned long durationMs = BUZZER_IR_BEEP_MS, const char* reason = "IR BEEP");
void updateBuzzer(bool flameAlarm);

void monitorFlame();
void monitorEntranceArrival();
void monitorExitMovement();
void processPendingArrivalEvent();
void triggerEntranceArrivalEvent(uint64_t eventTimestamp);
void triggerGateEventToFirebase(const char* eventType, const char* state, const char* sensor, int pin, uint64_t eventTimestamp);
void sendTelemetryToFirebase();

bool readFlameDigital();
bool readFlameAnalog();

void printSerialDiagnostics();
void updateStatusLED();

// ============================================================
// SETUP
// ============================================================
void setup() {
  Serial.begin(115200);
  delay(1000);

  Serial.println();
  Serial.println(F("================================================================================"));
  Serial.println(F(" SAFEHUB ESP32 EDGE CONTROLLER — FIRMWARE"));
  Serial.println(F(" File: firmware/safehub_firebase_direct/safehub_firebase_direct.ino"));
  Serial.println(F(" Device ID: SAFEHUB_ESP32_01"));
  Serial.println(F("================================================================================"));

  // ----------------------------------------------------------
  // 1. BUZZER HARDWARE INITIALIZATION
  // Guarantee buzzer is 100% SILENT at startup, Wi-Fi, and Firebase init
  // ----------------------------------------------------------
  pinMode(PIN_BUZZER, OUTPUT);
  setBuzzerHardware(false);

  Serial.printf(
    "[INIT] Buzzer on GPIO %d -> SILENT | Active-LOW Polarity: %d (%s)\n",
    PIN_BUZZER,
    BUZZER_ACTIVE_LOW,
    BUZZER_ACTIVE_LOW ? "0V/LOW sounds, 3.3V/HIGH silent" : "3.3V/HIGH sounds, 0V/LOW silent"
  );

  // ----------------------------------------------------------
  // 2. STATUS LED
  // ----------------------------------------------------------
  pinMode(PIN_STATUS_LED, OUTPUT);
  digitalWrite(PIN_STATUS_LED, LOW);

  // ----------------------------------------------------------
  // 3. FLAME SENSOR INITIALIZATION (GPIO 21)
  // ----------------------------------------------------------
#if ENABLE_FLAME
  pinMode(PIN_FLAME_DO, INPUT_PULLUP);
#if ENABLE_FLAME_ANALOG
  pinMode(PIN_FLAME_AO, INPUT);
#endif
  rawFlamePin = digitalRead(PIN_FLAME_DO);
  bool initialFlame = (FLAME_ACTIVE_LOW) ? (rawFlamePin == LOW) : (rawFlamePin == HIGH);
  Serial.printf(
    "[INIT] Flame Sensor on GPIO %d -> Raw Pin: %s (%d) | Interpreted: %s | Active-LOW: %d\n",
    PIN_FLAME_DO,
    rawFlamePin == HIGH ? "HIGH" : "LOW",
    rawFlamePin,
    initialFlame ? "FLAME DETECTED (CHECK POLARITY IF NO FIRE)" : "SAFE (NO FLAME)",
    FLAME_ACTIVE_LOW
  );
  if (initialFlame) {
    Serial.println(F("[WARNING] Flame sensor reads ALARM at power-on."));
    Serial.println(F("          If no fire is present, flip FLAME_ACTIVE_LOW to 0 in config.h!"));
  }
#else
  Serial.println(F("[INIT] Flame sensor disabled"));
#endif

  // ----------------------------------------------------------
  // 4. DHT11 INITIALIZATION (GPIO 4)
  // ----------------------------------------------------------
#if ENABLE_DHT11
  dht.begin();
  Serial.println(F("[INIT] DHT11 temperature & humidity enabled on GPIO 4"));
#else
  Serial.println(F("[INIT] DHT11 disabled"));
#endif

  // ----------------------------------------------------------
  // 5. ENTRANCE IR SENSOR 1 INITIALIZATION (GPIO 33)
  // ----------------------------------------------------------
#if ENABLE_IR1
  pinMode(PIN_IR1, INPUT_PULLUP);
  rawEntrancePin = digitalRead(PIN_IR1);
  ir1CurrentDetected = (IR1_ACTIVE_LOW) ? (rawEntrancePin == LOW) : (rawEntrancePin == HIGH);
  Serial.printf(
    "[INIT] Entrance IR1 on GPIO %d -> Raw Pin: %s (%d) | Interpreted: %s | Active-LOW: %d\n",
    PIN_IR1,
    rawEntrancePin == HIGH ? "HIGH" : "LOW",
    rawEntrancePin,
    ir1CurrentDetected ? "DETECTED" : "CLEAR",
    IR1_ACTIVE_LOW
  );
#else
  Serial.println(F("[INIT] Entrance IR1 disabled"));
#endif

  // ----------------------------------------------------------
  // 6. EXIT IR SENSOR 2 INITIALIZATION (GPIO 27)
  // ----------------------------------------------------------
#if ENABLE_IR2
  pinMode(PIN_IR2, INPUT_PULLUP);
  rawExitPin = digitalRead(PIN_IR2);
  ir2CurrentDetected = (IR2_ACTIVE_LOW) ? (rawExitPin == LOW) : (rawExitPin == HIGH);
  Serial.printf(
    "[INIT] Exit IR2 on GPIO %d -> Raw Pin: %s (%d) | Interpreted: %s | Active-LOW: %d\n",
    PIN_IR2,
    rawExitPin == HIGH ? "HIGH" : "LOW",
    rawExitPin,
    ir2CurrentDetected ? "DETECTED" : "CLEAR",
    IR2_ACTIVE_LOW
  );
#else
  Serial.println(F("[INIT] Exit IR2 disabled"));
#endif

  // ----------------------------------------------------------
  // 7. NETWORK INITIALIZATION (Wi-Fi & NTP)
  // ----------------------------------------------------------
  WiFi.mode(WIFI_STA);
  secureClient.setInsecure(); // Direct RTDB HTTPS prototype mode

  connectWiFi();

  if (WiFi.status() == WL_CONNECTED) {
    initNTP();
  }

  // Final check: confirm buzzer is completely silent before entering main loop
  setBuzzerHardware(false);
  Serial.println(F("================================================================================"));
  Serial.println(F("[INIT] Setup completed successfully. Continuous sensor monitoring active."));
  Serial.println(F("================================================================================"));
  Serial.println();
}

// ============================================================
// MAIN LOOP — CONTINUOUS NON-BLOCKING EXECUTION
// ============================================================
void loop() {
  // 1. Maintain Wi-Fi connection
  maintainWiFi();

  // 2. Sensor monitoring
  monitorFlame();
  monitorEntranceArrival();
  monitorExitMovement();

  // 3. Process queued Firebase arrival events (after short beep finishes)
  processPendingArrivalEvent();

  // 4. Update multi-priority buzzer controller
  updateBuzzer(currentFlameDetected);

  // 5. Update Status LED Heartbeat
  updateStatusLED();

  // 6. Periodic Real-Time Serial Monitor Diagnostics (every 1000ms)
  printSerialDiagnostics();

  // 7. Periodic Firebase Telemetry Upload (every 5000ms)
  if (millis() - lastUploadTime >= UPLOAD_INTERVAL_MS) {
    lastUploadTime = millis();
    if (WiFi.status() == WL_CONNECTED) {
      sendTelemetryToFirebase();
    } else {
      Serial.println(F("[FIREBASE] Wi-Fi unavailable. Periodic upload deferred."));
    }
  }

  // Non-blocking loop pacing (5ms yield)
  delay(5);
}

// ============================================================
// BUZZER CONTROLLER (MULTI-PRIORITY & POLARITY-AWARE)
// ============================================================

void setBuzzerHardware(bool soundOn) {
#if ENABLE_BUZZER
  isBuzzerSounding = soundOn;
  // If active-LOW: LOW drives buzzer ON, HIGH drives buzzer OFF
  // If active-HIGH: HIGH drives buzzer ON, LOW drives buzzer OFF
  bool pinState = BUZZER_ACTIVE_LOW ? !soundOn : soundOn;
  digitalWrite(PIN_BUZZER, pinState ? HIGH : LOW);
#else
  isBuzzerSounding = false;
  digitalWrite(PIN_BUZZER, BUZZER_ACTIVE_LOW ? HIGH : LOW);
#endif
}

void triggerBuzzerBeep(unsigned long durationMs, const char* reason) {
#if ENABLE_BUZZER
  // Only trigger short IR notification beep if flame emergency alarm is not active.
  // Fire alarm has absolute priority over entrance/exit notification beeps.
  if (!currentFlameDetected) {
    buzzerBeepActive = true;
    buzzerBeepEndTime = millis() + durationMs;
    buzzerActiveReason = reason;
    setBuzzerHardware(true);
  }
#endif
}

void updateBuzzer(bool flameAlarm) {
#if ENABLE_BUZZER
  // PRIORITY 1: Flame Emergency Alarm (Continuous sound while fire condition remains active)
  if (flameAlarm) {
    buzzerBeepActive = false; // Immediately override and cancel any IR notification beep
    buzzerActiveReason = "FLAME ALARM (GPIO 21)";
    setBuzzerHardware(true);
    return;
  }

  // PRIORITY 2: Temporary IR Transit Alert Beep (Non-blocking timing via millis)
  if (buzzerBeepActive) {
    if (millis() < buzzerBeepEndTime) {
      setBuzzerHardware(true);
      return;
    } else {
      // Beep duration has completed: return buzzer to OFF immediately
      buzzerBeepActive = false;
      buzzerActiveReason = "IDLE";
      setBuzzerHardware(false);
      return;
    }
  }

  // PRIORITY 3: Normal / Idle State (Buzzer completely SILENT)
  buzzerActiveReason = "IDLE";
  setBuzzerHardware(false);
#else
  buzzerActiveReason = "DISABLED";
  setBuzzerHardware(false);
#endif
}

// ============================================================
// FLAME SENSOR MONITORING (GPIO 21)
// ============================================================

bool readFlameDigital() {
#if ENABLE_FLAME
  rawFlamePin = digitalRead(PIN_FLAME_DO);
  return (FLAME_ACTIVE_LOW) ? (rawFlamePin == LOW) : (rawFlamePin == HIGH);
#else
  rawFlamePin = -1;
  return false;
#endif
}

bool readFlameAnalog() {
#if ENABLE_FLAME && ENABLE_FLAME_ANALOG
  int analogValue = analogRead(PIN_FLAME_AO);
  if (analogValue < FLAME_ANALOG_THRESH && analogValue > 30) {
    return true;
  }
  return false;
#else
  return false;
#endif
}

void monitorFlame() {
#if ENABLE_FLAME
  bool digitalDetection = readFlameDigital();
  bool analogDetection  = readFlameAnalog();
  bool prevFlameState   = currentFlameDetected;

  currentFlameDetected = digitalDetection || analogDetection;

  // Immediate state change announcements
  if (currentFlameDetected && !prevFlameState) {
    Serial.println(F("\n!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!"));
    Serial.println(F(">>> [ALARM] FLAME DETECTED ON GPIO 21! Continuous buzzer activated."));
    Serial.println(F("!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!\n"));
  } else if (!currentFlameDetected && prevFlameState) {
    Serial.println(F("\n>>> [ALARM CLEARED] Flame condition cleared on GPIO 21. Buzzer returned to SILENT.\n"));
  }
#else
  currentFlameDetected = false;
#endif
}

// ============================================================
// ENTRANCE IR SENSOR 1 MONITORING (GPIO 33)
// Edge-Detection & Anti-Repeat Latching
// ============================================================

void monitorEntranceArrival() {
#if ENABLE_IR1
  rawEntrancePin = digitalRead(PIN_IR1);
  ir1CurrentDetected = (IR1_ACTIVE_LOW) ? (rawEntrancePin == LOW) : (rawEntrancePin == HIGH);

  if (ir1CurrentDetected) {
    // Edge-detection: Only trigger if the person was NOT already latched in front of the sensor
    if (!ir1PersonLatched) {
      unsigned long now = millis();
      // Debounce lockout check
      if (now - lastEntranceTriggerTime >= ENTRANCE_DEBOUNCE_MS || lastEntranceTriggerTime == 0) {
        lastEntranceTriggerTime = now;
        ir1PersonLatched = true; // Latch so no repeated triggers occur while person stands in front

        Serial.println(F("\n----------------------------------------------------------------"));
        Serial.println(F(">>> [EVENT] ENTRANCE IR1 (GPIO 33): PERSON APPROACH DETECTED!"));
        Serial.println(F(">>> [BUZZER] Triggering single 180ms alert beep..."));

        // Update local shelter occupancy count
        shelterOccupancy++;

        // Sound short alert beep
        triggerBuzzerBeep(BUZZER_IR_BEEP_MS, "ENTRANCE IR BEEP");

        // Queue Firebase event to send cleanly without blocking the buzzer beep
        pendingArrivalFirebaseEvent = true;
        pendingArrivalTimestamp = getCurrentEpochMs();
        Serial.printf(">>> [OCCUPANCY] Shelter %s count incremented -> %d\n", SHELTER_ID, shelterOccupancy);
        Serial.println(F(">>> [FIREBASE] Arrival event queued for immediate transmission."));
        Serial.println(F("----------------------------------------------------------------\n"));
      }
    }
  } else {
    // When person clears the beam, unlatch so the next person can be detected
    if (ir1PersonLatched) {
      ir1PersonLatched = false;
      Serial.println(F(">>> [ENTRANCE] GPIO 33 beam cleared. Ready for next arriving visitor."));
    }
  }
#endif
}

// ============================================================
// EXIT IR SENSOR 2 MONITORING (GPIO 27)
// Edge-Detection & Anti-Repeat Latching
// ============================================================

void monitorExitMovement() {
#if ENABLE_IR2
  rawExitPin = digitalRead(PIN_IR2);
  ir2CurrentDetected = (IR2_ACTIVE_LOW) ? (rawExitPin == LOW) : (rawExitPin == HIGH);

  if (ir2CurrentDetected) {
    // Edge-detection: Only trigger if person was NOT already latched
    if (!ir2PersonLatched) {
      unsigned long now = millis();
      if (now - lastExitTriggerTime >= EXIT_DEBOUNCE_MS || lastExitTriggerTime == 0) {
        lastExitTriggerTime = now;
        ir2PersonLatched = true; // Latch so no repeated triggers occur while standing in front

        // Update local shelter occupancy count (clamped >= 0)
        if (shelterOccupancy > 0) shelterOccupancy--;

        Serial.println(F("\n----------------------------------------------------------------"));
        Serial.println(F(">>> [EVENT] EXIT IR2 (GPIO 27): PERSON EXIT DETECTED!"));
        Serial.println(F(">>> [BUZZER] Triggering single 180ms alert beep..."));

        triggerBuzzerBeep(BUZZER_IR_BEEP_MS, "EXIT IR BEEP");

        // Queue Firebase exit event to send cleanly without blocking the buzzer beep
        pendingExitFirebaseEvent = true;
        pendingExitTimestamp = getCurrentEpochMs();
        Serial.printf(">>> [OCCUPANCY] Shelter %s count decremented -> %d\n", SHELTER_ID, shelterOccupancy);
        Serial.println(F(">>> [FIREBASE] Exit event queued for immediate transmission."));
        Serial.println(F("----------------------------------------------------------------\n"));
      }
    }
  } else {
    // When person clears the exit beam, unlatch
    if (ir2PersonLatched) {
      ir2PersonLatched = false;
      Serial.println(F(">>> [EXIT] GPIO 27 beam cleared. Ready for next exiting visitor."));
    }
  }
#endif
}

// ============================================================
// NON-BLOCKING FIREBASE ARRIVAL DISPATCHER
// Dispatches after buzzer beep turns off so network latency never holds buzzer ON
// ============================================================

void processPendingArrivalEvent() {
  if (!pendingArrivalFirebaseEvent && !pendingExitFirebaseEvent) return;

  // Wait until the 180ms buzzer beep has finished turning off
  if (buzzerBeepActive && millis() < buzzerBeepEndTime) {
    return; // Wait for the short beep to finish
  }

  // Ensure buzzer hardware is OFF and beep state cleared before initiating network I/O
  if (!currentFlameDetected) {
    buzzerBeepActive = false;
    buzzerActiveReason = "IDLE";
    setBuzzerHardware(false);
  }

  if (pendingArrivalFirebaseEvent) {
    pendingArrivalFirebaseEvent = false;
    Serial.println(F(">>> [FIREBASE] Transmitting ENTERED event to RTDB..."));
    triggerEntranceArrivalEvent(pendingArrivalTimestamp);
    triggerGateEventToFirebase("ENTERED", "APPROACHING", "IR1_ENTRY", PIN_IR1, pendingArrivalTimestamp);
  }

  if (pendingExitFirebaseEvent) {
    pendingExitFirebaseEvent = false;
    Serial.println(F(">>> [FIREBASE] Transmitting EXITED event to RTDB..."));
    triggerGateEventToFirebase("EXITED", "EXITING", "IR2_EXIT", PIN_IR2, pendingExitTimestamp);
  }
}

void triggerGateEventToFirebase(const char* eventType, const char* state, const char* sensor, int pin, uint64_t eventTimestamp) {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.printf("[GATE] Cannot send %s event: Wi-Fi not connected\n", eventType);
    return;
  }

  StaticJsonDocument<320> doc;
  char eventId[48];
  uint64_t ts = eventTimestamp > 0 ? eventTimestamp : (uint64_t)millis();
  const char* prefix = (strcmp(eventType, "EXITED") == 0) ? "exit" : "arr";
  snprintf(eventId, sizeof(eventId), "%s_%llu", prefix, ts);

  doc["eventId"]   = eventId;
  doc["deviceId"]  = DEVICE_ID;
  doc["shelterId"] = SHELTER_ID;
  doc["eventType"] = eventType;
  doc["timestamp"] = ts;
  doc["state"]     = state;
  doc["sensor"]    = sensor;
  doc["pin"]       = pin;
  doc["occupancy"] = shelterOccupancy;

  String jsonPayload;
  serializeJson(doc, jsonPayload);

  String url = String(FIREBASE_RTDB_URL) + String(FIREBASE_GATE_EVENT_PATH);
  if (strlen(FIREBASE_AUTH_KEY) > 0) {
    url += "?auth=";
    url += FIREBASE_AUTH_KEY;
  }

  HTTPClient http;
  http.setTimeout(4000);

  if (!http.begin(secureClient, url)) {
    Serial.println(F("[GATE ERROR] HTTP begin failed"));
    return;
  }

  http.addHeader("Content-Type", "application/json");
  int httpCode = http.PUT(jsonPayload);

  if (httpCode == 200) {
    Serial.printf("[FIREBASE] Gate %s event %s written to RTDB successfully (HTTP 200)\n", eventType, eventId);
  } else {
    Serial.printf("[FIREBASE ERROR] HTTP %d sending gate %s event\n", httpCode, eventType);
  }

  http.end();
}

void triggerEntranceArrivalEvent(uint64_t eventTimestamp) {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println(F("[ENTRANCE] Cannot send arrival event: Wi-Fi not connected"));
    return;
  }

  StaticJsonDocument<256> doc;
  char eventId[48];
  uint64_t ts = eventTimestamp > 0 ? eventTimestamp : (uint64_t)millis();
  snprintf(eventId, sizeof(eventId), "arr_%llu", ts);

  doc["eventId"]   = eventId;
  doc["deviceId"]  = DEVICE_ID;
  doc["shelterId"] = SHELTER_ID;
  doc["eventType"] = "ENTERED";
  doc["timestamp"] = ts;
  doc["state"]     = "APPROACHING";
  doc["sensor"]    = "IR1_ENTRY";
  doc["occupancy"] = shelterOccupancy;

  String jsonPayload;
  serializeJson(doc, jsonPayload);

  String url = String(FIREBASE_RTDB_URL) + String(FIREBASE_ENTRANCE_PATH);
  if (strlen(FIREBASE_AUTH_KEY) > 0) {
    url += "?auth=";
    url += FIREBASE_AUTH_KEY;
  }

  HTTPClient http;
  http.setTimeout(4000);

  if (!http.begin(secureClient, url)) {
    Serial.println(F("[ENTRANCE ERROR] HTTP begin failed"));
    return;
  }

  http.addHeader("Content-Type", "application/json");
  int httpCode = http.PATCH(jsonPayload);

  if (httpCode == 200) {
    Serial.printf("[FIREBASE] Arrival event %s written to RTDB successfully (HTTP 200)\n", eventId);
  } else {
    Serial.printf("[FIREBASE ERROR] HTTP %d sending arrival event\n", httpCode);
  }

  http.end();
}

// ============================================================
// REAL-TIME SERIAL DIAGNOSTICS (PRINTED EVERY 1000ms)
// ============================================================

void printSerialDiagnostics() {
  unsigned long now = millis();
  if (now - lastDiagPrintTime < DIAGNOSTIC_INTERVAL_MS) return;
  lastDiagPrintTime = now;

  Serial.println(F("--------------------------------------------------------------------------------"));
  Serial.printf("[DIAG] Raw Inputs:  IR1(GPIO 33)=%s | IR2(GPIO 27)=%s | Flame(GPIO 21)=%s\n",
                rawEntrancePin == HIGH ? "HIGH" : "LOW ",
                rawExitPin     == HIGH ? "HIGH" : "LOW ",
                rawFlamePin    == HIGH ? "HIGH" : "LOW ");
  Serial.printf("[DIAG] Logic State: Entrance=%-16s | Exit=%-16s | Flame=%-10s\n",
                ir1CurrentDetected ? (ir1PersonLatched ? "DETECTED [LATCH]" : "DETECTED") : "CLEAR",
                ir2CurrentDetected ? (ir2PersonLatched ? "DETECTED [LATCH]" : "DETECTED") : "CLEAR",
                currentFlameDetected ? "ALARM [FIRE]" : "SAFE [IDLE]");
  Serial.printf("[DIAG] Buzzer:      Hardware=%-3s (Reason: %s) | Active-LOW=%d\n",
                isBuzzerSounding ? "ON " : "OFF",
                buzzerActiveReason,
                BUZZER_ACTIVE_LOW);
  Serial.println(F("--------------------------------------------------------------------------------"));
}

// ============================================================
// STATUS LED HEARTBEAT
// ============================================================

void updateStatusLED() {
  if (WiFi.status() == WL_CONNECTED) {
    if (millis() % 2000 < 80) {
      digitalWrite(PIN_STATUS_LED, HIGH);
    } else {
      digitalWrite(PIN_STATUS_LED, LOW);
    }
  } else {
    if (millis() % 500 < 250) {
      digitalWrite(PIN_STATUS_LED, HIGH);
    } else {
      digitalWrite(PIN_STATUS_LED, LOW);
    }
  }
}

// ============================================================
// WIFI CONNECTION & MAINTENANCE
// ============================================================

void connectWiFi() {
  Serial.println();
  Serial.print(F("[WIFI] Connecting to SSID: "));
  Serial.println(WIFI_SSID);

  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  unsigned long startTime = millis();

  while (WiFi.status() != WL_CONNECTED && millis() - startTime < WIFI_TIMEOUT_MS) {
    delay(500);
    Serial.print(".");
  }

  Serial.println();

  if (WiFi.status() == WL_CONNECTED) {
    Serial.println(F("[WIFI] Connected successfully"));
    Serial.print(F("[WIFI] Local IP: "));
    Serial.println(WiFi.localIP());
  } else {
    Serial.println(F("[WIFI] Connection timed out. Background reconnection enabled."));
  }
}

void maintainWiFi() {
  if (WiFi.status() == WL_CONNECTED) return;

  if (millis() - lastWifiRetryTime >= WIFI_RETRY_MS) {
    lastWifiRetryTime = millis();
    Serial.println(F("[WIFI] Connection lost. Retrying..."));
    WiFi.reconnect();
  }
}

// ============================================================
// NTP TIME SYNCHRONIZATION
// ============================================================

void initNTP() {
  Serial.println(F("[NTP] Synchronizing network time..."));
  configTime(0, 0, "pool.ntp.org", "time.google.com", "time.nist.gov");

  time_t now = time(nullptr);
  int attempts = 0;

  while (now < 100000 && attempts < 20) {
    delay(500);
    now = time(nullptr);
    attempts++;
  }

  if (now > 100000) {
    ntpSynced = true;
    Serial.println(F("[NTP] Time synchronized successfully"));
  } else {
    ntpSynced = false;
    Serial.println(F("[NTP] Synchronization failed. Using millis fallback."));
  }
}

uint64_t getCurrentEpochMs() {
  time_t now = time(nullptr);
  if (now > 100000) {
    return ((uint64_t)now) * 1000ULL;
  }
  return 0;
}

// ============================================================
// PERIODIC SENSOR TELEMETRY UPLOAD (EVERY 5000ms)
// ============================================================

void sendTelemetryToFirebase() {
  float temp = 0.0;
  float hum  = 0.0;
  bool dhtValid = false;

#if ENABLE_DHT11
  temp = dht.readTemperature();
  hum  = dht.readHumidity();
  dhtValid = !isnan(temp) && !isnan(hum) && temp >= -20.0 && temp <= 80.0 && hum >= 0.0 && hum <= 100.0;
#endif

  int flameDoRaw = rawFlamePin;
  bool flameDet = currentFlameDetected;

  int ir1Raw = rawEntrancePin;
  bool ir1Det = ir1CurrentDetected;

  int ir2Raw = rawExitPin;
  bool ir2Det = ir2CurrentDetected;

  uint64_t epochMs = getCurrentEpochMs();

  StaticJsonDocument<512> doc;
  doc["deviceId"] = DEVICE_ID;
  doc["shelterId"] = SHELTER_ID;
  doc["deviceStatus"] = "online";
  doc["occupancy"] = shelterOccupancy;
  doc["timestamp"] = epochMs > 0 ? epochMs : (uint64_t)millis();

  JsonObject dhtObj = doc.createNestedObject("dht11");
  dhtObj["connected"] = dhtValid;
  dhtObj["temperature"] = dhtValid ? temp : 0;
  dhtObj["humidity"] = dhtValid ? hum : 0;

  JsonObject flameObj = doc.createNestedObject("flameSensor");
  flameObj["connected"] = true;
  flameObj["raw"] = flameDoRaw;
  flameObj["detected"] = flameDet;
  flameObj["flameDetected"] = flameDet;
  flameObj["status"] = flameDet ? "FIRE_DETECTED" : "SAFE";

  JsonObject ir1Obj = doc.createNestedObject("irSensor1");
  ir1Obj["connected"] = true;
  ir1Obj["raw"] = ir1Raw;
  ir1Obj["detected"] = ir1Det;

  JsonObject ir2Obj = doc.createNestedObject("irSensor2");
  ir2Obj["connected"] = true;
  ir2Obj["raw"] = ir2Raw;
  ir2Obj["detected"] = ir2Det;

  String jsonPayload;
  serializeJson(doc, jsonPayload);

  String url = String(FIREBASE_RTDB_URL) + String(FIREBASE_RTDB_PATH);
  if (strlen(FIREBASE_AUTH_KEY) > 0) {
    url += "?auth=";
    url += FIREBASE_AUTH_KEY;
  }

  HTTPClient http;
  http.setTimeout(8000);

  if (!http.begin(secureClient, url)) {
    Serial.println(F("[FIREBASE] HTTP initialization failed"));
    return;
  }

  http.addHeader("Content-Type", "application/json");
  int httpCode = http.PATCH(jsonPayload);

  if (httpCode == 200) {
    Serial.println(F("[FIREBASE] Periodic telemetry uploaded successfully (HTTP 200)"));
  } else if (httpCode > 0) {
    Serial.printf("[FIREBASE ERROR] Periodic upload returned HTTP %d\n", httpCode);
  } else {
    Serial.printf("[FIREBASE ERROR] Periodic upload failed: %s\n", http.errorToString(httpCode).c_str());
  }

  http.end();
}
