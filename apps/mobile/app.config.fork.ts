import type { ExpoConfig } from "expo/config";

// The fork's own sideloadable build (FORK.md, "Car mode"). It installs next to the store
// app, so it needs its own identity, and TRADEMARK.md rules out T3's name and icons.
const FORK_BUILD = {
  appName: "Codefork (unofficial)",
  scheme: "codefork",
  androidPackage: "io.github.cramt.codefork",
  backgroundColor: "#1F7A4D",
  icon: "./assets/fork/fork-icon.png",
  foreground: "./assets/fork/fork-icon-foreground.png",
  splash: "./assets/fork/fork-splash-icon.png",
  notificationIcon: "./assets/fork/fork-notification-icon.png",
} as const;

type Plugin = NonNullable<ExpoConfig["plugins"]>[number];

function overridePlugin(plugin: Plugin): Plugin {
  if (!Array.isArray(plugin)) return plugin;
  const [name, options] = plugin as [string, Record<string, unknown> | undefined];
  switch (name) {
    case "expo-notifications":
      return [
        name,
        { ...options, icon: FORK_BUILD.notificationIcon, color: FORK_BUILD.backgroundColor },
      ];
    case "expo-splash-screen": {
      const android = {
        image: FORK_BUILD.splash,
        imageWidth: 288,
        dark: { image: FORK_BUILD.splash },
      };
      return [
        name,
        {
          ...options,
          image: FORK_BUILD.icon,
          dark: { ...(options?.dark as object), image: FORK_BUILD.icon },
          android,
        },
      ];
    }
    case "expo-quick-actions":
      return [
        name,
        {
          androidIcons: {
            shortcut_icon: {
              foregroundImage: FORK_BUILD.foreground,
              backgroundColor: FORK_BUILD.backgroundColor,
            },
          },
        },
      ];
    default:
      return plugin;
  }
}

/** Rewrites the production config into the fork's build when T3CODE_FORK_BUILD=1. */
export function applyForkBuild(
  config: ExpoConfig,
  env: Readonly<Record<string, string | undefined>>,
): ExpoConfig {
  if (env.T3CODE_FORK_BUILD !== "1") return config;
  return {
    ...config,
    name: FORK_BUILD.appName,
    scheme: FORK_BUILD.scheme,
    icon: FORK_BUILD.icon,
    // T3's EAS update channel serves bundles built for the official app, never this one.
    updates: { ...config.updates, enabled: false },
    android: {
      ...config.android,
      icon: FORK_BUILD.icon,
      package: FORK_BUILD.androidPackage,
      adaptiveIcon: {
        backgroundColor: FORK_BUILD.backgroundColor,
        foregroundImage: FORK_BUILD.foreground,
        monochromeImage: FORK_BUILD.foreground,
      },
      // app.t3.codes' assetlinks.json does not list this package, so verification would fail.
      intentFilters: [],
    },
    plugins: config.plugins?.map(overridePlugin),
    extra: { ...config.extra, forkBuild: true },
  };
}
