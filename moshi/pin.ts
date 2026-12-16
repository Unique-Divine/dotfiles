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
  version: "0.4.83",
  sha256: {
    "moshi-hook_Linux_arm64.tar.gz":
      "21ab0d81c28517fe4ef53d36be381c2268d274d70b8449c9399e0038c820269e",
    "moshi-hook_Linux_x86_64.tar.gz":
      "b56c9229a3ec62c5dcd05ac32c49785f32f39b52895c72ff0a12c3b37fd1a084",
  },
}
