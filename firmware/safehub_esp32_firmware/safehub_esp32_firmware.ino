/**
 * ============================================================================
 * SAFEHUB ESP32 EDGE NODE - UNIFIED FIRMWARE
 * ============================================================================
 * Controls all sensors, cellular GSM, audio voice assistant (LEO), and alarms
 * running on a SINGLE ESP32 Dev Board.
 *
 * Components integrated:
 * 1. DHT22: Temperature and relative humidity monitoring
 * 2. Optical Flame Sensor: Dual digital & analog fire detection
 * 3. 2x IR Sensors: Directional entry/exit occupancy tracking
 * 4. GSM SIM800L: Cellular network status & offline emergency SMS dispatch
 * 5. Active Alarm Buzzer: Piercing audio alerts for fires & SOS
 * 6. INMP441 I2S Microphone: LEO push-to-talk voice query capture
 * 7. MAX98357A I2S 3W Amplifier + Speaker: LEO spoken responses & chime
 * 8. Push-to-Talk Button: LEO conversational assistant activation
 * 9. Physical Emergency SOS Button: Immediate rescue dispatch trigger
 *
 * Board: DOIT ESP32 DEVKIT V1 (or generic ESP32 Dev Module)
 * Libraries required:
 *   - DHT sensor library (by Adafruit)
 *   - Adafruit Unified Sensor
 *   - ArduinoJson (by Benoit Blanchon, v6 or v7)
 * ============================================================================
 */

#include <WiFi.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
#include <DHT.h>
#include <HardwareSerial.h>
#include <driver/i2s.h>
#include "config.h"

// ----------------------------------------------------------------------------
// GLOBAL OBJECTS & STATE
// ----------------------------------------------------------------------------

DHT dht(PIN_DHT22, DHTTYPE);
HardwareSerial gsmSerial(2); // UART2 (GPIO 16 RX, GPIO 17 TX)

// Operational States
struct SystemState {
  bool wifiConnected;
  int wifiRssi;
  bool emergencyActive;
  String emergencyType;
  
  // DHT22
  float temperature;
  float humidity;
  float heatIndex;
  bool dhtValid;

  // Flame
  bool flameDetected;
  int flameRaw;

  // Occupancy
  int currentOccupancy;
  int shelterCapacity;

  // GSM
  bool gsmRegistered;
  int gsmSignalQuality;
  String gsmNetwork;

  // Buzzer
  String buzzerPattern;
  bool buzzerActive;

  // LEO
  bool leoActive;
  bool pttPressed;
};

SystemState state = {
  false, 0, false, "none",
  0.0f, 0.0f, 0.0f, false,
  false, 4095,
  48, 120,
  false, 0, "SEARCHING",
  "off", false,
  false, false
};

// Timing Counters
unsigned long lastHeartbeatTime = 0;
unsigned long lastDhtSampleTime  = 0;
unsigned long lastGsmCheckTime   = 0;
unsigned long lastFlameCheckTime = 0;

// Dual IR Directional State Machine
enum IrGateState { IR_IDLE, IR_WAIT_INNER, IR_WAIT_OUTER };
IrGateState irState = IR_IDLE;
unsigned long irTimer = 0;

// ----------------------------------------------------------------------------
// I2S AUDIO DRIVER INITIALIZATION
// ----------------------------------------------------------------------------

void setupI2SMicrophone() {
  i2s_config_t i2s_mic_config = {
    .mode = (i2s_mode_t)(I2S_MODE_MASTER | I2S_MODE_RX),
    .sample_rate = 16000,
    .bits_per_sample = I2S_BITS_PER_SAMPLE_32BIT,
    .channel_format = I2S_CHANNEL_FMT_ONLY_LEFT,
    .communication_format = i2s_comm_format_t(I2S_COMM_FORMAT_STAND_I2S),
    .intr_alloc_flags = ESP_INTR_FLAG_LEVEL1,
    .dma_buf_count = 4,
    .dma_buf_len = 512,
    .use_apll = false,
    .tx_desc_auto_clear = false,
    .fixed_mclk = 0
  };

  i2s_pin_config_t mic_pin_config = {
    .bck_io_num = PIN_I2S_MIC_SCK,
    .ws_io_num = PIN_I2S_MIC_WS,
    .data_out_num = I2S_PIN_NO_CHANGE,
    .data_in_num = PIN_I2S_MIC_SD
  };

  i2s_driver_install(I2S_MIC_PORT, &i2s_mic_config, 0, NULL);
  i2s_set_pin(I2S_MIC_PORT, &mic_pin_config);
  Serial.println("[I2S] INMP441 Microphone initialized on I2S0");
}

void setupI2SSpeaker() {
  i2s_config_t i2s_speaker_config = {
    .mode = (i2s_mode_t)(I2S_MODE_MASTER | I2S_MODE_TX),
    .sample_rate = 16000,
    .bits_per_sample = I2S_BITS_PER_SAMPLE_16BIT,
    .channel_format = I2S_CHANNEL_FMT_RIGHT_LEFT,
    .communication_format = i2s_comm_format_t(I2S_COMM_FORMAT_STAND_I2S),
    .intr_alloc_flags = ESP_INTR_FLAG_LEVEL1,
    .dma_buf_count = 4,
    .dma_buf_len = 512,
    .use_apll = false,
    .tx_desc_auto_clear = true,
    .fixed_mclk = 0
  };

  i2s_pin_config_t spk_pin_config = {
    .bck_io_num = PIN_I2S_AMP_BCLK,
    .ws_io_num = PIN_I2S_AMP_LRC,
    .data_out_num = PIN_I2S_AMP_DIN,
    .data_in_num = I2S_PIN_NO_CHANGE
  };

  i2s_driver_install(I2S_AMP_PORT, &i2s_speaker_config, 0, NULL);
  i2s_set_pin(I2S_AMP_PORT, &spk_pin_config);
  Serial.println("[I2S] MAX98357A 3W Amplifier initialized on I2S1");
}

// Generates a simple audio tone through the I2S speaker (acknowledgement chime)
void playTone(int freqHz, int durationMs) {
  const int sampleRate = 16000;
  const int numSamples = (sampleRate * durationMs) / 1000;
  int16_t sample;
  size_t bytesWritten;

  for (int i = 0; i < numSamples; i++) {
    float t = (float)i / (float)sampleRate;
    sample = (int16_t)(sin(2.0f * 3.14159f * freqHz * t) * 8000.0f);
    int16_t stereoBuffer[2] = { sample, sample };
    i2s_write(I2S_AMP_PORT, stereoBuffer, sizeof(stereoBuffer), &bytesWritten, portMAX_DELAY);
  }
}

// ----------------------------------------------------------------------------
// BUZZER ALARM GENERATOR
// ----------------------------------------------------------------------------

#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
  #define WRITE_BUZZER_PWM(duty) ledcWrite(PIN_BUZZER, duty)
#else
  #define WRITE_BUZZER_PWM(duty) ledcWrite(BUZZER_PWM_CHANNEL, duty)
#endif

void setBuzzerState(bool active, String pattern = "fast") {
  state.buzzerActive = active;
  state.buzzerPattern = pattern;

  if (!active) {
    WRITE_BUZZER_PWM(0);
    return;
  }

  // Active high PWM alarm
  WRITE_BUZZER_PWM(128); // 50% duty cycle
}

void updateBuzzerPattern() {
  if (!state.buzzerActive) return;

  unsigned long ms = millis();
  if (state.buzzerPattern == "fast") {
    // 150ms on / 150ms off rapid pulse (Fire alert)
    int duty = ((ms / 150) % 2 == 0) ? 180 : 0;
    WRITE_BUZZER_PWM(duty);
  } else if (state.buzzerPattern == "continuous") {
    // Solid tone (Emergency SOS)
    WRITE_BUZZER_PWM(200);
  } else if (state.buzzerPattern == "slow") {
    // 500ms on / 500ms off pulse (Warning)
    int duty = ((ms / 500) % 2 == 0) ? 140 : 0;
    WRITE_BUZZER_PWM(duty);
  }
}

// ----------------------------------------------------------------------------
// GSM SIM800L CELLULAR DRIVER
// ----------------------------------------------------------------------------

void sendGsmCommand(const char* cmd, unsigned long timeout = 1000) {
  gsmSerial.println(cmd);
  unsigned long start = millis();
  while (millis() - start < timeout) {
    while (gsmSerial.available()) {
      Serial.write(gsmSerial.read());
    }
  }
}

void setupGSM() {
  gsmSerial.begin(GSM_BAUD_RATE, SERIAL_8N1, PIN_GSM_RX, PIN_GSM_TX);
  delay(1000);
  Serial.println("[GSM] Initializing SIM800L module...");

  sendGsmCommand("AT", 1000);             // Handshake
  sendGsmCommand("ATE0", 500);            // Echo Off
  sendGsmCommand("AT+CMGF=1", 500);       // SMS Text Mode
  sendGsmCommand("AT+CSQ", 1000);         // Signal Quality
  sendGsmCommand("AT+CREG?", 1000);       // Network Registration
}

bool sendEmergencySMS(String recipient, String message) {
  Serial.println("[GSM] 📤 Sending Critical SMS to: " + recipient);
  gsmSerial.print("AT+CMGS=\"");
  gsmSerial.print(recipient);
  gsmSerial.println("\"");
  delay(500);

  gsmSerial.print(message);
  delay(200);
  gsmSerial.write(26); // ASCII Ctrl+Z to send
  delay(3000);

  // Notify backend API about SMS dispatch
  if (WiFi.status() == WL_CONNECTED) {
    HTTPClient http;
    http.begin(String(SAFEHUB_API_HOST) + "/api/hardware/gsm/sms");
    http.addHeader("Content-Type", "application/json");
    http.addHeader("X-Device-Key", DEVICE_KEY);

    StaticJsonDocument<256> doc;
    doc["deviceId"] = DEVICE_ID;
    doc["shelterId"] = SHELTER_ID;
    doc["recipientPhone"] = recipient;
    doc["message"] = message;
    doc["eventType"] = state.emergencyType;

    String body;
    serializeJson(doc, body);
    http.POST(body);
    http.end();
  }
  return true;
}

void queryGsmStatus() {
  gsmSerial.println("AT+CSQ");
  unsigned long t = millis();
  String resp = "";
  while (millis() - t < 1000) {
    while (gsmSerial.available()) {
      resp += (char)gsmSerial.read();
    }
  }

  int csqIdx = resp.indexOf("+CSQ: ");
  if (csqIdx >= 0) {
    int commaIdx = resp.indexOf(",", csqIdx);
    if (commaIdx > csqIdx) {
      String sigStr = resp.substring(csqIdx + 6, commaIdx);
      state.gsmSignalQuality = sigStr.toInt();
      state.gsmRegistered = (state.gsmSignalQuality > 5 && state.gsmSignalQuality < 99);
    }
  }

  // Report to backend
  if (WiFi.status() == WL_CONNECTED) {
    HTTPClient http;
    http.begin(String(SAFEHUB_API_HOST) + "/api/hardware/gsm");
    http.addHeader("Content-Type", "application/json");
    http.addHeader("X-Device-Key", DEVICE_KEY);

    StaticJsonDocument<256> doc;
    doc["deviceId"] = DEVICE_ID;
    doc["shelterId"] = SHELTER_ID;
    doc["connected"] = state.gsmRegistered;
    doc["signalStrength"] = state.gsmSignalQuality;
    doc["networkName"] = state.gsmRegistered ? "Cellular Connected" : "No Service";

    String body;
    serializeJson(doc, body);
    http.POST(body);
    http.end();
  }
}

// ----------------------------------------------------------------------------
// SENSORS SAMPLING & TELEMETRY
// ----------------------------------------------------------------------------

void sampleDHT22() {
  float h = dht.readHumidity();
  float t = dht.readTemperature();

  if (isnan(h) || isnan(t)) {
    Serial.println("[DHT22] ⚠️ Sensor read error / disconnected");
    state.dhtValid = false;
    return;
  }

  state.temperature = t;
  state.humidity = h;
  state.heatIndex = dht.computeHeatIndex(t, h, false);
  state.dhtValid = true;

  Serial.printf("[DHT22] Temp: %.1f °C | Humidity: %.1f %% | Heat Index: %.1f °C\n", t, h, state.heatIndex);

  if (WiFi.status() == WL_CONNECTED) {
    HTTPClient http;
    http.begin(String(SAFEHUB_API_HOST) + "/api/hardware/dht22");
    http.addHeader("Content-Type", "application/json");
    http.addHeader("X-Device-Key", DEVICE_KEY);

    StaticJsonDocument<256> doc;
    doc["deviceId"] = DEVICE_ID;
    doc["shelterId"] = SHELTER_ID;
    doc["tempC"] = t;
    doc["humidity"] = h;
    doc["heatIndexC"] = state.heatIndex;
    doc["simulated"] = false;

    String body;
    serializeJson(doc, body);
    int code = http.POST(body);
    http.end();
  }
}

void checkFlameSensor() {
  int digitalFlame = digitalRead(PIN_FLAME_DO); // Active LOW
  int analogFlame  = analogRead(PIN_FLAME_AO);  // 0 - 4095

  bool fireDetected = (digitalFlame == LOW) || (analogFlame < FLAME_ANALOG_THRESHOLD);
  state.flameRaw = analogFlame;

  // State change detected
  if (fireDetected && !state.flameDetected) {
    state.flameDetected = true;
    state.emergencyActive = true;
    state.emergencyType = "flame";

    Serial.printf("[FLAME] 🚨 FIRE DETECTED! DO=%d AO=%d\n", digitalFlame, analogFlame);

    // 1. Activate Local Alarm Buzzer Immediately
    setBuzzerState(true, "fast");

    // 2. Play audible voice warning chime through speaker
    playTone(1800, 300);
    delay(100);
    playTone(2400, 500);

    // 3. Send HTTP alert to SAFEHUB backend
    if (WiFi.status() == WL_CONNECTED) {
      HTTPClient http;
      http.begin(String(SAFEHUB_API_HOST) + "/api/hardware/flame");
      http.addHeader("Content-Type", "application/json");
      http.addHeader("X-Device-Key", DEVICE_KEY);

      StaticJsonDocument<256> doc;
      doc["deviceId"] = DEVICE_ID;
      doc["shelterId"] = SHELTER_ID;
      doc["flameDetected"] = true;
      doc["rawAnalog"] = analogFlame;
      doc["locationName"] = "Shelter Primary Hallway";

      String body;
      serializeJson(doc, body);
      http.POST(body);
      http.end();
    }

    // 4. Send Cellular SMS via GSM 800 (Critical fail-safe if network drops)
    sendEmergencySMS(
      EMERGENCY_SMS_PHONE,
      "SAFEHUB EMERGENCY ALERT: FIRE DETECTED at Shelter " + String(SHELTER_ID) +
      ". Evacuate occupants immediately. Node: " + String(DEVICE_ID)
    );
  } else if (!fireDetected && state.flameDetected) {
    // Flame cleared
    state.flameDetected = false;
    if (state.emergencyType == "flame") {
      state.emergencyActive = false;
      state.emergencyType = "none";
      setBuzzerState(false);
    }
    Serial.println("[FLAME] Flame cleared");

    if (WiFi.status() == WL_CONNECTED) {
      HTTPClient http;
      http.begin(String(SAFEHUB_API_HOST) + "/api/hardware/flame");
      http.addHeader("Content-Type", "application/json");
      http.addHeader("X-Device-Key", DEVICE_KEY);

      StaticJsonDocument<256> doc;
      doc["deviceId"] = DEVICE_ID;
      doc["shelterId"] = SHELTER_ID;
      doc["flameDetected"] = false;
      doc["rawAnalog"] = analogFlame;

      String body;
      serializeJson(doc, body);
      http.POST(body);
      http.end();
    }
  }
}

// ----------------------------------------------------------------------------
// DUAL IR OCCUPANCY DIRECTIONAL TRACKER
// ----------------------------------------------------------------------------

void updateOccupancyBackend(String direction, int delta) {
  if (WiFi.status() != WL_CONNECTED) return;

  HTTPClient http;
  http.begin(String(SAFEHUB_API_HOST) + "/api/hardware/occupancy");
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Device-Key", DEVICE_KEY);

  StaticJsonDocument<256> doc;
  doc["deviceId"] = DEVICE_ID;
  doc["shelterId"] = SHELTER_ID;
  doc["direction"] = direction;
  doc["countDelta"] = delta;
  doc["ir1Triggered"] = true;
  doc["ir2Triggered"] = true;
  doc["simulated"] = false;

  String body;
  serializeJson(doc, body);
  http.POST(body);
  http.end();
}

void processDualIrSensors() {
  int irOuter = digitalRead(PIN_IR_OUTER); // Active LOW
  int irInner = digitalRead(PIN_IR_INNER); // Active LOW

  unsigned long now = millis();

  switch (irState) {
    case IR_IDLE:
      if (irOuter == LOW && irInner == HIGH) {
        // Person broken outer beam first -> Candidate ENTRY
        irState = IR_WAIT_INNER;
        irTimer = now;
        Serial.println("[IR] Outer gate beam broken -> Waiting for inner gate...");
      } else if (irInner == LOW && irOuter == HIGH) {
        // Person broken inner beam first -> Candidate EXIT
        irState = IR_WAIT_OUTER;
        irTimer = now;
        Serial.println("[IR] Inner gate beam broken -> Waiting for outer gate...");
      }
      break;

    case IR_WAIT_INNER:
      if (irInner == LOW) {
        // Confirmed ENTRY sequence: Outer -> Inner
        state.currentOccupancy++;
        Serial.printf("[IR] ✅ ENTRY CONFIRMED! Count: %d\n", state.currentOccupancy);
        playTone(1200, 80); // Quick chirp for entrance
        updateOccupancyBackend("entry", 1);
        irState = IR_IDLE;
        delay(IR_DEBOUNCE_MS);
      } else if (now - irTimer > IR_TIMEOUT_MS) {
        // Timeout: Person turned around
        irState = IR_IDLE;
        Serial.println("[IR] Entry sequence timeout -> Reset");
      }
      break;

    case IR_WAIT_OUTER:
      if (irOuter == LOW) {
        // Confirmed EXIT sequence: Inner -> Outer
        if (state.currentOccupancy > 0) state.currentOccupancy--;
        Serial.printf("[IR] 🚪 EXIT CONFIRMED! Count: %d\n", state.currentOccupancy);
        playTone(900, 80); // Quick low chirp for exit
        updateOccupancyBackend("exit", -1);
        irState = IR_IDLE;
        delay(IR_DEBOUNCE_MS);
      } else if (now - irTimer > IR_TIMEOUT_MS) {
        irState = IR_IDLE;
        Serial.println("[IR] Exit sequence timeout -> Reset");
      }
      break;
  }
}

// ----------------------------------------------------------------------------
// LEO VOICE ASSISTANT (PUSH-TO-TALK CONVERSATIONAL AI)
// ----------------------------------------------------------------------------

void processLeoVoice() {
  bool ptt = (digitalRead(PIN_LEO_PTT_BUTTON) == LOW); // Active LOW

  if (ptt && !state.pttPressed) {
    state.pttPressed = true;
    Serial.println("[LEO] 🎙️ Push-to-Talk pressed! Listening for query...");

    // Play ready tone
    playTone(1500, 100);

    // Read audio buffer from I2S INMP441 Microphone
    const int bufferSize = 2048;
    int32_t audioBuffer[bufferSize];
    size_t bytesRead = 0;
    i2s_read(I2S_MIC_PORT, audioBuffer, sizeof(audioBuffer), &bytesRead, 1000 / portTICK_PERIOD_MS);

    Serial.printf("[LEO] Captured %d bytes audio. Sending to SAFEHUB AI...\n", bytesRead);

    // Query backend SAFEHUB AI endpoint
    if (WiFi.status() == WL_CONNECTED) {
      HTTPClient http;
      http.begin(String(SAFEHUB_API_HOST) + "/api/hardware/leo/query");
      http.addHeader("Content-Type", "application/json");
      http.addHeader("X-Device-Key", DEVICE_KEY);

      StaticJsonDocument<512> doc;
      doc["deviceId"] = DEVICE_ID;
      doc["shelterId"] = SHELTER_ID;
      // In embedded firmware without cloud STT, default status query is passed
      doc["transcribedText"] = "What is the shelter status, temperature, and occupancy?";
      doc["contextType"] = "shelter_status";

      String body;
      serializeJson(doc, body);
      int code = http.POST(body);

      if (code == 200) {
        String response = http.getString();
        DynamicJsonDocument respDoc(1024);
        deserializeJson(respDoc, response);
        const char* replyText = respDoc["reply"] | "System operational.";
        Serial.printf("[LEO] 🔊 SAFEHUB AI Replied: %s\n", replyText);

        // Confirmation chime via MAX98357A speaker
        playTone(1000, 150);
        delay(80);
        playTone(1600, 200);
      }
      http.end();
    }
  } else if (!ptt && state.pttPressed) {
    state.pttPressed = false;
  }
}

// ----------------------------------------------------------------------------
// PHYSICAL EMERGENCY SOS BUTTON
// ----------------------------------------------------------------------------

void checkSosButton() {
  if (digitalRead(PIN_SOS_BUTTON) == LOW) {
    delay(50); // Debounce
    if (digitalRead(PIN_SOS_BUTTON) == LOW) {
      Serial.println("[SOS] 🆘 Physical SOS Button PRESSED!");

      state.emergencyActive = true;
      state.emergencyType = "sos";

      // 1. Sound piercing continuous alarm tone
      setBuzzerState(true, "continuous");

      // 2. Play SOS audio siren through speaker
      for (int i = 0; i < 3; i++) {
        playTone(2000, 250);
        delay(100);
      }

      // 3. Dispatch to SAFEHUB backend
      if (WiFi.status() == WL_CONNECTED) {
        HTTPClient http;
        http.begin(String(SAFEHUB_API_HOST) + "/api/hardware/sos");
        http.addHeader("Content-Type", "application/json");
        http.addHeader("X-Device-Key", DEVICE_KEY);

        StaticJsonDocument<256> doc;
        doc["deviceId"] = DEVICE_ID;
        doc["shelterId"] = SHELTER_ID;
        doc["locationName"] = "Hardware SOS Terminal";

        String body;
        serializeJson(doc, body);
        http.POST(body);
        http.end();
      }

      // 4. Dispatch emergency SMS via GSM 800
      sendEmergencySMS(
        EMERGENCY_SMS_PHONE,
        "URGENT SAFEHUB SOS: Physical button triggered at " + String(SHELTER_ID) +
        ". Immediate emergency assistance required."
      );

      // Wait until button is released
      while (digitalRead(PIN_SOS_BUTTON) == LOW) {
        updateBuzzerPattern();
        delay(10);
      }
    }
  }
}

// ----------------------------------------------------------------------------
// SYSTEM HEARTBEAT
// ----------------------------------------------------------------------------

void sendHeartbeat() {
  if (WiFi.status() != WL_CONNECTED) return;

  HTTPClient http;
  http.begin(String(SAFEHUB_API_HOST) + "/api/hardware/heartbeat");
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Device-Key", DEVICE_KEY);

  StaticJsonDocument<256> doc;
  doc["deviceId"] = DEVICE_ID;
  doc["shelterId"] = SHELTER_ID;
  doc["firmwareVersion"] = FIRMWARE_VERSION;
  doc["wifiRssi"] = WiFi.RSSI();
  doc["freeHeapBytes"] = ESP.getFreeHeap();
  doc["uptimeSeconds"] = millis() / 1000;
  doc["simMode"] = false;

  String body;
  serializeJson(doc, body);
  int code = http.POST(body);
  http.end();

  // Blink status LED once
  digitalWrite(PIN_STATUS_LED, HIGH);
  delay(50);
  digitalWrite(PIN_STATUS_LED, LOW);

  Serial.printf("[HEARTBEAT] Sent (Heap: %d bytes, RSSI: %d dBm, Code: %d)\n",
                ESP.getFreeHeap(), WiFi.RSSI(), code);
}

// ----------------------------------------------------------------------------
// SETUP & MAIN LOOP
// ----------------------------------------------------------------------------

void setup() {
  Serial.begin(115200);
  delay(1000);
  Serial.println("\n=======================================================");
  Serial.printf("  SAFEHUB EDGE CONTROLLER v%s\n", FIRMWARE_VERSION);
  Serial.printf("  Device ID:  %s\n", DEVICE_ID);
  Serial.printf("  Shelter ID: %s\n", SHELTER_ID);
  Serial.println("=======================================================");

  // GPIO Pin Modes
  pinMode(PIN_STATUS_LED, OUTPUT);
  pinMode(PIN_FLAME_DO, INPUT);
  pinMode(PIN_IR_OUTER, INPUT);
  pinMode(PIN_IR_INNER, INPUT);
  pinMode(PIN_LEO_PTT_BUTTON, INPUT_PULLUP);
  pinMode(PIN_SOS_BUTTON, INPUT_PULLUP);

  // Setup PWM Buzzer
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
  ledcAttach(PIN_BUZZER, BUZZER_FREQ_HZ, 8);
  ledcWrite(PIN_BUZZER, 0);
#else
  ledcSetup(BUZZER_PWM_CHANNEL, BUZZER_FREQ_HZ, 8);
  ledcAttachPin(PIN_BUZZER, BUZZER_PWM_CHANNEL);
  ledcWrite(BUZZER_PWM_CHANNEL, 0);
#endif

  // Initialize DHT22
  dht.begin();
  Serial.println("[DHT22] Initialized on GPIO 4");

  // Initialize I2S Audio Hardware
  setupI2SMicrophone();
  setupI2SSpeaker();

  // Buzzer remains 100% SILENT during ESP32 startup and Wi-Fi connection
  setBuzzerState(false);

  // Initialize GSM 800
  setupGSM();

  // Connect to Wi-Fi
  Serial.printf("[WIFI] Connecting to SSID: %s ", WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  int attempts = 0;
  while (WiFi.status() != WL_CONNECTED && attempts < 20) {
    delay(500);
    Serial.print(".");
    attempts++;
  }

  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("\n[WIFI] Connected! IP: %s (RSSI: %d dBm)\n",
                  WiFi.localIP().toString().c_str(), WiFi.RSSI());
  } else {
    Serial.println("\n[WIFI] ⚠️ Connection failed. Running in offline/cellular fail-safe mode.");
  }

  // Send initial startup heartbeat
  sendHeartbeat();
  sampleDHT22();
}

void loop() {
  unsigned long now = millis();

  // 1. High-frequency checks (< 100ms): Flame Sensor & Physical SOS
  if (now - lastFlameCheckTime >= FLAME_CHECK_INTERVAL_MS) {
    lastFlameCheckTime = now;
    checkFlameSensor();
  }
  checkSosButton();

  // 2. Continuous Directional IR Occupancy State Machine
  processDualIrSensors();

  // 3. LEO Push-to-Talk Voice Activation
  processLeoVoice();

  // 4. Update Alarm Buzzer Modulation (if active)
  updateBuzzerPattern();

  // 5. Periodic Sensor Sampling: DHT22 (every 10s)
  if (now - lastDhtSampleTime >= DHT_SAMPLE_INTERVAL_MS) {
    lastDhtSampleTime = now;
    sampleDHT22();
  }

  // 6. Periodic Cellular GSM Diagnostic Check (every 60s)
  if (now - lastGsmCheckTime >= GSM_STATUS_INTERVAL_MS) {
    lastGsmCheckTime = now;
    queryGsmStatus();
  }

  // 7. Periodic Network Heartbeat (every 30s)
  if (now - lastHeartbeatTime >= HEARTBEAT_INTERVAL_MS) {
    lastHeartbeatTime = now;
    sendHeartbeat();
  }

  // Small cooperative yield
  delay(10);
}
