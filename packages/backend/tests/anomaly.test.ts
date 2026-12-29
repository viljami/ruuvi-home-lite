import { describe, expect, it, vi } from "vitest";
import type { HomeEvent } from "@ruuvi-home/shared";
import { AnomalyService } from "../src/anomaly/anomaly-service.js";
import {
  DETECTOR_VERSION,
  DetectorKeeper,
  detectorBody,
  DETECTORS,
  type DetectorState,
} from "../src/anomaly/detectors.js";
import {
  parseResults,
  parseUsual,
  resultsQuery,
  usualQuery,
} from "../src/anomaly/results.js";

const API = "/_plugins/_anomaly_detection/detectors";
const MAC = "c1:00:00:00:00:04";

type Answer = { status: number; body: any };
// An Edgewit that answers by method and path; the first match wins.
function edgewit(answers: [RegExp, Answer | (() => Answer)][]) {
  const calls: [string, string, unknown][] = [];
  const send = vi.fn(async (method: string, path: string, body?: unknown) => {
    calls.push([method, path, body]);
    const found = answers.find(([pattern]) =>
      pattern.test(`${method} ${path}`),
    );
    const answer = found?.[1] ?? { status: 200, body: {} };
    return typeof answer === "function" ? answer() : answer;
  });
  return { send, expect: send, calls };
}

const memory = <T>(value: T) => ({
  value,
  read: vi.fn(async () => value),
  write: vi.fn(async (next: T) => {
    value = next;
  }),
});

describe("the detectors' definitions", () => {
  it("give every sensor a model of its own and leave Ruuvi Cloud out", () => {
    const body = detectorBody(DETECTORS[0]!, "ruuvi-readings") as any;
    expect(body.category_field).toEqual(["sensorMac"]);
    expect(body.indices).toEqual(["ruuvi-readings"]);
    expect(body.feature_attributes.map((f: any) => f.feature_name)).toEqual([
      "temperature",
      "humidity",
    ]);
    expect(body.filter_query.bool.must_not).toEqual([
      { term: { source: "cloud" } },
    ]);
  });

  it("watch only Ruuvi Airs for air", () => {
    const body = detectorBody(DETECTORS[1]!, "ruuvi-readings") as any;
    expect(body.filter_query.bool.filter).toEqual([
      { exists: { field: "co2" } },
    ]);
  });
});

describe("DetectorKeeper", () => {
  it("makes the detectors, starts them and has them look back once", async () => {
    let made = 0;
    const client = edgewit([
      [
        /POST .*detectors\/_search/,
        { status: 200, body: { hits: { hits: [] } } },
      ],
      [
        /POST .*detectors$/,
        () => ({ status: 201, body: { _id: `d${++made}` } }),
      ],
    ]);
    const state = memory<DetectorState | null>(null);
    const keeper = new DetectorKeeper(
      client,
      state,
      "ruuvi-readings",
      () => 86_400_000 * 40,
    );
    expect(await keeper.ensure()).toEqual({ climate: "d1", air: "d2" });
    expect(state.write).toHaveBeenCalledWith({
      climate: { id: "d1", version: DETECTOR_VERSION },
      air: { id: "d2", version: DETECTOR_VERSION },
    });
    const starts = client.calls.filter(
      ([, path]) => path === `${API}/d1/_start`,
    );
    expect(starts.map(([, , body]) => body)).toEqual([
      undefined,
      { start_time: 86_400_000 * 10, end_time: 86_400_000 * 40 },
    ]);
  });

  it("leaves running detectors alone", async () => {
    const client = edgewit([
      [/GET .*_profile/, { status: 200, body: { state: "RUNNING" } }],
    ]);
    const state = memory<DetectorState | null>({
      climate: { id: "a", version: DETECTOR_VERSION },
      air: { id: "b", version: DETECTOR_VERSION },
    });
    const keeper = new DetectorKeeper(client, state, "ruuvi-readings");
    expect(await keeper.ensure()).toEqual({ climate: "a", air: "b" });
    expect(client.calls.every(([method]) => method === "GET")).toBe(true);
    expect(state.write).not.toHaveBeenCalled();
  });

  it("starts a stopped detector again", async () => {
    const client = edgewit([
      [/GET .*_profile/, { status: 200, body: { state: "DISABLED" } }],
    ]);
    const state = memory<DetectorState | null>({
      climate: { id: "a", version: DETECTOR_VERSION },
      air: { id: "b", version: DETECTOR_VERSION },
    });
    await new DetectorKeeper(client, state, "ruuvi-readings").ensure();
    expect(client.calls).toContainEqual(["POST", `${API}/a/_start`, undefined]);
  });

  it("replaces one that is gone, of an older version or of the same name", async () => {
    const client = edgewit([
      [/GET .*\/gone\/_profile/, { status: 404, body: null }],
      [
        /POST .*detectors\/_search/,
        {
          status: 200,
          body: {
            hits: {
              hits: [
                { _id: "stale", _source: { name: "ruuvi-climate" } },
                { _id: "other", _source: { name: "someone-elses" } },
              ],
            },
          },
        },
      ],
      [/POST .*detectors$/, { status: 201, body: { _id: "new" } }],
    ]);
    const state = memory<DetectorState | null>({
      climate: { id: "gone", version: DETECTOR_VERSION },
      air: { id: "old", version: DETECTOR_VERSION - 1 },
    });
    const ids = await new DetectorKeeper(
      client,
      state,
      "ruuvi-readings",
    ).ensure();
    expect(ids).toEqual({ climate: "new", air: "new" });
    expect(client.calls).toContainEqual([
      "POST",
      `${API}/stale/_stop`,
      undefined,
    ]);
    expect(client.calls).toContainEqual(
      ["DELETE", `${API}/stale`, undefined, [404]].slice(0, 3),
    );
    expect(client.calls.some(([, path]) => path.includes("/other"))).toBe(
      false,
    );
  });

  it("waits with a detector that Edgewit will not make yet", async () => {
    const client = edgewit([
      [
        /POST .*detectors\/_search/,
        { status: 200, body: { hits: { hits: [] } } },
      ],
      [/POST .*detectors$/, { status: 400, body: { error: {} } }],
    ]);
    const state = memory<DetectorState | null>(null);
    expect(
      await new DetectorKeeper(client, state, "ruuvi-readings").ensure(),
    ).toEqual({});
  });
});

const hit = (start: number, score: number, detector = "d1") => ({
  _source: {
    detector_id: detector,
    entity: [{ name: "sensorMac", value: MAC }],
    anomaly_score: score,
    data_start_time: start * 1000,
    data_end_time: (start + 600) * 1000,
    feature_data: [
      { feature_name: "temperature", data: 70 },
      { feature_name: "humidity", data: null },
    ],
  },
});

describe("the detectors' results", () => {
  it("are asked for by detector, score and time", () => {
    const query = resultsQuery(["d1"], 1000) as any;
    expect(query.query.bool.filter).toEqual([
      { terms: { detector_id: ["d1"] } },
      { range: { anomaly_score: { gte: 2 } } },
      { range: { data_end_time: { gte: 1_000_000 } } },
    ]);
  });

  it("become scored intervals; what cannot be read is left out", () => {
    const body = {
      hits: { hits: [hit(600, 3), hit(1200, 3, "unknown"), { _source: {} }] },
    };
    expect(parseResults(body, { d1: "climate" })).toEqual([
      {
        kind: "climate",
        sensorMac: MAC,
        start: 600,
        end: 1200,
        score: 3,
        values: [{ name: "temperature", value: 70 }],
      },
    ]);
    expect(parseResults(null, {})).toEqual([]);
  });

  it("ask what was usual the day before", () => {
    const query = usualQuery(MAC, ["temperature"], 100_000) as any;
    expect(query.query.bool.filter[1]).toEqual({
      range: { timestamp: { gte: 13_600, lt: 100_000 } },
    });
    expect(
      parseUsual({
        aggregations: { temperature: { value: 21 }, co2: { value: null } },
      }),
    ).toEqual({ temperature: 21 });
  });
});

describe("AnomalyService", () => {
  const setup = (
    events: HomeEvent[] = [],
    idle = true,
    prepare?: (event: HomeEvent) => Promise<HomeEvent>,
  ) => {
    const client = edgewit([
      [
        /results\/_search/,
        {
          status: 200,
          body: { hits: { hits: [hit(600, 2.2), hit(1200, 3.1)] } },
        },
      ],
      [
        /ruuvi-readings\/_search/,
        {
          status: 200,
          body: { aggregations: { temperature: { value: 21.4 } } },
        },
      ],
    ]);
    const store = memory<HomeEvent[]>(events);
    const onChange = vi.fn();
    const service = new AnomalyService(
      client,
      { ensure: vi.fn(async () => ({ climate: "d1" })) },
      store,
      {
        readingsIndex: "ruuvi-readings",
        eventsIndex: "ruuvi-events",
        idle: () => idle,
        onChange,
        now: () => 100_000,
        ...(prepare ? { prepare } : {}),
      },
    );
    return { client, store, onChange, service };
  };

  it("lets a new event be resolved as it is found", async () => {
    const { store, service } = setup([], true, async (event) => ({
      ...event,
      status: "resolved",
      expected: true,
    }));
    await service.refresh();
    const [event] = await service.current();
    expect(event).toMatchObject({ status: "resolved", expected: true });
    expect(store.write).toHaveBeenCalledWith([event]);
  });

  it("makes an event of new results, with what was usual, and tells", async () => {
    const { client, store, onChange, service } = setup();
    await service.refresh();
    const [event] = await service.current();
    expect(event).toMatchObject({
      id: "climate-c10000000004-600",
      start: 600,
      end: 1800,
      score: 3.1,
      status: "open",
      values: [{ name: "temperature", value: 70, usual: 21.4 }],
    });
    expect(store.write).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith([event], [event]);
    expect(client.calls).toContainEqual([
      "PUT",
      `/ruuvi-events/_doc/${event!.id}`,
      event,
    ]);
  });

  it("says nothing when it finds nothing new", async () => {
    const { store, onChange, service } = setup();
    await service.refresh();
    await service.refresh();
    expect(store.write).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("does not look while the app is catching up", async () => {
    const { client, service } = setup([], false);
    await service.refresh();
    expect(client.calls).toEqual([]);
  });

  const known = (id: string): HomeEvent => ({
    id,
    kind: "climate",
    sensorMac: "c1:00:00:00:00:09",
    start: 50,
    end: 100,
    score: 3,
    values: [],
    status: "open",
  });
  const resolve = (event: HomeEvent): HomeEvent => ({
    ...event,
    status: "resolved",
  });

  it("keeps an event resolved that was resolved during a look", async () => {
    const { service, store, onChange } = setup(
      [known("old")],
      true,
      async (event) => {
        await service.update("old", resolve);
        return event;
      },
    );
    await service.refresh();
    const events = await service.current();
    expect(events.map((e) => [e.id, e.status])).toEqual([
      ["old", "resolved"],
      ["climate-c10000000004-600", "open"],
    ]);
    expect(store.write).toHaveBeenLastCalledWith(events);
    expect(onChange.mock.lastCall![0]).toEqual(events);
  });

  it("keeps both of two changes made at once", async () => {
    const { service, onChange } = setup([known("a"), known("b")]);
    await Promise.all([
      service.update("a", resolve),
      service.update("b", resolve),
    ]);
    const statuses = (events: HomeEvent[]) => events.map((e) => e.status);
    expect(statuses(await service.current())).toEqual(["resolved", "resolved"]);
    expect(statuses(onChange.mock.lastCall![0])).toEqual([
      "resolved",
      "resolved",
    ]);
  });

  it("keeps what people change, and tells", async () => {
    const { onChange, service, store } = setup();
    await service.refresh();
    const [event] = await service.current();
    const changed = await service.update(event!.id, (e) => ({
      ...e,
      label: "Sauna",
    }));
    expect(changed?.label).toBe("Sauna");
    expect((await store.read())[0]?.label).toBe("Sauna");
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(await service.update("nope", (e) => e)).toBeNull();
  });
});
