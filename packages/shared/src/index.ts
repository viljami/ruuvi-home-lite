// Export all types
export * from "./types/sensor.js";

// Values worked out from readings
export * from "./derived/index.js";
export * from "./health/index.js";
export * from "./home-events/index.js";
export * from "./alerts/index.js";
export * from "./heating/index.js";
export * from "./sensor-colors/index.js";

// Export all events
export * from "./events/websocket.js";

// Re-export for convenience
export type {
  SensorReading,
  SensorReadingWithAge,
  ExtendedSensorReading,
  ExtendedSensorReadingWithAge,
  AggregatedSensorData,
  RawSensorData,
  SensorDataPoint,
  SensorMetadata,
  SensorName,
  TimeRange,
  SensorBucketUpdate,
  ChartBounds,
  ChartArea,
  ChartScale,
} from "./types/sensor.js";

export type {
  BaseMessage,
  ClientMessage,
  ServerMessage,
  WebSocketMessage,
  GetDataMessage,
  GetSensorNamesMessage,
  GetLatestReadingsMessage,
  AdminAuthMessage,
  SetSensorNameMessage,
  HistoricalDataMessage,
  SensorDataMessage,
  LatestReadingsMessage,
  BucketUpdateMessage,
  AdminAuthResultMessage,
  SensorNamesMessage,
  SensorNameSetMessage,
  SensorNameDeletedMessage,
} from "./events/websocket.js";

export { isClientMessage, isServerMessage } from "./events/websocket.js";
