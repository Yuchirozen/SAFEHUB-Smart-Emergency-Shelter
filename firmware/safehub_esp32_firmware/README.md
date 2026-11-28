# SAFEHUB — Unified ESP32 Edge Firmware

This directory contains the production-ready firmware running on a **single ESP32 Dev board** that integrates all sensors, cellular GSM, alarm buzzer, and the LEO conversational voice assistant.

---

## 1. Hardware Pinout & Wiring Specification

### A. Pinout Table (ESP32 DevKit V1 - 30/38 pin)

| Component | Component Pin | ESP32 GPIO | Description / Mode | Notes |
|---|---|---|---|---|
| **DHT22** | DATA (Pin 2) | **GPIO 4** | Bidirectional 1-Wire | Add 4.7kΩ–10kΩ pull-up resistor to 3.3V |
| **Optical Flame Sensor** | DO (Digital) | **GPIO 34** | Digital Input | Input-only GPIO, active LOW on flame |
| **Optical Flame Sensor** | AO (Analog) | **GPIO 35** | ADC1_CH7 | Safe with Wi-Fi active (< 1800 = fire) |
| **IR Sensor 1 (Outer)** | OUT | **GPIO 33** | Digital Input | Active LOW beam break (Entry candidate) |
| **IR Sensor 2 (Inner)** | OUT | **GPIO 27** | Digital Input | Active LOW beam break (Exit candidate) |
| **GSM SIM800L** | TXD | **GPIO 16 (RX2)** | HardwareSerial UART2 RX | Direct connection to ESP32 RX |
| **GSM SIM800L** | RXD | **GPIO 17 (TX2)** | HardwareSerial UART2 TX | Use 1kΩ/2kΩ voltage divider (SIM800L is 2.8-3.3V tolerant) |
| **Piezo Buzzer** | Positive (+) | **GPIO 13** | LEDC PWM (CH 0) | Piercing 2.4 kHz fire & SOS alarm |
| **INMP441 Microphone** | SCK (Clock) | **GPIO 14** | I2S0 BCLK | I2S Master Clock |
| **INMP441 Microphone** | WS (Word Select)| **GPIO 15** | I2S0 WS / LRC | Word Select / Channel framing |
| **INMP441 Microphone** | SD (Serial Data)| **GPIO 32** | I2S0 DIN | Digital audio stream from mic |
| **INMP441 Microphone** | L/R | GND | Pin to GND | Left channel selection |
| **MAX98357A Amp** | BCLK | **GPIO 26** | I2S1 BCLK | I2S Bit Clock for audio output |
| **MAX98357A Amp** | LRC (WS) | **GPIO 25** | I2S1 LRC | I2S Word Select for audio output |
| **MAX98357A Amp** | DIN | **GPIO 22** | I2S1 DOUT | I2S Digital audio stream to speaker |
| **Push-To-Talk (LEO)** | Pin 1 | **GPIO 21** | Digital Input | Internal `INPUT_PULLUP`, Pin 2 to GND |
| **Emergency SOS Button**| Pin 1 | **GPIO 19** | Digital Input | Internal `INPUT_PULLUP`, Pin 2 to GND |
| **Status LED** | Anode | **GPIO 2** | Digital Output | Onboard blue LED (Heartbeat pulse) |

---

## 2. Power Supply & Critical Electrical Considerations

> ⚠️ **CRITICAL: SIM800L Power Requirements**
> The GSM SIM800L module draws up to **2.0A peak current** during cellular transmission bursts. The ESP32's 3.3V or 5V regulator CANNOT supply this current and will brown-out reset if powered directly.
> - **Recommended:** Power the SIM800L with an external **LM2596 buck converter or 3.7V–4.2V Li-ion battery (minimum 2A capacity)**.
> - Connect all grounds together (ESP32 GND, SIM800L GND, Buck Converter GND, Audio Amp GND).
> - Place a **1000 µF low-ESR electrolytic capacitor** across SIM800L VCC and GND close to the module pins.

---

## 3. Directional Dual-IR Entry/Exit Gate Logic

The dual IR sensors are mounted across a doorway or entrance passage separated by 10 to 25 cm:

```
[OUTSIDE SHELTER]  --->   IR_OUTER (GPIO 33)   --->   IR_INNER (GPIO 27)   --->  [INSIDE SHELTER]
```

- **Entry Event (+1 Person):**
  1. `IR_OUTER` beam breaks first.
  2. `IR_INNER` beam breaks within 2.5 seconds.
  3. Occupancy count increments by 1.
  4. Immediate HTTP POST to `/api/hardware/occupancy` with `{ direction: "entry", delta: 1 }`.
  5. Short high pitch confirmation chirp sounds.

- **Exit Event (-1 Person):**
  1. `IR_INNER` beam breaks first.
  2. `IR_OUTER` beam breaks within 2.5 seconds.
  3. Occupancy count decrements by 1 (clamped to 0).
  4. Immediate HTTP POST to `/api/hardware/occupancy` with `{ direction: "exit", delta: -1 }`.
  5. Short low pitch chirp sounds.

---

## 4. Optical Flame Detection & Escalation

- Dual optical detection:
  - **Digital Out (DO):** Fast comparator threshold trigger.
  - **Analog Out (AO):** Continuous ADC1 infrared signature measurement.
- If flame is detected:
  1. Local alarm buzzer triggers piercing **FAST pulse pattern** (150ms on / 150ms off at 2.4 kHz).
  2. High-priority HTTP POST transmitted to `/api/hardware/flame`.
  3. Backend immediately broadcasts a **CRITICAL FIRE ALERT** to all connected dashboards, rescue teams, and Telegram.
  4. GSM module transmits emergency SMS to `EMERGENCY_SMS_PHONE` via cellular network (works even if Wi-Fi or router fails).

---

## 5. LEO Conversational Voice Assistant

- **Voice Input:** INMP441 I2S MEMS microphone configured on `I2S_NUM_0`.
- **Activation:** Press and hold the **Push-to-Talk button** on GPIO 21.
- **Audio Output:** MAX98357A 3W Class D mono amplifier driving a 4Ω or 8Ω speaker on `I2S_NUM_1`.
- **Backend Flow:**
  - On PTT trigger, the ESP32 captures audio.
  - Query is processed by `/api/hardware/leo/query` using the backend AI engine.
  - The AI prompt receives **only relevant sensor readings, shelter occupancy, and active alerts** (never the whole database).
  - LEO responds with concise 1-2 sentence spoken answers through the MAX98357A amplifier.

---

## 6. Setup & Flashing Instructions

### Using Arduino IDE 2.x

1. **Install ESP32 Board Support:**
   - Go to *File* → *Preferences*.
   - Add to *Additional Boards Manager URLs*:
     `https://raw.githubusercontent.com/espressif/arduino-esp32/gh-pages/package_esp32_index.json`
   - Open *Tools* → *Board* → *Boards Manager*, search for `esp32` by Espressif Systems, and click **Install**.

2. **Install Required Libraries:**
   - *Sketch* → *Include Library* → *Manage Libraries...*
   - Search and install:
     - `DHT sensor library` by Adafruit
     - `Adafruit Unified Sensor` by Adafruit
     - `ArduinoJson` by Benoit Blanchon (version 6.x or 7.x)

3. **Configure Settings:**
   - Open `firmware/safehub_esp32_firmware/config.h`.
   - Update `WIFI_SSID`, `WIFI_PASSWORD`, and `SAFEHUB_API_HOST`.
   - Update `DEVICE_KEY` to match `DEVICE_SECRET_KEY` in `server/.env`.
   - Update `EMERGENCY_SMS_PHONE` to the emergency responder's phone number.

4. **Select Board & Port:**
   - *Tools* → *Board* → *ESP32 Arduino* → **DOIT ESP32 DEVKIT V1**
   - *Tools* → *Flash Frequency* → **80MHz**
   - *Tools* → *Upload Speed* → **921600** (or 115200 if upload errors occur)
   - *Tools* → *Port* → Select your ESP32's COM port (e.g., `COM3`, `COM5`)

5. **Upload & Test:**
   - Click the **Upload** button (arrow icon).
   - Once uploaded, open the **Serial Monitor** at **115200 baud**.
   - You will see the initialization sequence, sensor calibration, and Wi-Fi connection logs.
