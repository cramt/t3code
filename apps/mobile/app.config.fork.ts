import type { ExpoConfig } from "expo/config";

/**
 * The fork's sideloaded build (FORK.md, "Car mode") when T3CODE_FORK_BUILD=1. It keeps the
 * production identity (name, package, scheme, icons) so it replaces the official app in
 * place, on a personal phone only. Everything that would reach back to T3's services for
 * this package is turned off.
 */
export function applyForkBuild(
  config: ExpoConfig,
  env: Readonly<Record<string, string | undefined>>,
): ExpoConfig {
  if (env.T3CODE_FORK_BUILD !== "1") return config;
  return {
    ...config,
    // T3's EAS update channel ships JS bundles built from upstream, which would replace the
    // fork's bundle (and car mode with it) on the next launch.
    updates: { ...config.updates, enabled: false },
    android: {
      ...config.android,
      // app.t3.codes' assetlinks.json lists T3's signing key, not the debug key this build
      // is signed with, so verification would fail anyway.
      intentFilters: [],
    },
    extra: { ...config.extra, forkBuild: true },
  };
}
