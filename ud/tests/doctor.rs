use std::process::Command;

#[test]
fn missing_private_ssh_checkout_preserves_health_error() {
    let home = tempfile::tempdir().unwrap();
    for name in ["health", "doctor"] {
        let output = Command::new(env!("CARGO_BIN_EXE_ud"))
            .env_clear()
            .env("BOKU", home.path())
            .args([name, "ssh"])
            .output()
            .unwrap();
        assert!(!output.status.success());
        assert!(
            String::from_utf8_lossy(&output.stderr)
                .contains("private SSH health unavailable")
        );
    }
}

#[test]
fn unavailable_gpg_probe_returns_structured_error() {
    let home = tempfile::tempdir().unwrap();
    let output = Command::new(env!("CARGO_BIN_EXE_ud"))
        .env_clear()
        .env("PATH", home.path())
        .args(["doctor", "gpg", "--json"])
        .output()
        .unwrap();
    assert!(!output.status.success());
    let result: serde_json::Value =
        serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(result["ok"], false);
    assert!(result["error"].as_str().unwrap().contains("probe"));
}

#[test]
fn legacy_gpg_does_not_change_semantics_with_output_format() {
    let output = Command::new(env!("CARGO_BIN_EXE_ud"))
        .env_clear()
        .args(["health", "gpg", "--json"])
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(2));
}
