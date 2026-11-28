// src/types/fireAlert.ts
// Data contracts for SAFEHUB Automatic Fire Alert & Emergency Notification System

export type FireIncidentStatus = 'ACTIVE' | 'RESOLVED';

export interface DeviceLocationConfig {
  deviceId: string;
  shelterId: string;
  shelterName: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  updatedAt: number;
  updatedBy?: string;
}

export interface FireIncidentNotificationState {
  telegram: {
    sent: boolean;
    sentAt?: number;
    messageId?: number;
    error?: string | null;
  };
  inApp: {
    broadcast: boolean;
    alertId?: string;
    broadcastAt?: number;
  };
  push: {
    status: 'delivered' | 'pending_fcm_configuration' | 'disabled';
    tokenCount?: number;
  };
}

export interface FireIncident {
  id: string; // e.g. "FIRE_INC_1732281234567"
  deviceId: string; // "SAFEHUB_ESP32_01"
  type: 'FIRE';
  status: FireIncidentStatus;
  detectedAt: number;
  resolvedAt: number | null;
  deviceLocation: {
    shelterId?: string;
    shelterName: string;
    address: string;
    latitude: number | null;
    longitude: number | null;
  };
  flameSensor: {
    detected: boolean;
    raw: number | null;
    status: string;
    analogRaw?: number | null;
  };
  notifications: FireIncidentNotificationState;
  notes?: string;
}

export interface FireAlertTriggerPayload {
  incidentId: string;
  deviceId: string;
  detectedAt: number;
  location: {
    shelterName: string;
    address: string;
    latitude: number | null;
    longitude: number | null;
  };
  flameSensor: {
    detected: boolean;
    raw: number | null;
    status: string;
  };
}
