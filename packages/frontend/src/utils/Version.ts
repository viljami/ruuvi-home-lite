// Which build this browser is running. vite.config.ts writes both values in
// at build time, so a page kept open from before an update tells its own
// version, not the server's.

// "3.2.0 (5fbc687)": builds between two releases share the version number,
// and the commit tells them apart.
export function versionText(version?: string, commit?: string): string {
  if (!version) return "development";
  return commit ? `${version} (${commit})` : version;
}

export const appVersion = versionText(
  import.meta.env.VITE_APP_VERSION,
  import.meta.env.VITE_APP_COMMIT,
);
