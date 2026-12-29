# Edgewit findings and improvements

What Ruuvi Home Lite needs that Edgewit (the OpenSearch-compatible engine it
indexes into) does not have yet, or does slowly. Each row is a candidate
Edgewit improvement. OpenSearch is the reference for how it should behave.
Add a row whenever this project works around Edgewit.

Edgewit version: `2.0.0`. Workload: 20 RuuviTags, about 15.6
readings per second, about 490 million readings a year, kept for 3 years.

## Missing OpenSearch features

| # | OpenSearch feature | What Ruuvi Home Lite does instead | Where |
| --- | --- | --- | --- |
| 8 | Metrics endpoint | Health comes from `_cluster/health`, `_cat/indices` and the backend's own ingest counters at `/api/health`. | `server.ts` |

## Resolved

| # | OpenSearch feature | Now |
| --- | --- | --- |
| 1 | Index State Management: delete an index once it reaches an age; rollover | Edgewit 2.0.0-alpha.51 takes `index.data.retention` and `index.timestamp_field` from Amazon OpenSearch Serverless (#141, #144). All readings are in one index, `ruuvi-readings`, which Edgewit expires by `timestamp`. The monthly indices and the backend's daily delete job are gone. |
| 2 | Index templates and auto-create on write | Not needed: the one readings index is created at startup, and the rollup job creates its own index. |
| 3 | Aliases | Not needed: searches name the one index. |
| 4 | `_delete_by_query` | Edgewit 2.0.0 has it. Readings still expire only by age; dropping one sensor or a time range is now one request, but nothing here needs it yet. |
| 5 | `top_hits` aggregation or field `collapse` | Edgewit 2.0.0 has both (ADR 0017, #153). The latest reading of every recent sensor is one `terms` aggregation with a `top_hits` (`edgewit/queries.ts`), not one search per sensor. |
| 6 | `_msearch` | Edgewit 2.0.0 has it. Sensors quiet since the rollups' watermark get their newest reading from one `_msearch` (`edgewit/edgewit-store.ts`). |
| 7 | Index rollups (`_plugins/_rollup/jobs`) | Edgewit 2.0.0-alpha.51 has them (#142). A continuous job, `ruuvi-hourly`, replaces the backend's own hourly rollups and their reconcile. Like OpenSearch's, a continuous job rolls up each hour once and never again, so the backend creates it only once ingest has caught up, and rebuilds it if a reading arrives for an hour it already rolled up. |
| 13 | Retention on a rollup index ([edgewit#146](https://github.com/viljami/edgewit/issues/146)) | Edgewit 2.0.0 gives a rollup target `index.timestamp_field: timestamp.date_histogram` (ADR 0018). The backend sets `RETENTION_DAYS` on `ruuvi-hourly` once the job has created it, so summaries expire like the readings. A target created by an earlier Edgewit refuses the setting; the backend then rebuilds the rollups once (`rollup/rollup-keeper.ts`). |
| 14 | Epoch seconds on the rollup index (#146) | Not a bug: OpenSearch's rollup target maps the timestamp as a plain `date` too (ADR 0018). Every `range` sends `"format": "epoch_second"`, which works on both indices. |

## Edgewit 30

Ruuvi Home Lite 3.2.0 moves from Edgewit 19.7.0 to 30.3.0. Nothing had to
change for it: the integration tests pass unchanged, and Edgewit's upgrade
notes for 20 to 30 change nothing on disk. Edgewit 30 adds what the
analysis features build on: OpenSearch Dashboards 3.10 (10.0), alerting and
notifications (10.0), transforms (22.5) and anomaly detection (23.0).

| # | Finding | What Ruuvi Home Lite does |
| --- | --- | --- |
| 15 | `_bulk` `index` on an existing id replaces the document, as in OpenSearch | The background update of stored readings (`backfill/`) relies on it: 27,000 readings written again in about 15 s on a PC, while searches and ingest carry on. |
| 16 | A rollup job cannot gain a metric after it is created (as in OpenSearch) | A job that lacks a metric the views ask for is deleted and created again (`rollup/rollup-keeper.ts`); the views read the readings meanwhile. |

## Performance at this scale

Measured on 4 x86 cores and 15 GB of RAM, with Edgewit built from source in
release mode. The data was synthetic: 20 tags, one reading per tag every
1.285 s, 2 days, 2.69 million documents with the readings mapping. Expect a
Raspberry Pi 5 to be slower.

| # | Measurement | Result | Why it matters here |
| --- | --- | --- | --- |
| 9 | Aggregation speed: `terms` on `sensorMac`, then `date_histogram`, then `avg`, `min` and `max` on two fields | 1 hour (56k documents): 20 to 50 ms. 1 day (1.35M): 190 to 220 ms. 2 days (2.69M): 340 to 420 ms. That is about 7 to 8 million documents per second. | Cost grows with the documents in range. At that rate a year (about 490M documents) takes about a minute, so the long views read rollups (row 7). With the backend's own rollups, before Edgewit had rollup jobs, over the same 2.69M readings: rolling up 49 hours took 240 ms, and the week, month and year views from rollups took 17, 5 and 3 ms. |
| 10 | Disk per document | About 95 bytes (256 MB for 2.69M documents, 12 numeric and keyword fields) | About 47 GB a year and 140 GB over 3 years for 20 tags |
| 11 | Bulk ingest, one client, 5,000 documents per `_bulk` | About 19,000 documents per second | Sets how fast `make reindex` replays 3 years, about 1.5 billion messages |
| 12 | Memory | The Edgewit memory benchmark stops at 1 million documents | This workload grows to about 1.5 billion. Memory at that size is not measured yet. |

## Not needed here

| OpenSearch feature | Why Ruuvi Home Lite does not need it |
| --- | --- |
| Snapshots | The JetStream stream is the source of truth. Edgewit is rebuilt by replaying it, never restored from a backup. |
| Scripted updates (Painless) | Sensor names moved to a NATS key-value bucket. |

## After these improvements

A reproducible speed comparison of Edgewit, OpenSearch, Elasticsearch and
Quickwit, published as a blog post:
[viljami/edgewit#140](https://github.com/viljami/edgewit/issues/140).
