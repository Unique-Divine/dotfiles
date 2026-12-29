#![cfg(target_os = "linux")]

use std::env;
use std::fs;
use std::os::unix::fs::FileTypeExt;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::thread::sleep;
use std::time::Duration;

use serde_json::Value;
use tempfile::tempdir;

fn isolated(home: &Path, program: &str) -> Command {
    let mut cmd = Command::new(program);
    cmd.env_clear()
        .current_dir(home)
        .env("PATH", "/usr/bin:/bin")
        .env("HOME", home)
        .env("XDG_CONFIG_HOME", home.join(".config"))
        .env("XDG_RUNTIME_DIR", home)
        .env("DBUS_SESSION_BUS_ADDRESS", "unix:path=/dev/null")
        .env("BOKU_RUNLOG", "0");
    cmd
}

fn ud(home: &Path, signature: &str, args: &[&str], success: bool) -> Value {
    let output = isolated(home, env!("CARGO_BIN_EXE_ud"))
        .env("HYPRLAND_INSTANCE_SIGNATURE", signature)
        .args(args)
        .arg("--json")
        .output()
        .unwrap();
    assert_eq!(output.status.success(), success, "{output:?}");
    let result: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(result["ok"], success, "{result}");
    result
}

#[test]
fn no_session_fails_before_touching_config() {
    let home = tempdir().unwrap();
    for args in [
        &["reload", "hyprland"][..],
        &["doctor", "hyprland", "--fix"],
    ] {
        let result = ud(home.path(), "", args, false);
        assert!(result["error"].as_str().unwrap().contains("session"));
        assert!(!home.path().join(".config").exists());
    }
}

struct Nested(Child);

impl Drop for Nested {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

#[test]
#[ignore = "requires Hyprland 0.57 and a Wayland display for the nested window"]
fn recover_navigation_in_nested_compositor() {
    // Only the display socket crosses into the temporary environment.
    let display = Path::new(&env::var_os("XDG_RUNTIME_DIR").unwrap())
        .join(env::var_os("WAYLAND_DISPLAY").unwrap());
    let dir = tempfile::Builder::new()
        .prefix("ud-")
        .tempdir_in("/tmp")
        .unwrap();
    let home = dir.path();
    let config = home.join("test config.lua");

    fs::write(
        &config,
        r#"hl.bind("SUPER + H", hl.dsp.focus({ direction = "l" }),
        {description = "Focus on left window"})
        if io.open(os.getenv("HOME") .. "/broken", "r") then error("invalid setting") end"#,
    )
    .unwrap();
    let mut nested = Nested(
        isolated(home, "Hyprland")
            .arg("--config")
            .arg(&config)
            .env("WAYLAND_DISPLAY", display)
            .env("LIBSEAT_BACKEND", "none")
            .env("HYPRLAND_NO_SD_VARS", "1")
            .env("HYPRLAND_NO_RT", "1")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap(),
    );

    let signature = (0..100)
        .find_map(|_| {
            sleep(Duration::from_millis(100));
            assert!(nested.0.try_wait().unwrap().is_none());
            let sockets = fs::read_dir(home.join("hypr")).ok()?;
            sockets.flatten().find_map(|entry| {
                let socket = entry.path().join(".socket.sock");
                socket
                    .metadata()
                    .ok()?
                    .file_type()
                    .is_socket()
                    .then(|| entry.file_name().into_string().unwrap())
            })
        })
        .expect("nested compositor did not create its private IPC socket");

    let check = ["doctor", "hyprland"];
    let fix = ["doctor", "hyprland", "--fix"];
    ud(home, &signature, &check, true);
    let remove = isolated(home, "hyprctl")
        .env("HYPRLAND_INSTANCE_SIGNATURE", &signature)
        .args(["eval", r#"hl.unbind("SUPER + H")"#])
        .output()
        .unwrap();
    assert!(remove.status.success());
    ud(home, &signature, &check, false);
    let mismatch = isolated(home, env!("CARGO_BIN_EXE_ud"))
        .env("HYPRLAND_INSTANCE_SIGNATURE", &signature)
        .env("HOME", home.join("other"))
        .args(fix)
        .arg("--json")
        .output()
        .unwrap();
    assert!(!mismatch.status.success());
    assert!(
        String::from_utf8_lossy(&mismatch.stdout).contains("different HOME")
    );
    ud(home, &signature, &check, false);
    let repaired = ud(home, &signature, &fix, true);
    assert!(
        repaired["steps"]
            .as_array()
            .unwrap()
            .iter()
            .any(|step| step["name"] == "reload")
    );
    let healthy = ud(home, &signature, &fix, true);
    assert!(
        !healthy["steps"]
            .as_array()
            .unwrap()
            .iter()
            .any(|step| step["name"] == "reload")
    );
    ud(home, &signature, &["reload", "hyprland"], true);
    // Simulate fixing a config dependency on disk without a live reload.
    let broken = home.join("broken");
    fs::write(&broken, "").unwrap();
    let failed = isolated(home, "hyprctl")
        .env("HYPRLAND_INSTANCE_SIGNATURE", &signature)
        .args(["reload", "config-only"])
        .output()
        .unwrap();
    assert!(failed.status.success());
    let invalid = ud(home, &signature, &check, false);
    assert!(invalid["steps"][0]["count"].as_u64().unwrap() > 0);
    let rejected = ud(home, &signature, &fix, false);
    assert_eq!(rejected["steps"][1]["name"], "validate");
    assert_eq!(rejected["steps"].as_array().unwrap().len(), 2);
    fs::remove_file(broken).unwrap();
    let recovered = ud(home, &signature, &fix, true);
    assert!(recovered["steps"][0]["count"].as_u64().unwrap() > 0);
    assert_eq!(recovered["steps"][2]["mode"], "config-only");
    assert_eq!(recovered["steps"][3]["count"], 0);
    assert_eq!(recovered["steps"][4]["present"], true);

    // A reload can succeed even if the on-disk config omits this binding.
    fs::write(&config, "-- navigation absent").unwrap();
    ud(home, &signature, &["reload", "hyprland"], true);
    let unresolved = ud(home, &signature, &fix, false);
    assert!(
        unresolved["error"]
            .as_str()
            .unwrap()
            .contains("still missing")
    );

    fs::write(config, "hl.bind(").unwrap();
    let invalid = ud(home, &signature, &["reload", "hyprland"], false);
    assert_eq!(invalid["steps"][0]["name"], "validate");
    assert_ne!(invalid["steps"][0]["exit"], 0);
    assert_eq!(invalid["steps"].as_array().unwrap().len(), 1);
}
