//! Exercise the compiled CLI against real files. Every move stays in a
//! disposable XDG home on the same filesystem as the test workspace.
use std::fs;
use std::os::unix::fs::{PermissionsExt, symlink};
use std::path::Path;
use std::process::Command;

use serde_json::Value;
use tempfile::tempdir;

fn clean(
    home: &Path,
    kind: &str,
    root: &Path,
    apply: bool,
    success: bool,
) -> Value {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_ud"));
    cmd.env_clear()
        .env("HOME", home)
        .env("PATH", "/usr/bin:/bin")
        .env("XDG_DATA_HOME", home.join("data"))
        .env("BOKU_RUNLOG", "0")
        .args(["clean", kind])
        .arg(root)
        .arg("--json");
    if apply {
        cmd.arg("--run");
    }
    let output = cmd.output().unwrap();
    assert_eq!(output.status.success(), success, "{output:?}");
    let result: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(result["ok"], success, "{result}");
    result
}

fn summary(result: &Value) -> &Value {
    result["steps"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["name"] == "summary")
        .unwrap()
}

#[test]
fn deps_moves_only_top_level_matches_and_preserves_lockfiles() {
    let temp = tempdir().unwrap();
    let home = temp.path();
    let project = home.join("my project");
    let modules = project.join("node_modules");
    let nested = modules.join("pkg/node_modules");
    fs::create_dir_all(&nested).unwrap();
    fs::write(nested.join("index.js"), b"abc").unwrap();
    fs::write(modules.join("package.json"), b"{}").unwrap();
    fs::write(project.join("package.json"), b"{}").unwrap();
    fs::write(project.join("bun.lock"), b"lock").unwrap();
    fs::create_dir(project.join("node_modules_old")).unwrap();
    let other = home.join("other");
    fs::create_dir_all(other.join("node_modules")).unwrap();
    symlink(&other, project.join("linked")).unwrap();
    symlink(&other, modules.join("link")).unwrap();
    symlink(&project, home.join("link")).unwrap();
    clean(home, "deps", &home.join("link"), false, false);
    clean(
        home,
        "deps",
        &project.join("linked/node_modules"),
        false,
        false,
    );
    let preview = clean(home, "deps", &project, false, true);
    assert_eq!(summary(&preview)["count"], 1);
    assert_eq!(summary(&preview)["bytes"], 5);
    assert!(nested.exists());
    if !Path::new("/usr/bin/trash").exists() {
        return;
    }

    let applied = clean(home, "deps", &project, true, true);
    assert_eq!(summary(&applied)["moved"], 1);
    assert!(!modules.exists());
    assert!(
        home.join("data/Trash/files/node_modules/pkg/node_modules/index.js")
            .is_file()
    );
    assert!(project.join("node_modules_old").is_dir());
    assert!(other.join("node_modules").is_dir());
    assert!(project.join("bun.lock").is_file());
    let retry = clean(home, "deps", &project, true, true);
    assert_eq!(summary(&retry)["count"], 0);
}

#[test]
fn zone_requires_exact_suffix_and_regular_file() {
    let temp = tempdir().unwrap();
    let home = temp.path();
    let project = home.join("test");
    fs::create_dir_all(project.join("directory:Zone.Identifier")).unwrap();
    let zone = project.join("-file with spaces:Zone.Identifier");
    fs::write(&zone, b"stream").unwrap();
    let keep = project.join("Zone.Identifier.old");
    fs::write(&keep, b"keep").unwrap();
    symlink(&keep, project.join("link:Zone.Identifier")).unwrap();
    let preview = clean(home, "zone", &project, false, true);
    assert_eq!(summary(&preview)["count"], 1);
    assert_eq!(summary(&preview)["bytes"], 6);
    assert!(zone.is_file());
    if !Path::new("/usr/bin/trash").exists() {
        return;
    }
    clean(home, "zone", &project, true, true);
    assert!(!zone.exists());
    assert!(
        home.join("data/Trash/files/-file with spaces:Zone.Identifier")
            .is_file()
    );
    assert!(keep.is_file());
    assert!(project.join("link:Zone.Identifier").is_symlink());
    let retry = clean(home, "zone", home, true, true);
    assert_eq!(summary(&retry)["count"], 0);
}

#[test]
fn incomplete_scan_reports_failure_alongside_accessible_matches() {
    let temp = tempdir().unwrap();
    let home = temp.path();
    let project = home.join("test");
    let private = project.join("unreadable");
    fs::create_dir_all(&private).unwrap();
    fs::create_dir(project.join("node_modules")).unwrap();
    fs::write(project.join("package.json"), b"{}").unwrap();
    fs::set_permissions(&private, fs::Permissions::from_mode(0o000)).unwrap();
    if fs::read_dir(&private).is_err() {
        let apply = Path::new("/usr/bin/trash").exists();
        let result = clean(home, "deps", &project, apply, false);
        assert_eq!(summary(&result)["moved"], u8::from(apply));
        assert_eq!(project.join("node_modules").exists(), !apply);
        assert_eq!(summary(&result)["count"], 1);
        assert_eq!(summary(&result)["failed"], 1);
        assert_eq!(result["warnings"][0]["code"], "scan-failed");
    }
    fs::set_permissions(&private, fs::Permissions::from_mode(0o700)).unwrap();
}

#[test]
fn volume_trash_stays_intact_across_repeated_scans() {
    let temp = tempdir().unwrap();
    let home = temp.path();
    let volume = home.join("mounted volume");
    let projects = [
        volume.join(".Trash/1000/files/project"),
        volume.join(".Trash-1000/files/project"),
    ];
    for project in &projects {
        fs::create_dir_all(project.join("node_modules")).unwrap();
        fs::write(project.join("package.json"), b"{}").unwrap();
        fs::write(project.join("item:Zone.Identifier"), b"stream").unwrap();
    }
    let regular = volume.join(".Trash-backup/node_modules");
    fs::create_dir_all(&regular).unwrap();
    fs::write(volume.join(".Trash-backup/package.json"), b"{}").unwrap();
    let apply = Path::new("/usr/bin/trash").exists();
    for kind in ["deps", "zone"] {
        for project in &projects {
            let result = clean(home, kind, project, true, false);
            assert!(result["error"].as_str().unwrap().contains("inside Trash"));
        }
        let first = clean(home, kind, &volume, apply, true);
        let count = u8::from(kind == "deps");
        assert_eq!(summary(&first)["count"], count);
        let retry = clean(home, kind, &volume, apply, true);
        assert_eq!(summary(&retry)["count"], if apply { 0 } else { count });
    }
    assert_eq!(regular.exists(), !apply);
    for project in projects {
        assert!(project.join("node_modules").is_dir());
        assert!(project.join("item:Zone.Identifier").is_file());
    }
}

#[test]
fn deps_protects_installed_tools_and_unmarked_directories() {
    let temp = tempdir().unwrap();
    let home = temp.path();
    let root = home.join("workspace");
    for name in [
        ".nvm/versions/node/22",
        ".local/share/mise/installs/pkg",
        ".bun/install/global",
        ".cursor/extensions/plugin",
        ".vscode-oss/extensions/tool",
        ".local/share/pnpm/global/5",
        ".config/yarn/global",
        ".vscode/extensions/tool",
        "orphan/node_modules/tool",
    ] {
        let package = root.join(name);
        fs::create_dir_all(package.join("node_modules")).unwrap();
        fs::write(package.join("package.json"), b"{}").unwrap();
        clean(home, "deps", &package, true, false);
    }
    let result = clean(home, "deps", &root, true, true);
    assert_eq!(summary(&result)["count"], 0);
    assert!(root.join("orphan/node_modules/tool/node_modules").is_dir());
}
