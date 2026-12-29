import type {
  ErrorMessage,
  SensorNameDeletedMessage,
  SensorNameSetMessage,
  SensorNamesMessage,
} from "@ruuvi-home/shared";
import type { SensorNameOperation, SensorService } from "./sensor-service.js";
import type { MessageHandler } from "./web-server.js";

// The dashboard's messages about sensor names and tags. Every change is
// the admin's (the service checks the token) and is then sent to everyone.
// Sensors' colours travel in the same message; the caller sends it again
// with the returned `broadcastNames` when a new sensor was given one.

export interface MessageServer {
  addHandler(type: string, handler: MessageHandler): void;
  broadcast(message: object): void;
}

const text = (value: unknown): string =>
  typeof value === "string" ? value : "";

const failure = (message: string): ErrorMessage => ({ type: "error", message });

export function registerSensorMessages(
  server: MessageServer,
  service: SensorService,
): { broadcastNames: () => Promise<void> } {
  const names = async (): Promise<SensorNamesMessage> => ({
    type: "sensorNames",
    data: await service.getSensorNames(),
  });

  const broadcastNames = async (): Promise<void> => {
    try {
      server.broadcast(await names());
    } catch (error) {
      console.error("Failed to broadcast sensor names:", error);
    }
  };

  // Answers the admin, then tells everyone when something changed.
  const change =
    (
      act: (request: Record<string, unknown>) => Promise<SensorNameOperation>,
      done?: (result: SensorNameOperation) => object,
    ): MessageHandler =>
    async (request, reply) => {
      const result = await act(request);
      if (!result.success) {
        reply(failure(result.message ?? "Failed"));
        return;
      }
      if (done) reply(done(result));
      await broadcastNames();
    };

  server.addHandler("getSensorNames", async (_request, reply) => {
    try {
      reply(await names());
    } catch (error) {
      console.error("Error getting sensor names:", error);
      reply(failure("Failed to retrieve sensor names"));
    }
  });

  server.addHandler(
    "setSensorName",
    change(
      (request) =>
        service.setSensorName(
          text(request.sensorMac),
          text(request.customName),
          text(request.adminToken),
        ),
      (result): SensorNameSetMessage => ({
        type: "sensorNameSet",
        success: true,
        sensorMac: result.sensorMac!,
        customName: result.customName!,
      }),
    ),
  );

  server.addHandler(
    "deleteSensorName",
    change(
      (request) =>
        service.deleteSensorName(
          text(request.sensorMac),
          text(request.adminToken),
        ),
      (result): SensorNameDeletedMessage => ({
        type: "sensorNameDeleted",
        success: true,
        sensorMac: result.sensorMac!,
      }),
    ),
  );

  server.addHandler(
    "setSensorTags",
    change((request) =>
      service.setSensorTags(
        text(request.sensorMac),
        request.tags,
        text(request.adminToken),
      ),
    ),
  );

  return { broadcastNames };
}
