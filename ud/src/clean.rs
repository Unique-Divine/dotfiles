//! Preview first. A successful cleanup moves files to Trash, so the bytes
//! reported here are estimates of contents, not a change in free disk space.
use std::env;
use std::fs::{self, Metadata};
use std::io;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use anyhow::{Context, Result, bail, ensure};
use serde_json::json;

use crate::maintenance::Report;

struct Candidate {
    path: PathBuf,
    size: u64,
    identity: (u64, u64),
}

/// Count regular files once per path, without following dependency symlinks.
fn directory_size(root: &Path, device: u64) -> io::Result<u64> {
    let mut dirs = vec![root.to_owned()];
    let mut bytes = 0;
    while let Some(dir) = dirs.pop() {
        for entry in fs::read_dir(dir)? {
            let entry = entry?;
            let metadata = entry.metadata()?;
            if metadata.dev() != device {
                return Err(io::Error::other(
                    "dependency tree crosses a filesystem boundary",
                ));
            }
            if metadata.is_dir() {
                dirs.push(entry.path());
            } else if metadata.is_file() {
                bytes += metadata.len();
            }
        }
    }
    Ok(bytes)
}

fn identity(metadata: &Metadata) -> (u64, u64) {
    (metadata.dev(), metadata.ino())
}

fn move_to_trash(candidate: &Candidate) -> Result<()> {
    let path = &candidate.path;
    // An earlier discovery may be stale, especially during a package install.
    ensure!(
        path.canonicalize()? == *path
            && identity(&fs::symlink_metadata(path)?) == candidate.identity,
        "path changed during discovery"
    );
    if path.ends_with("node_modules") {
        ensure!(
            path.parent().is_some_and(project_manifest),
            "package.json no longer present"
        );
    }
    let result = Command::new("trash")
        .arg("--")
        .arg(path)
        .stdin(Stdio::null())
        .output()
        .context("could not start trash-cli")?;
    ensure!(
        result.status.success(),
        "trash exited with {}",
        result.status
    );
    match fs::symlink_metadata(path) {
        Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(err) => Err(err.into()),
        Ok(_) => bail!("path still exists after trash"),
    }
}

/// Cleaning a home directory must not revisit items already in Trash.
fn home_trash() -> Option<PathBuf> {
    let data = env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .filter(|dir| dir.is_absolute())
        .or_else(|| {
            env::var_os("HOME")
                .map(|home| PathBuf::from(home).join(".local/share"))
        })?;
    data.join("Trash").canonicalize().ok()
}

/// Mounted volumes use either .Trash/<uid> or .Trash-<uid>. Skip every
/// user's trash, including mounts below the selected directory.
fn is_trash(dir: &Path, home_trash: Option<&Path>) -> bool {
    if home_trash == Some(dir) || dir.ends_with(".Trash") {
        return true;
    }
    dir.file_name()
        .and_then(|name| name.to_str())
        .and_then(|name| name.strip_prefix(".Trash-"))
        .is_some_and(|uid| {
            !uid.is_empty() && uid.bytes().all(|b| b.is_ascii_digit())
        })
}

/// Installed tools and extensions often contain a package.json themselves.
fn tool_directory(dir: &Path) -> bool {
    [
        ".nvm",
        ".npm",
        ".npm-global",
        ".bun/install",
        "mise/installs",
        ".vscode-oss/extensions",
        "pnpm/global",
        "yarn/global",
        ".vscode/extensions",
        ".vscode-server/extensions",
        ".vscode-insiders/extensions",
        ".cursor/extensions",
        ".cursor-server/extensions",
        ".windsurf/extensions",
        ".local/share/nvim",
        "lib/node_modules",
    ]
    .iter()
    .any(|suffix| dir.ends_with(suffix))
}

fn project_manifest(dir: &Path) -> bool {
    fs::symlink_metadata(dir.join("package.json")).is_ok_and(|m| m.is_file())
}

fn discover(
    kind: &str,
    root: &Path,
    device: u64,
    trash: Option<&Path>,
    report: &mut Report,
) -> (Vec<Candidate>, usize) {
    let mut candidates = Vec::new();
    let mut dirs = vec![root.to_owned()];
    let mut failed = 0;
    let mut symlinks = 0;
    while let Some(dir) = dirs.pop() {
        let entries = match fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(err) => {
                report.warn("scan-failed", &format!("{}: {err}", dir.display()));
                failed += 1;
                continue;
            }
        };
        for entry in entries {
            let found =
                entry.and_then(|entry| Ok((entry.path(), entry.metadata()?)));
            let (path, metadata) = match found {
                Ok(pair) => pair,
                Err(err) => {
                    report.warn(
                        "entry-failed",
                        &format!("{}: {err}", dir.display()),
                    );
                    failed += 1;
                    continue;
                }
            };
            if metadata.is_symlink() {
                symlinks += 1;
                continue;
            }
            if metadata.dev() != device {
                report.warn(
                    "different-filesystem",
                    &format!("Skipping {}", path.display()),
                );
                continue;
            }
            if metadata.is_dir()
                && (is_trash(&path, trash)
                    || (kind == "deps" && tool_directory(&path)))
            {
                continue;
            }
            let size = if kind == "deps"
                && metadata.is_dir()
                && path.ends_with("node_modules")
            {
                if !project_manifest(&dir) {
                    report.warn(
                        "missing-manifest",
                        &format!(
                            "Skipping {} without a sibling package.json",
                            path.display()
                        ),
                    );
                    continue;
                }
                match directory_size(&path, device) {
                    Ok(bytes) => bytes,
                    Err(err) => {
                        report.warn(
                            "size-failed",
                            &format!("{}: {err}", path.display()),
                        );
                        failed += 1;
                        continue;
                    }
                }
            } else if kind == "zone"
                && metadata.is_file()
                && path
                    .as_os_str()
                    .as_encoded_bytes()
                    .ends_with(b":Zone.Identifier")
            {
                metadata.len()
            } else {
                if metadata.is_dir() {
                    dirs.push(path);
                }
                continue;
            };
            candidates.push(Candidate {
                path,
                size,
                identity: identity(&metadata),
            });
        }
    }
    candidates.sort_by(|a, b| a.path.cmp(&b.path));
    let count = candidates.len();
    report.step("discover", json!({
        "root": root.to_string_lossy(), "count": count,
        "skipped_symlinks": symlinks,
        "msg": format!("{}: {count} matches, {symlinks} symlinks skipped", root.display())
    }));
    (candidates, failed)
}

pub fn run(
    kind: &str,
    path: &Path,
    apply: bool,
    report: &mut Report,
) -> Result<()> {
    ensure!(matches!(kind, "deps" | "zone"), "unknown cleanup target");
    let root = path
        .canonicalize()
        .with_context(|| format!("cannot open {}", path.display()))?;
    ensure!(
        root.is_dir() && root.parent().is_some(),
        "select a directory below the filesystem root"
    );
    for parent in std::path::absolute(path)?.ancestors() {
        ensure!(
            !parent.is_symlink(),
            "cannot follow symlink {}",
            parent.display()
        );
    }

    let trash = home_trash();
    ensure!(
        !root.ancestors().any(|dir| is_trash(dir, trash.as_deref())),
        "cannot clean inside Trash"
    );
    if kind == "deps" {
        ensure!(
            !root
                .ancestors()
                .any(|p| p.ends_with("node_modules") || tool_directory(p)),
            "cannot clean inside dependencies or installed tools"
        );
    }
    let (candidates, mut failed) = discover(
        kind,
        &root,
        root.metadata()?.dev(),
        trash.as_deref(),
        report,
    );
    let count = candidates.len();
    let bytes: u64 = candidates.iter().map(|c| c.size).sum();
    let mut moved = 0;
    for candidate in candidates {
        let path = candidate.path.display();
        let outcome = if !apply {
            "preview"
        } else if let Err(error) = move_to_trash(&candidate) {
            report.warn("trash-failed", &format!("{path}: {error:#}"));
            failed += 1;
            "failed"
        } else {
            moved += 1;
            "trashed"
        };
        report.step("candidate", json!({
            "path": candidate.path.to_string_lossy(), "bytes": candidate.size,
            "outcome": outcome,
            "msg": format!("{outcome} {path} ({} bytes)", candidate.size)
        }));
    }
    report.step(
        "summary",
        json!({
            "count": count, "bytes": bytes, "moved": moved, "failed": failed,
            "msg": format!("{count} matches ({bytes} bytes), {moved} moved to Trash, {failed} errors")
        }),
    );
    ensure!(failed == 0, "cleanup incomplete ({failed} errors)");
    Ok(())
}
