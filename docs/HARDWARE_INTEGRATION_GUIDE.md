# SAFEHUB — Hardware Integration & Deployment Guide

This document is the complete guide for connecting, configuring, and verifying the physical hardware components integrated into the SAFEHUB Emergency Shelter & Disaster Management Grid.

---

## 1. System Architecture

A single **ESP32 Dev Board** acts as the intelligent edge controller, communicating bidirectionally with the SAFEHUB cloud/local backend:

```
+-------------------------------------------------------------------------------------------------------+
|                                    SAFEHUB SINGLE ESP32 EDGE NODE                                     |
|                                                                                                       |
|  [DHT22 Env Sensor]       [Optical Flame Sensor]        [2x IR Directional Sensors]   [GSM 800 Module]|
|       GPIO 4                   GPIO 34 & 35                    GPIO 33 & 27            UART2: 16 & 17 |
|                                                                                                       |
|  [Alarm Piezo Buzzer]     [INMP441 I2S Mic (LEO In)]    [MAX98357A I2S Amp (LEO Out)] [PTT & SOS Btn] |
|       GPIO 13                   GPIO 14, 15, 32                 GPIO 26, 25, 22         GPIO 21 & 19  |
+-------------------------------------------------------------------------------------------------------+
                                                   |
                                     Wi-Fi 802.11 b/g/n (HTTPS / HTTP)
                                        Header: X-Device-Key
                                                   |
                                                   v
+-------------------------------------------------------------------------------------------------------+
|                                       SAFEHUB BACKEND SERVER                                          |
|                                                                                                       |
|  POST /api/hardware/heartbeat  •  POST /api/hardware/dht22        •  POST /api/hardware/flame         |
|  POST /api/hardware/occupancy  •  POST /api/hardware/gsm          •  POST /api/hardware/gsm/sms       |
|  POST /api/hardware/buzzer     •  POST /api/hardware/leo/query    •  POST /api/hardware/sos           |
+-------------------------------------------------------------------------------------------------------+
                                                   |
                         +-------------------------+-------------------------+
                         |                                                   |
                         v                                                   v
         +-------------------------------+                   +-------------------------------+
         |    CLOUD FIRESTORE & ALERTS   |                   |    TELEGRAM / SMS RESCUE HUB  |
         |  Live Shelter Grid & Telemetry|                   |  Automated Field Dispatch     |
         +-------------------------------+                   +-------------------------------+
```

---

## 2. Complete Bill of Materials (BOM)

| # | Item | Purpose | Interface | Operating Voltage |
|---|---|---|---|---|
| 1 | **ESP32 DevKit V1 (30/38 pin)** | Central Microcontroller | Wi-Fi / UART / I2S / GPIO | 5V via USB or 3.3V |
| 2 | **DHT22 (AM2302)** | Temperature & Humidity | 1-Wire Digital (GPIO 4) | 3.3V – 5V |
| 3 | **Optical Flame Sensor** | Infrared Flame / Fire Detection | Digital DO (GPIO 34), Analog AO (GPIO 35) | 3.3V – 5V |
| 4 | **2x Active IR Obstacle / Beam Sensors** | Directional Shelter Entry/Exit Counting | Digital DO (GPIO 33 & 27) | 3.3V – 5V |
| 5 | **SIM800L / SIM800C GSM Module** | Cellular SMS emergency fallback | UART2 RX/TX (GPIO 16 & 17) | **3.8V – 4.2V (2A burst)** |
| 6 | **Active Piezo Alarm Buzzer** | Local Piercing Acoustic Alarm | PWM (GPIO 13) | 3.3V – 5V |
| 7 | **INMP441 MEMS Omnidirectional Mic** | LEO Voice Assistant Input | I2S0 (GPIO 14, 15, 32) | 3.3V |
| 8 | **MAX98357A I2S 3W Class D Mono Amp** | LEO Voice Assistant Output | I2S1 (GPIO 26, 25, 22) | 5V |
| 9 | **Speaker (4Ω or 8Ω, 3W)** | Audio transducer for voice & chimes | Connected to MAX98357A +/- | Driven by amp |
| 10 | **Push Button (Momentary NO)** | LEO Push-To-Talk (PTT) Activation | Digital Input (GPIO 21, PULLUP) | 3.3V Ground closure |
| 11 | **Push Button (Red Mushroom / NO)** | Physical Emergency SOS Panic Button | Digital Input (GPIO 19, PULLUP) | 3.3V Ground closure |
| 12 | **LM2596 DC-DC Buck Converter** | Dedicated power rail for SIM800L | Steps 5V/12V down to 4.0V DC | 4.0V @ 2.5A |
| 13 | **1000 µF 16V Electrolytic Capacitor** | Buffers SIM800L cellular RF bursts | Parallel to SIM800L VCC/GND | - |

---

## 3. Conflict-Free GPIO Mapping

All pins have been verified to prevent strapping conflicts, flash memory collisions, and ADC2/Wi-Fi lockouts:

```
                           +-------------------+
                           |    ESP32 DEVKIT   |
                           |                   |
                     3V3 --| 3V3           GND |-- GND (Common Ground)
                     EN  --| EN            D23 |-- (Reserved / Aux)
 (DHT22 Sensor)   GPIO 4 --| D4            D22 |-- GPIO 22 (MAX98357A DIN)
                     D36 --| VP            TX0 |-- (USB Debug)
                     D39 --| VN            RX0 |-- (USB Debug)
 (Flame DO)      GPIO 34 --| D34           D21 |-- GPIO 21 (LEO Push-To-Talk Button)
 (Flame AO)      GPIO 35 --| D35           D19 |-- GPIO 19 (Emergency SOS Button)
 (Outer IR Gate) GPIO 33 --| D33           D18 |-- (Aux)
 (Mic I2S SD)    GPIO 32 --| D32            D5 |-- (Aux)
 (Amp I2S BCLK)  GPIO 26 --| D26           TX2 |-- GPIO 17 (SIM800L RXD)
 (Amp I2S LRC)   GPIO 25 --| D25           RX2 |-- GPIO 16 (SIM800L TXD)
 (Inner IR Gate) GPIO 27 --| D27            D4 |-- (DHT22)
 (Mic I2S SCK)   GPIO 14 --| D14            D2 |-- GPIO 2 (Onboard Blue LED Heartbeat)
 (Mic I2S WS)    GPIO 15 --| D15           D13 |-- GPIO 13 (Alarm Piezo Buzzer)
                     GND --| GND           GND |-- GND
                     VIN --| VIN (5V USB)  5V  |-- 5V VCC
                           +-------------------+
```

### Critical Pin Rationale:
- **GPIO 6–11 (Flash):** Unused to protect internal SPI flash.
- **GPIO 0, 12 (Boot Strapping):** Left unconnected to guarantee reliable cold boots.
- **GPIO 34 & 35 (Input Only):** Used for Flame sensor DO and AO. Unaffected by internal pull-up limitations.
- **GPIO 35 (ADC1_CH7):** Safe for analog flame reading even when Wi-Fi is actively transmitting (ADC2 channels fail during Wi-Fi operations).
- **UART2 (GPIO 16 & 17):** Hardware-buffered UART dedicated to GSM 800 without interfering with USB flashing (UART0).

---

## 4. Power Wiring & Grounding

```
[5V / 2.5A USB or Power Adapter]
        |
        +---> ESP32 VIN (Pin VIN)
        |
        +---> MAX98357A VIN (Pin VIN)
        |
        +---> LM2596 Step-Down Buck Converter (Input 5V)
                    |
                    +--[ Output adjusted to exactly 4.0V DC ]
                    |
                    +---> 1000 µF Capacitor (+) ---> SIM800L VCC
                    |
                    +---> SIM800L GND <--- 1000 µF Capacitor (-)
                               |
[COMMON SYSTEM GROUND] <-------+---> ESP32 GND ---> All Sensor GNDs
```

> **IMPORTANT:** Ensure all grounds are tied together. An isolated ground between the ESP32 and SIM800L will cause UART communication errors.

---

## 5. Software & Firmware Setup

### Flashing with Arduino IDE:
1. Open `firmware/safehub_esp32_firmware/safehub_esp32_firmware.ino`.
2. Edit `firmware/safehub_esp32_firmware/config.h`:
   ```c
   #define WIFI_SSID         "Your_WiFi_Name"
   #define WIFI_PASSWORD     "Your_WiFi_Key"
   #define SAFEHUB_API_HOST  "http://192.168.1.50:5001" // IP of computer running SAFEHUB
   #define DEVICE_KEY        "safehub_esp32_device_secret_2026"
   #define EMERGENCY_SMS_PHONE "+919845012345"
   ```
3. In *Tools* menu, select:
   - **Board:** DOIT ESP32 DEVKIT V1
   - **Upload Speed:** 921600 (or 115200)
   - **Flash Frequency:** 80MHz
4. Click **Upload**.
5. Open Serial Monitor at **115200 baud** to confirm initialization.

---

## 6. End-to-End Verification Checklist

| Step | Action | Expected Hardware Result | Expected Application Result |
|---|---|---|---|
| **1. Boot & Wi-Fi** | Power on ESP32 | Onboard LED blinks; audio chime plays via speaker | Hardware Dashboard in Admin displays status **ONLINE** with active RSSI & heap. |
| **2. DHT22** | Blow warm breath on sensor | Serial reports updated °C and %RH | Live Environment Card reflects temperature & humidity changes within 10 seconds. |
| **3. Dual-IR Entry** | Wave hand past Outer IR (GPIO 33), then Inner IR (GPIO 27) | High-pitch confirmation chirp sounds | Shelter occupancy increments by +1 in real-time. Capacity bar updates. |
| **4. Dual-IR Exit** | Wave hand past Inner IR (GPIO 27), then Outer IR (GPIO 33) | Low-pitch confirmation chirp sounds | Shelter occupancy decrements by -1. |
| **5. Flame Detection** | Expose flame sensor to lighter or test button | Buzzer triggers **FAST 2.4 kHz alarm pulse**; speaker plays siren | Dashboard triggers **CRITICAL FIRE ALERT**; incident report logged; Telegram & GSM SMS sent. |
| **6. LEO Push-To-Talk** | Hold PTT button (GPIO 21), ask question | Chime plays; mic captures query; speaker speaks answer | AI processes request; response rendered in event log; audio output via MAX98357A. |
| **7. Emergency SOS** | Depress red button on GPIO 19 | Continuous alarm tone sounds | Critical SOS alert broadcast to all dashboards and emergency responders. |

---

## 7. Hardware Simulator (Test Without Physical Components)

To test all application and backend features without connecting physical hardware:
1. Open the SAFEHUB application at `http://localhost:5173`.
2. Log in as an Administrator.
3. Click the **Hardware Simulator Drawer** icon in the header (or navigate to **Admin Dashboard → Edge Node Provisioning & Device Directory**).
4. Use the interactive controls:
   - **Temp & Humidity slider:** Transmits simulated DHT22 telemetry.
   - **Trigger Fire button:** Simulates optical flame detection and fires the critical alert workflow.
   - **IR1→IR2 / IR2→IR1 buttons:** Simulates directional entry/exit gate sequence.
   - **LEO PTT button:** Transmits natural language questions to the AI assistant.
   - **Test Emergency SMS:** Logs cellular SMS dispatches to the event audit trail.
