import { randomBytes } from "node:crypto";
import type { EdgewitResponse } from "../edgewit/client.js";

// Users for OpenSearch Dashboards on a PC or Mac (analysis/README.md):
// one that Dashboards itself signs in with, and one for the person, who may
// read the Ruuvi indices and keep dashboards, and nothing else. The app's
// own admin user is never given to Dashboards: its console can delete
// indices.

export interface SecurityClient {
  expect(
    method: string,
    path: string,
    body?: unknown,
    alsoOk?: number[],
  ): Promise<EdgewitResponse>;
}

const API = "/_plugins/_security/api";

// Edgewit takes the name of Dashboards' server user from its settings; this
// is the default, as in OpenSearch. Under another name its requests would
// be sent to a tenant and refused.
export const SERVER_USER = "kibanaserver";
export const VIEWER_USER = "analyst";
export const READ_ROLE = "ruuvi_read";

// Reading and searching the Ruuvi indices, and what Dashboards asks about
// an index before it shows it. No writing, no deleting, no settings.
export function readRole(
  indexPatterns: readonly string[],
): Record<string, unknown> {
  return {
    cluster_permissions: [
      "cluster_composite_ops_ro",
      // Questions in SQL and PPL; they read through the same index rights.
      "cluster:admin/opensearch/ql/sql/query",
      "cluster:admin/opensearch/ppl",
    ],
    index_permissions: [
      {
        index_patterns: [...indexPatterns],
        allowed_actions: [
          "read",
          "indices:admin/mappings/get",
          "indices:admin/resolve/index",
          "indices:monitor/settings/get",
          "indices:data/read/field_caps*",
        ],
      },
      { index_patterns: ["*"], allowed_actions: ["indices:admin/get"] },
    ],
  };
}

// Long, random, and with what Edgewit's password rules ask for.
export function newPassword(): string {
  return `Rh1-${randomBytes(18).toString("base64url")}`;
}

export interface AnalysisPasswords {
  server: string;
  viewer: string;
}

// Creates the role and both users, or gives existing ones new passwords.
export async function setUpAnalysis(
  client: SecurityClient,
  indexPatterns: readonly string[],
  passwords: AnalysisPasswords = {
    server: newPassword(),
    viewer: newPassword(),
  },
): Promise<AnalysisPasswords> {
  await client.expect(
    "PUT",
    `${API}/roles/${READ_ROLE}`,
    readRole(indexPatterns),
  );
  await client.expect("PUT", `${API}/internalusers/${SERVER_USER}`, {
    password: passwords.server,
    opendistro_security_roles: ["kibana_server"],
  });
  await client.expect("PUT", `${API}/internalusers/${VIEWER_USER}`, {
    password: passwords.viewer,
    opendistro_security_roles: ["kibana_user", READ_ROLE],
  });
  return passwords;
}

// Removes both users and the role. What is not there is left alone.
export async function removeAnalysis(client: SecurityClient): Promise<void> {
  for (const path of [
    `internalusers/${VIEWER_USER}`,
    `internalusers/${SERVER_USER}`,
    `roles/${READ_ROLE}`,
  ]) {
    await client.expect("DELETE", `${API}/${path}`, undefined, [404]);
  }
}
