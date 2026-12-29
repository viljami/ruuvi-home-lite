import { describe, expect, it, vi } from "vitest";
import {
  newPassword,
  readRole,
  removeAnalysis,
  setUpAnalysis,
} from "../src/analysis/analysis-users.js";

const client = () => ({
  expect: vi.fn(async () => ({ status: 200, body: null })),
});
const API = "/_plugins/_security/api";

describe("users for OpenSearch Dashboards", () => {
  it("lets the reader read the Ruuvi indices and change nothing", () => {
    const role = JSON.stringify(readRole(["ruuvi-*"]));
    expect(role).toContain('"index_patterns":["ruuvi-*"]');
    expect(role).toContain('"read"');
    for (const action of ["write", "delete", "indices_all", "crud", "manage"]) {
      expect(role).not.toContain(action);
    }
  });

  it("creates the role, Dashboards' own user and the person's user", async () => {
    const edgewit = client();
    const passwords = await setUpAnalysis(edgewit, ["ruuvi-*"], {
      server: "S",
      viewer: "V",
    });
    expect(passwords).toEqual({ server: "S", viewer: "V" });
    expect(edgewit.expect.mock.calls).toEqual([
      ["PUT", `${API}/roles/ruuvi_read`, readRole(["ruuvi-*"])],
      [
        "PUT",
        `${API}/internalusers/kibanaserver`,
        { password: "S", opendistro_security_roles: ["kibana_server"] },
      ],
      [
        "PUT",
        `${API}/internalusers/analyst`,
        {
          password: "V",
          opendistro_security_roles: ["kibana_user", "ruuvi_read"],
        },
      ],
    ]);
  });

  it("makes passwords of its own, different each time", async () => {
    const passwords = await setUpAnalysis(client(), ["ruuvi-*"]);
    expect(passwords.server).not.toBe(passwords.viewer);
    expect(newPassword()).toMatch(/^Rh1-[\w-]{24}$/);
  });

  it("removes the users before the role, and minds no missing one", async () => {
    const edgewit = client();
    await removeAnalysis(edgewit);
    expect(edgewit.expect.mock.calls).toEqual([
      ["DELETE", `${API}/internalusers/analyst`, undefined, [404]],
      ["DELETE", `${API}/internalusers/kibanaserver`, undefined, [404]],
      ["DELETE", `${API}/roles/ruuvi_read`, undefined, [404]],
    ]);
  });
});
