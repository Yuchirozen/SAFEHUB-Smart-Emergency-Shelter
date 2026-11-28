# SAFEHUB — Smart Emergency Shelter & Disaster Response System

**Detect. Evacuate. Coordinate. Protect.**

SAFEHUB is an end-to-end IoT-integrated smart emergency shelter monitoring, hazard detection, and disaster coordination platform. It connects ESP32 edge sensor nodes, Firebase Realtime Database & Cloud Firestore, a Node.js/Express backend, Telegram emergency alerting, and a React/TypeScript command dashboard featuring **Leo**, a centralized voice and AI assistant.

---

## 1. Problem Statement

During floods, fires, and civil emergencies, traditional relief shelters suffer from critical operational blind spots:
- **Delayed Hazard Detection:** Local fires or rapid environmental shifts inside shelters go unnoticed until they escalate.
- **Unmonitored Occupancy:** Staff lack accurate real-time counts of people entering and exiting shelters, leading to overcrowding or unsafe evacuations.
- **Fragmented Communication:** Citizens, shelter staff, medical volunteers, and rescue teams operate in silos without unified live alerts or guided evacuation routes.
- **Alert Fatigue & Audio Collisions:** Uncoordinated web and hardware alerts can speak over one another or trigger repeatedly during single sensor transitions.

---

## 2. Solution

SAFEHUB unifies edge hardware telemetry, cloud synchronization, automated emergency dispatching, and an intelligent voice assistant into one cohesive platform:
- **Real-Time Edge Sensing (ESP32):** Monitors optical flame detection, ambient temperature/humidity, and directional dual-IR doorway transit with edge-triggered anti-repeat latching and priority-enforced local buzzer alarms.
- **Instant Cloud Sync (Firebase):** Streams live sensor telemetry and gate transit events to Firebase Realtime Database (`rtdb`) and persists shelter/incident records in Cloud Firestore.
- **Automated Emergency Dispatch (Backend + Telegram):** Express server monitors incidents, captures gate camera snapshots when triggered, and dispatches photo/text alerts via Telegram Bot API and optional n8n webhooks.
- **Leo AI & Centralized Voice Manager:** Combines local LLM reasoning (Ollama) and speech synthesis (ElevenLabs primary voice with browser `SpeechSynthesis` fallback) inside a strict priority queue and cross-tab deduplication engine—ensuring fire alerts interrupt normal speech and duplicate announcements never overlap.

---

## 3. System Architecture

```
+-------------------------------------------------------------------------+
|                           ESP32 EDGE HARDWARE                           |
|  GPIO33: Entrance IR   GPIO27: Exit IR   GPIO21: Flame DO               |
|  GPIO4:  DHT11         GPIO13: Buzzer    GPIO2:  Status LED             |
+-------------------------------------------------------------------------+
                                    |
                          HTTPS REST (Wi-Fi)
                                    v
+-------------------------------------------------------------------------+
|                        FIREBASE CLOUD PLATFORM                          |
|  - Realtime Database: /sensorData, /shelterEvents/gate, /entrance       |
|  - Cloud Firestore: shelters, alerts, sos_requests, users, incidents    |
|  - Firebase Auth: Email/Password & Google Sign-In                       |
+-------------------------------------------------------------------------+
                 |                                      |
                 v                                      v
+----------------------------------+   +----------------------------------+
|     NODE.JS / EXPRESS BACKEND    |   |        REACT + VITE FRONTEND     |
|  - Hardware & Gate APIs          |   |  - Live Shelter & Sensor Monitor |
|  - ElevenLabs TTS Proxy          |   |  - Leaflet Evacuation Map        |
|  - Ollama LLM + Whisper STT      |   |  - Role-Based Command Dashboards |
|  - Telegram Photo/Alert Dispatch |   |  - Leo Voice Priority Queue      |
|  - SerpAPI Nearby Facilities     |   |  - Cross-Tab BroadcastChannel    |
+----------------------------------+   +----------------------------------+
```

---

## 4. Hardware & ESP32 Pin Mapping

The primary active firmware lives in `firmware/safehub_firebase_direct/`.

### ESP32 DevKit V1 Pinout

| Component | ESP32 Pin | Direction | Logic / Behavior |
| :--- | :--- | :--- | :--- |
| **Entrance IR Sensor** | `GPIO33` | Input | Active `LOW` when beam broken (`BEAM BROKEN (Transit)`). Edge-latched (`ir1PersonLatched`) with 3000 ms debounce. |
| **Exit IR Sensor** | `GPIO27` | Input | Active `LOW` when beam broken (`BEAM BROKEN (Transit)`). Edge-latched (`ir2PersonLatched`) with 3000 ms debounce. |
| **Optical Flame Sensor (DO)** | `GPIO21` | Input | Active `LOW` when flame detected. Triggers continuous fire alarm & cloud incident. |
| **DHT11 Temp & Humidity** | `GPIO4` | Bidirectional | Single-wire environmental telemetry sampled periodically. |
| **Emergency Piezo Buzzer** | `GPIO13` | Output | Active `HIGH`. Priority 1: Continuous during fire. Priority 2: Single 180 ms beep on entrance/exit transit. Silent on `BEAM CLEAR`, boot, Wi-Fi, and normal telemetry. |
| **Onboard Status LED** | `GPIO2` | Output | Visual Wi-Fi and telemetry heartbeat indicator. |

### Buzzer & Anti-Repeat Logic
- **Fire Priority:** An active flame condition (`flameAlarm` / `currentFlameDetected`) immediately cancels any in-flight IR transit beep and keeps `GPIO13` continuously active until resolved.
- **Single-Beep Transit Latching:** Each valid entrance (`GPIO33`) or exit (`GPIO27`) transit triggers exactly one non-blocking 180 ms beep via `millis()`. Holding an object in the beam does not re-trigger the buzzer until the beam returns `HIGH` (`BEAM CLEAR`).
- **Silent Boot & Telemetry:** Buzzer stays strictly `LOW` during ESP32 startup, Wi-Fi connection, DHT11 updates, and periodic 5000 ms RTDB uploads.

---

## 5. Firebase Integration

SAFEHUB uses both **Firebase Realtime Database (RTDB)** for low-latency hardware telemetry and **Cloud Firestore** for structured disaster coordination:

- **Realtime Database Paths:**
  - `/sensorData/SAFEHUB_ESP32_01` — Live temperature, humidity, flame status, beam states, and buzzer state.
  - `/shelterEvents/gate/latest` — Latest confirmed entrance/exit gate transit event (`ENTERED` / `EXITED`).
  - `/shelterEvents/entrance/arrival` — Entrance arrival event payload for gate capture & voice sync.
- **Cloud Firestore:**
  - Stores shelter capacities, live alerts, SOS requests, verified medical volunteers, rescue dispatches, and user profiles.
  - Access rules are defined in `firestore.rules`.

---

## 6. Backend (`server/`)

Built with **Node.js, Express, and TypeScript** (`server/index.ts`):
- **ElevenLabs TTS Proxy (`elevenLabsRoutes.ts` / `elevenLabsService.ts`):** Streams speech audio securely using server-side credentials with in-flight stream coalescing and configured **Eric** voice (`cjVigY5qzO86Huf0OWal`).
- **Leo AI Brain (`ollamaService.ts` / `leoQueryRouter.ts` / `sttService.ts`):** Routes natural-language shelter/emergency queries to local **Ollama** (`qwen2.5:3b`) and handles speech-to-text transcription.
- **Hardware & Gate Capture (`hardwareRoutes.ts` / `entranceRoutes.ts`):** Processes hardware events, deduplicates incidents by stable incident identity, and dispatches **Telegram** alerts (including gate snapshot photos) and optional **n8n** webhooks.
- **Nearby Facilities (`serpApiService.ts` / `weatherService.ts`):** Queries nearby hospitals/shelters via SerpAPI and live weather conditions.

---

## 7. Frontend (`src/`)

Built with **React 18, TypeScript, Vite, Tailwind CSS, and Leaflet**:
- **Dashboards & Views:** Emergency Home, Live Alerts, Shelters Map (OpenStreetMap/Leaflet), Evacuation Guidance, Medical Help, Community Helpers, Rescue Command, Shelter Management, and Admin Dashboard.
- **Centralized Voice & Deduplication (`src/services/`):**
  - `voiceSynthesis.ts`: Global singleton (`globalThis`) audio manager enforcing **one active voice at a time**, priority interruption (Fire Emergency > Gate Transit / Normal), and ElevenLabs-first with `SpeechSynthesis` fallback.
  - `entranceVoiceSync.ts`: Listens to gate transit events on `GPIO33` (`"Someone has entered the base."`) and `GPIO27` (`"Someone has left the base."`), ignoring `BEAM CLEAR` and preventing repeated or cross-tab duplicate playback via `BroadcastChannel` and expiring `localStorage` claims.
  - `fireAlertService.ts`: Deduplicates flame alerts by stable incident ID so repeated telemetry updates do not replay fire announcements, while ensuring new incidents after resolution always announce.

---

## 8. Leo AI Assistant

**Leo** serves as both an interactive emergency assistant and an automated shelter announcer:
- **Voice Identity:** Consistent **Eric – Smooth, Trustworthy** ElevenLabs voice (`ELEVENLABS_VOICE_ID=cjVigY5qzO86Huf0OWal`), with automatic browser `SpeechSynthesis` fallback if ElevenLabs is unavailable.
- **Priority Queue:**
  1. **Fire Emergency Alerts** (highest priority; interrupts normal announcements and preserves queued IR events).
  2. **Gate Transit Announcements** (`GPIO33` entrance / `GPIO27` exit).
  3. **Interactive Q&A Responses** via Ollama (`qwen2.5:3b`) grounded in live Firebase shelter/sensor context.

---

## 9. Installation & Configuration

### Prerequisites
- **Node.js** `>= 20.19.0` and `npm`
- **Arduino IDE** or **Arduino CLI** (`esp32:esp32` board core) for ESP32 firmware
- **Firebase Project** (Auth, Firestore, Realtime Database enabled)
- *(Optional)* **Ollama** running locally (`ollama pull qwen2.5:3b`) for Leo local AI chat
- *(Optional)* **ElevenLabs API Key**, **Telegram Bot Token**, **SerpAPI Key**

### 1. Clone & Install Dependencies
```bash
git clone https://github.com/Yuchirozen/SAFEHUB-Smart-Emergency-Shelter.git
cd SAFEHUB-Smart-Emergency-Shelter
npm install
```

### 2. Configure Environment Variables
Copy `.env.example` to `.env` and fill in your credentials (never commit `.env`):
```bash
cp .env.example .env
```
Key variables in `.env`:
- `VITE_FIREBASE_*`: Firebase Web App configuration
- `FIREBASE_RTDB_URL`: Firebase Realtime Database URL
- `PORT`: Backend API port (default `5001`)
- `ELEVENLABS_API_KEY` & `ELEVENLABS_VOICE_ID`: Server-side TTS configuration
- `OLLAMA_BASE_URL` & `OLLAMA_MODEL`: Local Ollama endpoint and model
- `TELEGRAM_BOT_TOKEN` & `TELEGRAM_CHAT_ID`: Emergency alert dispatch
- `SERPAPI_KEY`: Nearby hospital/shelter search

### 3. Configure ESP32 Firmware
Edit `firmware/safehub_firebase_direct/config.h` (or copy from `config.h.example`):
- Set `WIFI_SSID` and `WIFI_PASSWORD`
- Set `FIREBASE_RTDB_URL` to your Realtime Database URL

---

## 10. Execution & Verification

### Run Backend Server
```bash
npm run server
```
Starts the Express backend on `http://localhost:5001`.

### Run Frontend Development Server
```bash
npm run dev
```
Starts Vite on `http://localhost:5173`.

### Run Typecheck, Tests & Production Build
```bash
npx tsc --noEmit
npm test -- --run
npm run build
```

### Compile & Flash ESP32 Firmware
Using Arduino CLI (or open `firmware/safehub_firebase_direct/safehub_firebase_direct.ino` in Arduino IDE):
```bash
arduino-cli compile --fqbn esp32:esp32:esp32 firmware/safehub_firebase_direct
```
