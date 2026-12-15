import { defineConfig } from "vitest/config";
import { resolve } from "path";

// Runs against a real NATS server (MQTT + JetStream) and a real Edgewit.
// See tests-integration/README.md.
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests-integration/**/*.test.ts"],
    testTimeout: 60000,
    hookTimeout: 60000,
  },
  resolve: {
    alias: { "@ruuvi-home/shared": resolve(__dirname, "../shared/src") },
  },
});
