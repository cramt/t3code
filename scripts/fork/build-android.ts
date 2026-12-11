// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- Fork-only dev scripts; plain Node keeps them easy to rebuild after an upstream sync.
// Builds the fork's standalone Android APK (FORK.md, "Car mode"): JS bundled in, release
// build type, signed with the debug key for sideloading. Run inside `nix develop .#android`.
//
//   vp run fork:android            # arm64-v8a, the ABI of every recent phone
//   FORK_ANDROID_ABIS=arm64-v8a,x86_64 vp run fork:android
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const repo = NodePath.resolve(NodeURL.fileURLToPath(import.meta.url), "../../..");
const mobile = NodePath.join(repo, "apps/mobile");
const android = NodePath.join(mobile, "android");
const abis = process.env.FORK_ANDROID_ABIS ?? "arm64-v8a";

const env = {
  ...process.env,
  T3CODE_FORK_BUILD: "1",
  APP_VARIANT: "production",
  // Updates are off in the fork build, so the fingerprint runtime version buys nothing.
  MOBILE_VERSION_POLICY: "appVersion",
  T3CODE_IOS_PERSONAL_TEAM: "0",
  EXPO_NO_GIT_STATUS: "1",
  CI: "1",
  NODE_ENV: "production",
};

const run = (command: string, args: string[], cwd: string) => {
  console.log(`\n$ ${command} ${args.join(" ")}`);
  NodeChildProcess.execFileSync(command, args, { cwd, env, stdio: "inherit" });
};

if (!process.env.ANDROID_HOME) {
  throw new Error("ANDROID_HOME is unset. Run this inside `nix develop .#android`.");
}
const tracked = NodeChildProcess.execFileSync("git", ["ls-files", "apps/mobile/android"], {
  cwd: repo,
  encoding: "utf8",
});
if (tracked.trim())
  throw new Error("apps/mobile/android has tracked files; prebuild would wipe them.");

run("vp", ["exec", "expo", "prebuild", "--clean", "--platform", "android", "--no-install"], mobile);
run("./gradlew", ["app:assembleRelease", `-PreactNativeArchitectures=${abis}`], android);

const apk = NodePath.join(android, "app/build/outputs/apk/release/app-release.apk");
const sizeMb = (NodeFS.statSync(apk).size / 1024 / 1024).toFixed(1);
console.log(`\nBuilt ${apk} (${sizeMb} MB)`);
console.log(`Install: adb install -r ${NodePath.relative(process.cwd(), apk)}`);
