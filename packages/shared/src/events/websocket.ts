import {
  SensorName,
  SensorReading,
  SensorReadingWithAge,
  AggregatedSensorData,
  TimeRange,
} from "../types/sensor.js";
import type { HealthReport } from "../health/sensor-health.js";
import type { AirPoint } from "../derived/air-days.js";
import type {
  EventKind,
  EventStatus,
  HomeEvent,
} from "../home-events/home-event.js";
import type { EventMute } from "../home-events/event-mute.js";
import type { HeatingReport } from "../heating/heating.js";

// Base message interface
export interface BaseMessage {
  type: string;
}

// Client to Server Messages
// The unusual things the sensors measured lately.
export interface GetEventsMessage extends BaseMessage {
  type: "getEvents";
}

// One sensor's hourly air quality scores for the last week.
export interface GetAirHistoryMessage extends BaseMessage {
  type: "getAirHistory";
  sensorMac: string;
}

export interface GetDataMessage extends BaseMessage {
  type: "getData";
  timeRange: TimeRange;
}

export interface GetSensorNamesMessage extends BaseMessage {
  type: "getSensorNames";
}

export interface GetLatestReadingsMessage extends BaseMessage {
  type: "getLatestReadings";
}

export interface AdminAuthMessage extends BaseMessage {
  type: "adminAuth";
  password: string;
}

export interface SetSensorNameMessage extends BaseMessage {
  type: "setSensorName";
  sensorMac: string;
  customName: string;
  adminToken: string;
}

export interface DeleteSensorNameMessage extends BaseMessage {
  type: "deleteSensorName";
  sensorMac: string;
  adminToken: string;
}

export interface SetSensorTagsMessage extends BaseMessage {
  type: "setSensorTags";
  sensorMac: string;
  tags: string[];
  adminToken: string;
}

export interface GetSensorHealthMessage extends BaseMessage {
  type: "getSensorHealth";
}

// The admin names, explains and resolves an event (home-events/event-edit).
export interface UpdateEventMessage extends BaseMessage {
  type: "updateEvent";
  adminToken: string;
  id: string;
  label?: string;
  cause?: string;
  note?: string;
  status?: EventStatus;
}

// The admin expects, or no longer expects, one kind of event from one
// sensor (home-events/event-mute).
export interface SetEventMuteMessage extends BaseMessage {
  type: "setEventMute";
  adminToken: string;
  sensorMac: string;
  kind: EventKind;
  muted: boolean;
  cause?: string;
}

// Where alerts are mailed: the admin's to read and to set.
export interface GetAlertSettingsMessage extends BaseMessage {
  type: "getAlertSettings";
  adminToken: string;
}

export interface SetAlertEmailMessage extends BaseMessage {
  type: "setAlertEmail";
  adminToken: string;
  email: string; // empty: no mail
}

// What the readings say about heating (shared/heating).
export interface GetHeatingMessage extends BaseMessage {
  type: "getHeating";
}

export type ClientMessage =
  | SetEventMuteMessage
  | GetHeatingMessage
  | UpdateEventMessage
  | GetAlertSettingsMessage
  | SetAlertEmailMessage
  | GetSensorHealthMessage
  | SetSensorTagsMessage
  | DeleteSensorNameMessage
  | GetDataMessage
  | GetAirHistoryMessage
  | GetEventsMessage
  | GetSensorNamesMessage
  | GetLatestReadingsMessage
  | AdminAuthMessage
  | SetSensorNameMessage;

// Server to Client Messages
export interface HistoricalDataMessage extends BaseMessage {
  type: "historicalData";
  data: AggregatedSensorData[];
  bucketSize: number;
  // Length of the time range in seconds; buckets older than now minus this
  // fall out of the chart.
  rangeSeconds: number;
  aggregated: boolean;
  timeRange: TimeRange;
  truncated?: boolean;
}

export interface SensorDataMessage extends BaseMessage {
  type: "sensorData";
  data: SensorReading;
}

export interface LatestReadingsMessage extends BaseMessage {
  type: "latestReadings";
  data: SensorReadingWithAge[];
  timestamp: number;
}

// The newest buckets (the open one and the one before it) for every sensor,
// computed by the server. Clients replace buckets with the same sensor and
// timestamp, so the chart never estimates aggregates itself.
export interface BucketUpdateMessage extends BaseMessage {
  type: "bucketUpdate";
  data: {
    timeRange: TimeRange;
    bucketSize: number;
    rangeSeconds: number;
    buckets: AggregatedSensorData[];
  };
}

export interface AdminAuthResultMessage extends BaseMessage {
  type: "adminAuthResult";
  success: boolean;
  token?: string;
  message?: string;
}

export interface SensorNamesMessage extends BaseMessage {
  type: "sensorNames";
  data: SensorName[]; // Array of SensorName objects
}

export interface SensorNameSetMessage extends BaseMessage {
  type: "sensorNameSet";
  success: boolean;
  sensorMac: string;
  customName: string;
}

export interface SensorNameDeletedMessage extends BaseMessage {
  type: "sensorNameDeleted";
  success: boolean;
  sensorMac: string;
}

// Sent on request, and to everyone when an event is new or has changed.
export interface EventsMessage extends BaseMessage {
  type: "events";
  data: HomeEvent[]; // oldest first
  // Which events the admin expects.
  muted?: EventMute[];
}

export interface AirHistoryMessage extends BaseMessage {
  type: "airHistory";
  sensorMac: string;
  bucketSeconds: number;
  points: AirPoint[];
}

// What may be wrong with the sensors or the gateway (shared/health). Sent on
// request, and to everyone when what is wrong changes.
export interface SensorHealthMessage extends BaseMessage {
  type: "sensorHealth";
  data: HealthReport;
  // While an update is giving older readings new values: how far it is.
  historyUpdatePercent?: number;
}

export interface ErrorMessage extends BaseMessage {
  type: "error";
  message: string;
  // The time window whose data could not be read, when that is what failed.
  timeRange?: TimeRange;
}

// Answered only to the admin who asked.
export interface AlertSettingsMessage extends BaseMessage {
  type: "alertSettings";
  email: string;
  // Whether the Pi has a mail server to send through (install.sh --mail).
  mailReady: boolean;
}

// Null while no sensor is tagged outdoor.
export interface HeatingMessage extends BaseMessage {
  type: "heating";
  data: HeatingReport | null;
}

export type ServerMessage =
  | HeatingMessage
  | AlertSettingsMessage
  | HistoricalDataMessage
  | SensorDataMessage
  | LatestReadingsMessage
  | BucketUpdateMessage
  | AdminAuthResultMessage
  | SensorNamesMessage
  | SensorNameSetMessage
  | SensorNameDeletedMessage
  | SensorHealthMessage
  | AirHistoryMessage
  | EventsMessage
  | ErrorMessage;

export type WebSocketMessage = ClientMessage | ServerMessage;

// Type guards
export function isClientMessage(
  message: WebSocketMessage,
): message is ClientMessage {
  return ["getData", "getSensorNames", "adminAuth", "setSensorName"].includes(
    message.type,
  );
}

export function isServerMessage(
  message: WebSocketMessage,
): message is ServerMessage {
  return [
    "historicalData",
    "sensorData",
    "latestReadings",
    "bucketUpdate",
    "adminAuthResult",
    "sensorNames",
    "sensorNameSet",
    "sensorNameDeleted",
    "sensorHealth",
    "airHistory",
    "events",
    "alertSettings",
    "heating",
    "error",
  ].includes(message.type);
}
