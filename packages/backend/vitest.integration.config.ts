import { defineConfig } from "vitest/config";
import { resolve } from "path";

// Runs against a real NATS server (MQTT + JetStream) and a real Edgewit.
// See tests-integration/README.md.
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests-integration/**/*.test.ts"],
    fileParallelism: false, // the files share one stream
    testTimeout: 60000,
    hookTimeout: 60000,
  },
  resolve: {
    alias: { "@ruuvi-home/shared": resolve(import.meta.dirname, "../shared/src") },
  },
});
