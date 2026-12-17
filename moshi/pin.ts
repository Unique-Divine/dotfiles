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
  version: "0.4.77",
  sha256: {
    "moshi-hook_Linux_arm64.tar.gz":
      "35175e81512311a65654c629ffc7eb5bdf111d6c40c379c4a453ceda72837a3d",
    "moshi-hook_Linux_x86_64.tar.gz":
      "a92f7b9dcc1411a7d2a354f6d0292b3a4d41455fbe51962e2a5b321ba890c85d",
  },
}
