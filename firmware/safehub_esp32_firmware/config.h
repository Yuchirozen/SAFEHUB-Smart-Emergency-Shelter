/**
 * ============================================================================
 * SAFEHUB ESP32 EDGE NODE - HARDWARE CONFIGURATION
 * ============================================================================
 * Single ESP32 Dev Board Pinout and Network Configuration
 * Compatible with Arduino IDE 2.x and PlatformIO (espressif32 platform)
 * ============================================================================
 */

#ifndef SAFEHUB_CONFIG_H
#define SAFEHUB_CONFIG_H

// ----------------------------------------------------------------------------
// 1. NETWORK & BACKEND CONFIGURATION (Edit for your deployment)
// ----------------------------------------------------------------------------
#define WIFI_SSID             "Your_WiFi_SSID"
#define WIFI_PASSWORD         "Your_WiFi_Password"

// SAFEHUB Backend API Base URL
// Use your local IP for dev (e.g., "http://192.168.1.100:5001") or production domain
#define SAFEHUB_API_HOST      "http://192.168.1.100:5001"

// Device Authentication Key (matches DEVICE_SECRET_KEY in backend .env)
#define DEVICE_KEY            "safehub_esp32_device_secret_2026"

// Unique Device Identifier and Assigned Shelter Facility
#define DEVICE_ID             "DEV-ESP32-SHELTER-01"
#define SHELTER_ID            "shelter_central_high"
#define FIRMWARE_VERSION      "2.1.0-hardware-integrated"

// ----------------------------------------------------------------------------
// 2. CONFLICT-CHECKED GPIO ASSIGNMENTS (Single ESP32 DevKit V1)
// ----------------------------------------------------------------------------

// A. DHT22 Temperature & Humidity Sensor
#define PIN_DHT22             4       // GPIO 4 (Bidirectional 1-Wire, requires 10k pull-up)
#define DHTTYPE               DHT22   // AM2302 / DHT22

// B. Optical Flame Sensor (Dual Digital & Analog)
#define PIN_FLAME_DO          34      // GPIO 34 (Input-only, active LOW when flame detected)
#define PIN_FLAME_AO          35      // GPIO 35 (ADC1_CH7, safe when WiFi is active; <1500 = fire)
#define FLAME_ANALOG_THRESHOLD 1800   // Raw ADC threshold (0-4095; lower value = intense infrared)

// C. Dual IR Beam Sensors (Shelter Entry / Exit Occupancy Tracking)
#define PIN_IR_OUTER          33      // GPIO 33 (Outer doorway beam, active LOW)
#define PIN_IR_INNER          27      // GPIO 27 (Inner doorway beam, active LOW)
#define IR_DEBOUNCE_MS        350     // Milliseconds between gate pulses
#define IR_TIMEOUT_MS         2500    // Window for entry/exit sequence completion

// D. GSM 800 Module (SIM800L / SIM800C Cellular & SMS)
// Uses HardwareSerial UART2 (Serial2)
#define PIN_GSM_RX            16      // GPIO 16 (ESP32 RX2 connects to SIM800L TXD)
#define PIN_GSM_TX            17      // GPIO 17 (ESP32 TX2 connects to SIM800L RXD via divider/direct)
#define GSM_BAUD_RATE         9600    // Default SIM800L baud rate
#define EMERGENCY_SMS_PHONE   "+919845012345" // Primary rescue authority SMS destination

// E. Local Emergency Alarm Buzzer
#define PIN_BUZZER            13      // GPIO 13 (PWM / active high piezo driver)
#define BUZZER_PWM_CHANNEL    0
#define BUZZER_FREQ_HZ        2400    // Piercing alert tone frequency

// F. INMP441 I2S Digital Omnidirectional Microphone (LEO Voice Input)
// Connected to ESP32 I2S Port 0
#define I2S_MIC_PORT          I2S_NUM_0
#define PIN_I2S_MIC_SCK       14      // Serial Clock (BCLK)
#define PIN_I2S_MIC_WS        15      // Word Select (LRC / WS)
#define PIN_I2S_MIC_SD        32      // Serial Data (SD / DOUT)

// G. MAX98357A I2S 3W Class D Mono Amplifier (LEO Voice Output)
// Connected to ESP32 I2S Port 1
#define I2S_AMP_PORT          I2S_NUM_1
#define PIN_I2S_AMP_BCLK      26      // Bit Clock
#define PIN_I2S_AMP_LRC       25      // Left/Right Clock (Word Select)
#define PIN_I2S_AMP_DIN       22      // Data Input (DIN)

// H. Physical Interactive Buttons
#define PIN_LEO_PTT_BUTTON    21      // GPIO 21 (Push-To-Talk for LEO, internal PULLUP, active LOW)
#define PIN_SOS_BUTTON        19      // GPIO 19 (Emergency SOS Button, internal PULLUP, active LOW)

// I. Status LED
#define PIN_STATUS_LED        2       // GPIO 2 (Onboard blue LED / status heartbeat)

// ----------------------------------------------------------------------------
// 3. OPERATIONAL TIMING CONSTANTS
// ----------------------------------------------------------------------------
#define HEARTBEAT_INTERVAL_MS 30000   // Send heartbeat every 30 seconds
#define DHT_SAMPLE_INTERVAL_MS 10000  // Sample DHT22 every 10 seconds
#define FLAME_CHECK_INTERVAL_MS 100   // Flame polled at 10 Hz for sub-second reaction
#define GSM_STATUS_INTERVAL_MS 60000  // Query GSM network status every 60 seconds

#endif // SAFEHUB_CONFIG_H
