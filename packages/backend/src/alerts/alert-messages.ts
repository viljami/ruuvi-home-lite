import type { MessageServer } from "../sensor-messages.js";
import type { AlertSettings } from "./alert-service.js";

// The admin's messages about where alerts are mailed. The address is the
// admin's own: it is answered to the admin who asks and never broadcast.

export interface AlertKeeper {
  settings(): Promise<AlertSettings>;
  setEmail(email: string): Promise<string | null>;
}

const text = (value: unknown): string =>
  typeof value === "string" ? value : "";

export function registerAlertMessages(
  server: Pick<MessageServer, "addHandler">,
  alerts: AlertKeeper,
  isAdmin: (token: string) => boolean,
): void {
  const admin =
    (
      act: (request: Record<string, unknown>) => Promise<string | null>,
    ): Parameters<MessageServer["addHandler"]>[1] =>
    async (request, reply) => {
      if (!isAdmin(text(request.adminToken))) {
        reply({
          type: "error",
          message: "Admin authentication required or expired",
        });
        return;
      }
      const problem = await act(request);
      if (problem) reply({ type: "error", message: problem });
      else reply({ type: "alertSettings", ...(await alerts.settings()) });
    };

  server.addHandler(
    "getAlertSettings",
    admin(async () => null),
  );
  server.addHandler(
    "setAlertEmail",
    admin((request) => alerts.setEmail(text(request.email))),
  );
}
