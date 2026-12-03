use std::{collections::BTreeMap, path::Path};

use serde::{de::DeserializeOwned, Deserialize};

use super::Version;
use crate::build_info::SOURCE;

#[derive(Deserialize)]
pub(super) struct GithubRelease {
    tag_name: String,
    draft: bool,
    prerelease: bool,
    body: Option<String>,
    assets: Vec<GithubAsset>,
}

#[derive(Deserialize)]
struct GithubAsset {
    name: String,
    browser_download_url: String,
}

#[derive(Deserialize)]
struct Metadata {
    version: String,
    tag: String,
    commit: String,
    targets: Vec<String>,
    assets: BTreeMap<String, String>,
}

pub(crate) struct ReleaseAsset {
    pub(crate) url: String,
    pub(crate) sha256: String,
    pub(crate) commit: String,
}

impl GithubRelease {
    fn stable_version(&self) -> Option<Version> {
        let tag_version = self.tag_name.strip_prefix("herdr-ud/v")?;
        let version = Version::parse(tag_version)?;
        (!self.draft && !self.prerelease && tag_version == version.to_string()).then_some(version)
    }

    pub(super) fn notes(&self) -> &str {
        self.body.as_deref().unwrap_or_default().trim()
    }

    fn asset_url(&self, name: &str) -> Result<&str, String> {
        let mut matches = self.assets.iter().filter(|asset| asset.name == name);
        let asset = matches
            .next()
            .ok_or_else(|| format!("{} is missing release asset {name}", self.tag_name))?;
        let expected = format!(
            "https://github.com/{SOURCE}/releases/download/{}/{name}",
            self.tag_name
        );
        if matches.next().is_some() || asset.browser_download_url != expected {
            return Err(format!(
                "{} has an unexpected URL or duplicate for asset {name}",
                self.tag_name
            ));
        }
        Ok(&asset.browser_download_url)
    }

    pub(super) fn verified_asset(
        &self,
        version: &Version,
        platform: &str,
    ) -> Result<ReleaseAsset, String> {
        let (name, target) = match platform {
            "linux-x86_64" => ("herdr-linux-x86_64", "x86_64-unknown-linux-musl"),
            "linux-aarch64" => ("herdr-linux-aarch64", "aarch64-unknown-linux-musl"),
            "macos-x86_64" => ("herdr-macos-x86_64", "x86_64-apple-darwin"),
            "macos-aarch64" => ("herdr-macos-aarch64", "aarch64-apple-darwin"),
            "windows-x86_64" => ("herdr-windows-x86_64.zip", "x86_64-pc-windows-msvc"),
            _ => return Err(format!("Herdr UD has no release package for {platform}")),
        };
        let url = self.asset_url(name)?.to_owned();
        let metadata_url = self.asset_url("release-metadata.json")?;
        let checksums_url = self.asset_url("checksums.txt")?;
        let metadata: Metadata = json(&get(metadata_url)?, "release metadata")?;
        let sha256 = metadata.checksum(&self.tag_name, version, name, target)?;
        let checksums = get(checksums_url)?;
        let checksums = std::str::from_utf8(&checksums)
            .map_err(|err| format!("invalid checksums.txt: {err}"))?;
        verify_checksum_entry(checksums, name, sha256)?;
        Ok(ReleaseAsset {
            url,
            sha256: sha256.to_owned(),
            commit: metadata.commit,
        })
    }
}

impl Metadata {
    fn checksum(
        &self,
        tag: &str,
        version: &Version,
        name: &str,
        target: &str,
    ) -> Result<&str, String> {
        if self.tag != tag || self.version != version.to_string() || !lower_hex(&self.commit, 40) {
            return Err(format!(
                "release metadata does not match {tag} or lacks a valid source commit"
            ));
        }
        if !self.targets.iter().any(|value| value == target) {
            return Err(format!(
                "release metadata for {tag} does not list platform {target}"
            ));
        }
        self.assets
            .get(name)
            .filter(|hash| lower_hex(hash, 64))
            .map(String::as_str)
            .ok_or_else(|| format!("release metadata for {tag} lacks a valid SHA-256 for {name}"))
    }
}

fn lower_hex(value: &str, length: usize) -> bool {
    value.len() == length
        && value
            .bytes()
            .all(|byte| b"0123456789abcdef".contains(&byte))
}

fn verify_checksum_entry(checksums: &str, name: &str, hash: &str) -> Result<(), String> {
    let mut matches = checksums.lines().filter_map(|line| {
        let (digest, asset) = line.split_once("  ")?;
        (asset == name).then_some(digest)
    });
    if matches.next() != Some(hash) || matches.next().is_some() {
        return Err(format!(
            "checksums.txt does not match release metadata for {name}"
        ));
    }
    Ok(())
}

pub(super) fn latest() -> Result<(Version, GithubRelease), String> {
    let mut latest = None;
    for page in 1.. {
        let url =
            format!("https://api.github.com/repos/{SOURCE}/releases?per_page=100&page={page}");
        let response = request(&url, &["--include".as_ref()])?;
        let (body, has_next) = split_release_page(&response)?;
        let releases: Vec<GithubRelease> = json(body, "GitHub release list")?;
        for release in releases {
            let Some(version) = release.stable_version() else {
                continue;
            };
            if latest
                .as_ref()
                .is_none_or(|(highest, _)| &version > highest)
            {
                latest = Some((version, release));
            }
        }
        if !has_next {
            break;
        }
    }
    latest.ok_or_else(|| format!("no published stable Herdr UD releases in {SOURCE}"))
}

pub(crate) fn asset_for_version(version: &str, platform: &str) -> Result<ReleaseAsset, String> {
    let parsed = Version::parse(version)
        .filter(|parsed| parsed.to_string() == version)
        .ok_or_else(|| format!("no published Herdr UD package for {version}; set HERDR_REMOTE_BINARY or install a matching Herdr on the remote host"))?;
    let url = format!("https://api.github.com/repos/{SOURCE}/releases/tags/herdr-ud%2Fv{version}");
    let release: GithubRelease = json(&get(&url)?, "GitHub release by tag")?;
    if release.stable_version().as_ref() != Some(&parsed) {
        return Err(format!(
            "GitHub did not return the published stable Herdr UD release {version}"
        ));
    }
    release.verified_asset(&parsed, platform)
}

fn split_release_page(mut response: &[u8]) -> Result<(&[u8], bool), String> {
    // Proxies can add a CONNECT response before GitHub's headers.
    while response.starts_with(b"HTTP/") {
        let end = response
            .windows(4)
            .position(|bytes| bytes == b"\r\n\r\n")
            .ok_or("GitHub release list response is missing its HTTP headers")?;
        let headers = String::from_utf8_lossy(&response[..end]);
        response = &response[end + 4..];
        if !response.starts_with(b"HTTP/") {
            let has_next = headers.lines().any(|line| {
                line.split_once(':').is_some_and(|(name, value)| {
                    name.eq_ignore_ascii_case("link")
                        && value
                            .split(',')
                            .any(|link| link.trim_end().ends_with("rel=\"next\""))
                })
            });
            return Ok((response, has_next));
        }
    }
    Err("GitHub release list response is missing its HTTP headers".into())
}

fn json<T: DeserializeOwned>(body: &[u8], description: &str) -> Result<T, String> {
    serde_json::from_slice(body).map_err(|err| format!("invalid {description}: {err}"))
}

fn get(url: &str) -> Result<Vec<u8>, String> {
    request(url, &[])
}

pub(crate) fn download(asset: &ReleaseAsset, path: &Path) -> Result<(), String> {
    request(&asset.url, &["--output".as_ref(), path.as_os_str()])?;
    crate::checksum::verify_sha256(path, &asset.sha256)
        .map_err(|err| format!("downloaded update checksum verification failed: {err}"))
}

fn request(url: &str, args: &[&std::ffi::OsStr]) -> Result<Vec<u8>, String> {
    let mut command = crate::noninteractive_process::curl_command();
    command.args([
        "-q",
        "--silent",
        "--show-error",
        "--fail",
        "--proto",
        "=https",
        "--proto-redir",
        "=https",
        "--connect-timeout",
        "10",
        "--max-time",
        "120",
        "--user-agent",
        "Herdr-UD",
    ]);
    if url.starts_with("https://github.com/") {
        command.arg("--location");
    }
    let output = command
        .args(args)
        .arg(url)
        .output()
        .map_err(|err| format!("could not fetch {url}: {err}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("could not fetch {url}: {}", stderr.trim()));
    }
    Ok(output.stdout)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stable_tags_exclude_drafts_prereleases_and_unrelated_tags() {
        let release = |tag, draft, prerelease| GithubRelease {
            tag_name: String::from(tag),
            draft,
            prerelease,
            body: None,
            assets: Vec::new(),
        };
        for candidate in [
            release("herdr/v99.0.0", false, false),
            release("herdr-ud/v99.0.0", true, false),
            release("herdr-ud/v99.0.0", false, true),
            release("herdr-ud/v99.0.0-rc.1", false, false),
            release("herdr-ud/v01.0.0", false, false),
            release("herdr-ud/v+1.0.0", false, false),
            release("herdr-ud/v1.0.0+build", false, false),
        ] {
            assert_eq!(candidate.stable_version(), None);
        }
        assert!(
            release("herdr-ud/v0.9.10", false, false).stable_version()
                > release("herdr-ud/v0.9.9", false, false).stable_version()
        );
    }

    #[test]
    fn pagination_follows_next_links_in_the_origin_response() {
        let response = b"HTTP/1.1 200 Connection established\r\n\r\nHTTP/2 200\r\nLink: <https://api.github.com/?page=2>; rel=\"next\", <https://api.github.com/?page=8>; rel=\"last\"\r\n\r\n[]";
        assert_eq!(
            split_release_page(response).unwrap(),
            (b"[]".as_slice(), true)
        );
        let response =
            b"HTTP/2 200\r\nlink: <https://api.github.com/?page=1>; rel=\"prev\"\r\n\r\n[]";
        assert!(!split_release_page(response).unwrap().1);
    }

    #[test]
    fn asset_urls_are_pinned_to_repository_tag_and_name() {
        let release = GithubRelease {
            tag_name: "herdr-ud/v0.9.9".into(),
            draft: false,
            prerelease: false,
            body: None,
            assets: vec![GithubAsset {
                name: "checksums.txt".into(),
                browser_download_url:
                    "https://github.com/other/dotfiles/releases/download/herdr-ud/v0.9.9/checksums.txt"
                        .into(),
            }],
        };
        assert!(release.asset_url("checksums.txt").is_err());
        assert!(release.asset_url("herdr-linux-x86_64").is_err());
    }

    #[test]
    fn checksum_manifest_requires_exactly_one_matching_entry() {
        assert!(verify_checksum_entry("ab  herdr\ncd  other\n", "herdr", "ab").is_ok());
        assert!(verify_checksum_entry("ab  herdr\nxx  herdr\n", "herdr", "ab").is_err());
        assert!(verify_checksum_entry("xx  herdr\n", "herdr", "ab").is_err());
    }
}
