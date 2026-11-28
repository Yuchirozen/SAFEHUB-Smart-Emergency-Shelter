// src/services/deviceLocation.ts
// Device location management for SAFEHUB ESP32 nodes
// Stores and retrieves registered shelter/device location in Firebase RTDB with fallback to SEED shelters.

import { ref, get, set, onValue } from 'firebase/database';
import type { Unsubscribe } from 'firebase/database';
import { rtdb } from './firebase';
import type { DeviceLocationConfig } from '../types/fireAlert';

export const DEFAULT_DEVICE_LOCATION: DeviceLocationConfig = {
  deviceId: 'SAFEHUB_ESP32_01',
  shelterId: 'shelter_central_high',
  shelterName: 'Government Central High School Shelter',
  address: '14 MG Road, Ward 8, Central Zone',
  latitude: 12.9750,
  longitude: 77.5980,
  updatedAt: Date.now()
};

const LOCAL_STORAGE_KEY = 'safehub_device_location_SAFEHUB_ESP32_01';

/**
 * Retrieves the currently registered location for a device.
 * Checks: 1. Firebase RTDB /deviceLocations/{deviceId}
 *         2. Firebase RTDB /sensorData/{deviceId}/deviceLocation
 *         3. localStorage cache
 *         4. DEFAULT_DEVICE_LOCATION
 */
export async function getDeviceLocation(
  deviceId: string = 'SAFEHUB_ESP32_01'
): Promise<DeviceLocationConfig> {
  // 1. Try Firebase RTDB /deviceLocations/{deviceId}
  try {
    const locRef = ref(rtdb, `deviceLocations/${deviceId}`);
    const snap = await get(locRef);
    if (snap.exists() && snap.val()) {
      const data = snap.val();
      const resolved: DeviceLocationConfig = {
        deviceId,
        shelterId: data.shelterId || DEFAULT_DEVICE_LOCATION.shelterId,
        shelterName: data.shelterName || DEFAULT_DEVICE_LOCATION.shelterName,
        address: data.address || DEFAULT_DEVICE_LOCATION.address,
        latitude: typeof data.latitude === 'number' ? data.latitude : DEFAULT_DEVICE_LOCATION.latitude,
        longitude: typeof data.longitude === 'number' ? data.longitude : DEFAULT_DEVICE_LOCATION.longitude,
        updatedAt: data.updatedAt || Date.now(),
        updatedBy: data.updatedBy
      };
      if (typeof window !== 'undefined') {
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(resolved));
      }
      return resolved;
    }
  } catch (err) {
    // RTDB read error or permission denied, continue to fallback
  }

  // 2. Try nested under sensorData
  try {
    const nestedRef = ref(rtdb, `sensorData/${deviceId}/deviceLocation`);
    const snap = await get(nestedRef);
    if (snap.exists() && snap.val()) {
      const data = snap.val();
      return {
        deviceId,
        shelterId: data.shelterId || DEFAULT_DEVICE_LOCATION.shelterId,
        shelterName: data.shelterName || DEFAULT_DEVICE_LOCATION.shelterName,
        address: data.address || DEFAULT_DEVICE_LOCATION.address,
        latitude: typeof data.latitude === 'number' ? data.latitude : DEFAULT_DEVICE_LOCATION.latitude,
        longitude: typeof data.longitude === 'number' ? data.longitude : DEFAULT_DEVICE_LOCATION.longitude,
        updatedAt: data.updatedAt || Date.now()
      };
    }
  } catch {}

  // 3. Try localStorage cache
  if (typeof window !== 'undefined') {
    try {
      const cached = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (cached) {
        return JSON.parse(cached);
      }
    } catch {}
  }

  return DEFAULT_DEVICE_LOCATION;
}

/**
 * Updates the registered location for an edge device.
 * Writes to Firebase RTDB and local cache.
 */
export async function saveDeviceLocation(
  config: DeviceLocationConfig
): Promise<void> {
  const payload = {
    ...config,
    updatedAt: Date.now()
  };

  // Cache locally immediately
  if (typeof window !== 'undefined') {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(payload));
  }

  // Save to Firebase RTDB /deviceLocations
  try {
    const locRef = ref(rtdb, `deviceLocations/${config.deviceId}`);
    await set(locRef, payload);
  } catch (err) {
    console.warn('[DeviceLocation] Note: Saved to local store, RTDB write pending rule approval:', err);
  }

  // Also save a copy under sensorData/{deviceId}/deviceLocation for redundant access
  try {
    const nestedRef = ref(rtdb, `sensorData/${config.deviceId}/deviceLocation`);
    await set(nestedRef, payload);
  } catch {}
}

/**
 * Subscribes to real-time location changes for a device.
 */
export function subscribeDeviceLocation(
  deviceId: string = 'SAFEHUB_ESP32_01',
  callback: (loc: DeviceLocationConfig) => void
): Unsubscribe {
  const locRef = ref(rtdb, `deviceLocations/${deviceId}`);
  return onValue(
    locRef,
    (snapshot) => {
      if (snapshot.exists() && snapshot.val()) {
        const val = snapshot.val();
        callback({
          deviceId,
          shelterId: val.shelterId || DEFAULT_DEVICE_LOCATION.shelterId,
          shelterName: val.shelterName || DEFAULT_DEVICE_LOCATION.shelterName,
          address: val.address || DEFAULT_DEVICE_LOCATION.address,
          latitude: typeof val.latitude === 'number' ? val.latitude : DEFAULT_DEVICE_LOCATION.latitude,
          longitude: typeof val.longitude === 'number' ? val.longitude : DEFAULT_DEVICE_LOCATION.longitude,
          updatedAt: val.updatedAt || Date.now(),
          updatedBy: val.updatedBy
        });
      } else {
        // Fallback to local or default
        getDeviceLocation(deviceId).then(callback);
      }
    },
    (err) => {
      // On error, emit local/default
      getDeviceLocation(deviceId).then(callback);
    }
  );
}
