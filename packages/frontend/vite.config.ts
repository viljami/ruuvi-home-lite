import { defineConfig } from "vite";
import { resolve } from "path";
import { execFileSync } from "child_process";
import { readFileSync } from "fs";

const { version } = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "../../package.json"), "utf8"),
) as { version: string };

// The image build has no git history, so it is given GIT_COMMIT instead.
function buildCommit(): string {
  const given = process.env.GIT_COMMIT;
  // As short as the image's sha-<commit> tag.
  if (given) return given.replace(/^([0-9a-f]{7})[0-9a-f]{33}$/, "$1");
  try {
    return execFileSync(
      "git",
      ["describe", "--always", "--dirty", "--abbrev=7", "--exclude=*"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim();
  } catch {
    return "";
  }
}

export default defineConfig({
  root: ".",
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: true,
    target: "es2020",
  },
  server: {
    port: 3000,
    host: true,
    open: false,
  },
  preview: {
    port: 4000,
    host: true,
  },
  resolve: {
    alias: {
      "@ruuvi-home/shared": resolve(
        import.meta.dirname,
        "../shared/src/index.ts",
      ),
      "@": resolve(import.meta.dirname, "src"),
    },
  },
  define: {
    "import.meta.vitest": "undefined",
    "import.meta.env.VITE_APP_VERSION": JSON.stringify(version),
    "import.meta.env.VITE_APP_COMMIT": JSON.stringify(buildCommit()),
  },
  test: {
    globals: true,
    environment: "jsdom",
    setupFiles: [],
    include: ["src/**/*.{test,spec}.{js,ts}"],
    exclude: ["node_modules", "dist"],
  },
  optimizeDeps: {
    include: [],
  },
});
