use super::harness::*;
use std::os::unix::fs::PermissionsExt;

#[test]
fn build_info_identifies_the_dotfiles_fork_and_recorded_baseline() {
    let info = run_cli_json(Path::new("unused.sock"), &["build-info", "--json"]);
    assert_eq!(info["version"], env!("CARGO_PKG_VERSION"));
    assert_eq!(info["source"], "Unique-Divine/dotfiles");
    assert_eq!(info["update_provider"], "dotfiles");
    assert_eq!(info["update_command"], "herdr update");
    for (key, label) in [
        ("upstream_baseline", "version"),
        ("upstream_commit", "commit"),
    ] {
        let prefix = format!("- Upstream {label}: ");
        let expected = include_str!("../../UPSTREAM.md")
            .lines()
            .find_map(|line| line.strip_prefix(&prefix))
            .unwrap()
            .trim_matches('`');
        assert_eq!(info[key], expected);
    }
}

#[test]
fn fork_keeps_only_the_embedded_distribution_and_windows_packaging() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    for path in [
        ".github/workflows",
        "distribution/agent-detection",
        "distribution/agent-guide.md",
        "scripts/docs",
        "scripts/preview.py",
        "website",
        "apps/plugin-worker",
        "plugin-worker",
        "docs/next",
        "docs/preview",
        "docs/versions",
        "docs/drafts",
        "docs/snapshots",
        "nix",
        "flake.nix",
        "flake.lock",
        "distribution/install.sh",
        "distribution/install.cmd",
        "distribution/preview.json",
        "scripts/release.py",
        "scripts/release-workflows.test.ts",
    ] {
        assert!(!root.join(path).try_exists().unwrap(), "unexpected {path}");
    }
    for entry in fs::read_dir(root.join("packaging")).unwrap() {
        assert_eq!(entry.unwrap().file_name(), "windows");
    }
    for path in [
        "distribution/install.ps1",
        "distribution/latest.json",
        "packaging/windows/conpty.json",
        "docs/api/herdr-api.schema.json",
        "vendor/libghostty-vt/dist/cmake/ghostty-vt-config.cmake.in",
    ] {
        assert!(root.join(path).is_file(), "missing {path}");
    }
}

#[test]
#[cfg(target_os = "linux")]
fn update_checks_only_stable_dotfiles_releases() {
    let base = unique_test_dir();
    fs::create_dir_all(&base).unwrap();
    let curl = base.join("curl");
    fs::write(&curl, r#"#!/bin/sh
for url do :; done
echo "$url" >> "$HOME/requests"
printf 'HTTP/1.1 200 OK\r\n\r\n'
echo '[{"tag_name":"v99.0.0","draft":false,"prerelease":false,"assets":[]},{"tag_name":"herdr-ud/v0.0.1","draft":false,"prerelease":false,"assets":[]}]'
"#).unwrap();
    fs::set_permissions(&curl, fs::Permissions::from_mode(0o700)).unwrap();
    let output = Command::new(env!("CARGO_BIN_EXE_herdr"))
        .arg("update")
        .env_clear()
        .env("HOME", &base)
        .env("PATH", &base)
        .output()
        .unwrap();
    assert!(output.status.success(), "{output:?}");
    assert!(String::from_utf8_lossy(&output.stderr).contains("already up to date"));
    assert_eq!(
        fs::read_to_string(base.join("requests")).unwrap(),
        "https://api.github.com/repos/Unique-Divine/dotfiles/releases?per_page=100&page=1\n"
    );
    cleanup_test_base(&base);
}

#[test]
fn preview_channel_cannot_change_the_stable_fork_config() {
    let base = unique_test_dir();
    let config = base.join("config");
    let runtime = base.join("runtime");
    let path = config.join(app_dir_name()).join("config.toml");
    let env = [("HERDR_CONFIG_PATH", path.as_path())];
    let output = run_named_cli_with_env(&config, &runtime, &["channel", "set", "preview"], &env);
    assert_eq!(output.status.code(), Some(1), "{output:?}");
    assert!(!path.try_exists().unwrap());
    let channel = run_named_cli_with_env(&config, &runtime, &["channel", "show"], &env);
    assert!(channel.status.success());
    assert_eq!(channel.stdout, b"stable\n");
    cleanup_test_base(&base);
}
