# Edgewit findings and improvements

What Ruuvi Home Lite needs that Edgewit (the OpenSearch-compatible engine it
indexes into) does not have yet, or does slowly. Each row is a candidate
Edgewit improvement. OpenSearch is the reference for how it should behave.
Add a row whenever this project works around Edgewit.

Edgewit version: `main` at `02965d8`. Workload: 20 RuuviTags, about 15.6
readings per second, about 490 million readings a year, kept for 3 years.

## Missing OpenSearch features

| # | OpenSearch feature | What Ruuvi Home Lite does instead | Where |
| --- | --- | --- | --- |
| 1 | Index State Management: delete an index once it reaches an age; rollover. A smaller alternative is `index.data.retention` (1 to 3650 days), which OpenSearch Serverless time-series collections take on index create, `_settings` and index templates; open-source OpenSearch does not have it. | One index per UTC month. A daily job lists `ruuvi-readings-*` and deletes the months that fell out of the window. | `edgewit/readings-index.ts`, `retention-job.ts` |
| 2 | Index templates and auto-create on write | The backend creates each month's index, with its mapping, before it writes to it. On a replay it creates past months too. | `edgewit/edgewit-store.ts` |
| 3 | Aliases | Searches go to the wildcard `ruuvi-readings-*`. | `edgewit/edgewit-store.ts` |
| 4 | `_delete_by_query` | Only whole months can be deleted. There is no way to drop one sensor or a time range. | none |
| 5 | `top_hits` aggregation or field `collapse` | The latest reading per sensor costs one `terms` aggregation plus one sorted search per sensor: 21 requests for 20 tags. | `edgewit/queries.ts` |
| 6 | `_msearch` | The per-sensor searches in row 5 are sent one by one. | `edgewit/edgewit-store.ts` |
| 7 | Index rollups (`_plugins/_rollup/jobs`: a scheduled job keeps a `date_histogram` plus `terms` summary index, and aggregations on it are rewritten to read the summaries) or transforms. OpenSearch materialized views are not this: they are SQL over external data such as S3, run by Spark. | The backend keeps hourly rollups in `ruuvi-hourly-YYYY.MM`: one document per sensor per hour with count, sum, minimum and maximum. It recomputes the hours that got new readings every 10 seconds, and at startup compares readings and rollups hour by hour. The week, month and year views and the list of sensors read the rollups. | `rollup/` |
| 8 | Metrics endpoint | Health comes from `_cluster/health`, `_cat/indices` and the backend's own ingest counters at `/api/health`. | `server.ts` |

## Performance at this scale

Measured on 4 x86 cores and 15 GB of RAM, with Edgewit built from source in
release mode. The data was synthetic: 20 tags, one reading per tag every
1.285 s, 2 days, 2.69 million documents with the readings mapping. Expect a
Raspberry Pi 5 to be slower.

| # | Measurement | Result | Why it matters here |
| --- | --- | --- | --- |
| 9 | Aggregation speed: `terms` on `sensorMac`, then `date_histogram`, then `avg`, `min` and `max` on two fields | 1 hour (56k documents): 20 to 50 ms. 1 day (1.35M): 190 to 220 ms. 2 days (2.69M): 340 to 420 ms. That is about 7 to 8 million documents per second. | Cost grows with the documents in range. At that rate a year (about 490M documents) takes about a minute, so the long views read rollups (row 7). Over the same 2.69M readings: rolling up 49 hours took 240 ms, and the week, month and year views from rollups took 17, 5 and 3 ms. |
| 10 | Disk per document | About 95 bytes (256 MB for 2.69M documents, 12 numeric and keyword fields) | About 47 GB a year and 140 GB over 3 years for 20 tags |
| 11 | Bulk ingest, one client, 5,000 documents per `_bulk` | About 19,000 documents per second | Sets how fast `make reindex` replays 3 years, about 1.5 billion messages |
| 12 | Memory | The Edgewit memory benchmark stops at 1 million documents | This workload grows to about 1.5 billion. The M4 soak charts RSS against the document count. |

## Not needed here

| OpenSearch feature | Why Ruuvi Home Lite does not need it |
| --- | --- |
| Snapshots | The JetStream stream is the source of truth. Edgewit is rebuilt by replaying it, never restored from a backup. |
| Scripted updates (Painless) | Sensor names moved to a NATS key-value bucket. |

## After these improvements

A reproducible speed comparison of Edgewit, OpenSearch, Elasticsearch and
Quickwit, published as a blog post:
[viljami/edgewit#140](https://github.com/viljami/edgewit/issues/140).
