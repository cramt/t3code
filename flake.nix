{
  description = "cramt's unofficial T3 Code fork: dev shells";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  # Node only: engines.node wants 26.15.1 (https://github.com/NixOS/nixpkgs/pull/603772),
  # which nixos-unstable lacks, and bumping nixpkgs would move playwright-driver
  # past the lockfile. Drop this once nixos-unstable has the engines.node version.
  inputs.nixpkgs-node.url = "github:NixOS/nixpkgs/ef998bb84eaf7bb55e3aeecb6768d59da99b0b9a";

  outputs =
    { nixpkgs, nixpkgs-node, ... }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
      ];
      forAllSystems =
        f:
        nixpkgs.lib.genAttrs systems (
          system:
          f (
            import nixpkgs {
              inherit system;
              config = {
                allowUnfree = true;
                android_sdk.accept_license = true;
              };
            }
          )
        );
    in
    {
      devShells = forAllSystems (
        pkgs:
        let
          # Versions mirror package.json (engines.node) and React Native's
          # gradle/libs.versions.toml; bump them together on upstream syncs.
          # 36 stays for libraries that pin their own SDK (react-native-menu
          # asks for build-tools 36.0.0 in release builds).
          android = pkgs.androidenv.composeAndroidPackages {
            platformVersions = [
              "36"
              "37"
            ];
            buildToolsVersions = [
              "36.0.0"
              "37.0.0"
            ];
            includeNDK = true;
            ndkVersions = [ "27.1.12297006" ];
            cmakeVersions = [ "3.22.1" ];
          };
          sdkRoot = "${android.androidsdk}/libexec/android-sdk";

          common = with pkgs; [
            nixpkgs-node.legacyPackages.${pkgs.stdenv.hostPlatform.system}.nodejs_26
            # nixpkgs trails packageManager by a few patches; pnpm switches itself
            # to the pinned version (manage-package-manager-versions).
            pnpm
            cargo
            rustc
            python3
            gnumake
            gcc
            pkg-config
            git
            # `vp run lint:mobile` requires both once Kotlin sources exist.
            ktlint
            detekt
          ];

          # Web browser tests launch Playwright's Chromium; the downloaded build
          # can't run on NixOS. nixpkgs' driver must match the lockfile's
          # playwright version (checked on sync, see FORK.md).
          playwrightBrowsers = pkgs.playwright-driver.browsers.override {
            withFirefox = false;
            withWebkit = false;
          };

          # vp ships in node_modules (vite-plus); there is no nixpkgs package.
          vpOnPath = ''
            export PATH="$PWD/node_modules/.bin:$PATH"
            export PLAYWRIGHT_BROWSERS_PATH=${playwrightBrowsers}
            export PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=true
          '';
        in
        {
          default = pkgs.mkShell {
            packages = common;
            shellHook = vpOnPath;
          };

          android = pkgs.mkShell {
            packages = common ++ [
              pkgs.jdk17
              android.androidsdk
            ];
            ANDROID_HOME = sdkRoot;
            ANDROID_SDK_ROOT = sdkRoot;
            ANDROID_NDK_ROOT = "${sdkRoot}/ndk/27.1.12297006";
            JAVA_HOME = pkgs.jdk17.home;
            # Native module unit tests run Robolectric's Android 16 runtime on a Java 21
            # toolchain; Gradle finds it with -Porg.gradle.java.installations.fromEnv=JDK21.
            JDK21 = pkgs.jdk21.home;
            # Gradle's downloaded aapt2 is a generic-linux binary that NixOS
            # can't exec without nix-ld; point it at the SDK's patched one.
            GRADLE_OPTS = "-Dorg.gradle.project.android.aapt2FromMavenOverride=${sdkRoot}/build-tools/37.0.0/aapt2";
            shellHook = vpOnPath;
          };
        }
      );
    };
}
