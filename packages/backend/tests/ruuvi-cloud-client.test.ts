import { describe, expect, it, vi } from "vitest";
import { RuuviCloudClient } from "../src/cloud/ruuvi-cloud-client.js";
import { RUUVI_BLE_DATA } from "./fixtures/gateway.js";

const answer = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status }));
const client = (fetchImpl: any) =>
  new RuuviCloudClient("1/secret", "https://cloud.test", fetchImpl);

describe("RuuviCloudClient", () => {
  it("lists the account's sensors", async () => {
    const fetchImpl = answer(200, {
      result: "success",
      data: { sensors: [{ sensor: "AA:BB:CC:DD:EE:FF" }, { sensor: "x" }, {}] },
    });
    expect(await client(fetchImpl).sensors()).toEqual(["aa:bb:cc:dd:ee:ff"]);
    const [url, init] = fetchImpl.mock.calls[0] as any;
    expect(url).toMatch("https://cloud.test/sensors-dense");
    expect(init.headers).toEqual({ authorization: "Bearer 1/secret" });
  });

  it("reads history, leaving out malformed measurements", async () => {
    const good = { timestamp: 1000, data: RUUVI_BLE_DATA, gwmac: "x", rssi: -5 };
    const fetchImpl = answer(200, {
      result: "success",
      data: {
        maxHistoryDays: 730,
        measurements: [good, { timestamp: "1", data: "" }, null],
      },
    });
    expect(
      await client(fetchImpl).history("aa:bb:cc:dd:ee:ff", 900, 1800),
    ).toEqual({ measurements: [good], maxHistoryDays: 730 });
    const url = new URL((fetchImpl.mock.calls[0] as any)[0]);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      sensor: "AA:BB:CC:DD:EE:FF",
      since: "900",
      until: "1800",
      limit: "144000",
      sort: "asc",
      mode: "mixed",
    });
  });

  it.each([
    [401, { result: "error", code: "ER_UNAUTHORIZED" }, "unauthorized"],
    [429, { result: "error" }, "throttled"],
    [403, { result: "error", code: "ER_FORBIDDEN" }, "unavailable"],
    [500, "oops", "unavailable"],
    [200, { result: "error" }, "unavailable"],
    [200, { result: "success", data: {} }, "unavailable"],
  ])("answers %i %j as %s, without the token", async (status, body, kind) => {
    const failure = await client(answer(status, body))
      .sensors()
      .catch((e: any) => e);
    expect(failure.kind).toBe(kind);
    expect(String(failure)).not.toContain("secret");
  });

  it("reports a network failure as unavailable", async () => {
    const down = vi.fn(async () => Promise.reject(new Error("no route")));
    await expect(client(down).sensors()).rejects.toMatchObject({
      kind: "unavailable",
    });
  });
});
