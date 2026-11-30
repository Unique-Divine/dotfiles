/**
 * The moshi-hook release that `just moshi-install`, and so `just sync`,
 * installs on every Linux machine.
 *
 * To bump it, set `version` to the release in
 * https://cdn.getmoshi.app/hook/latest/version.txt and copy the two Linux
 * hashes from https://cdn.getmoshi.app/hook/v<version>/checksums.txt. The
 * vendor removes old releases from the CDN, so a stale pin stops installing
 * on new machines; machines already on the pin are unaffected.
 */
export interface MoshiPin {
  /** Exact release, without the leading `v`. */
  version: string
  /** SHA-256 of each release archive, keyed by its file name. */
  sha256: Record<string, string>
}

export const moshiHookPin: MoshiPin = {
  version: "0.4.68",
  sha256: {
    "moshi-hook_Linux_arm64.tar.gz":
      "1856fdb95e3972617d9194a7a3676da1c1774a4b62adba264b9a6afd20edf81c",
    "moshi-hook_Linux_x86_64.tar.gz":
      "6c157d2c035085ce5786fb3c62422062d34fca9ea491aab42ec483a40a00acc6",
  },
}
