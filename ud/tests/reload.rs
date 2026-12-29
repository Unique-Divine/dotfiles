//! Exercise the installed applications under a disposable HOME.
use std::env;
use std::fs;
use std::path::Path;
use std::process::Command;

use serde_json::Value;
use tempfile::tempdir;

fn isolated(program: &str, home: &Path) -> Command {
    let mut cmd = Command::new(program);
    cmd.current_dir(home)
        .env_clear()
        .env("PATH", env::var_os("PATH").unwrap())
        .env("HOME", home)
        .env("BOKU_RUNLOG", "0");
    cmd
}

fn reload(home: &Path, target: &str) -> Command {
    let mut cmd = isolated(env!("CARGO_BIN_EXE_ud"), home);
    cmd.args(["reload", target, "--json"]);
    cmd
}

fn check(cmd: &mut Command, success: bool) -> Value {
    let result = cmd.output().unwrap();
    assert_eq!(result.status.success(), success, "{result:?}");
    let report: Value = serde_json::from_slice(&result.stdout).unwrap();
    assert_eq!(report["ok"], success);
    report
}

#[test]
fn tmux_reload_preserves_the_pane_and_rejects_bad_syntax() {
    if Command::new("tmux").arg("-V").output().is_err() {
        return;
    }
    let tmp = tempdir().unwrap();
    let home = tmp.path();
    let socket = home.join("tmux.sock");
    let tmux = |args: &[&str]| {
        let result = isolated("tmux", home)
            .arg("-S")
            .arg(&socket)
            .args(args)
            .output()
            .unwrap();
        assert!(result.status.success(), "{result:?}");
        String::from_utf8(result.stdout).unwrap()
    };
    let config = home.join(".tmux.conf");
    fs::write(&config, "set -g status-left 'fixture'\n").unwrap();
    let mut run = reload(home, "tmux");
    run.env("TMUX", format!("{},1,0", socket.display()))
        .env("TMUX_TMPDIR", home);
    check(&mut run, false);
    // A bounded command also tears down the private server on assertion failure.
    tmux(&["-f", "/dev/null", "new-session", "-d", "sleep 30"]);
    let panes = ["list-panes", "-F", "#{pane_id}:#{pane_pid}"];
    let before = tmux(&panes);
    for _ in 0..2 {
        check(&mut run, true);
        assert_eq!(tmux(&["show-options", "-gv", "status-left"]), "fixture\n");
    }
    fs::write(&config, "set -g status-left new\ninvalid-tmux-command\n")
        .unwrap();
    check(&mut run, false);
    assert_eq!(tmux(&["show-options", "-gv", "status-left"]), "fixture\n");
    assert_eq!(tmux(&panes), before);
    tmux(&["kill-server"]);
}

#[test]
fn headless_nvim_applies_config_and_surfaces_startup_errors() {
    let Ok(version) = Command::new("nvim").arg("--version").output() else {
        return;
    };
    if !version.status.success() {
        return;
    }
    let tmp = tempdir().unwrap();
    let home = tmp.path();
    let mut run = reload(home, "nvim");
    // A mise shim looks for the install under HOME, which is isolated here.
    if let Ok(path) = Command::new("mise").args(["which", "nvim"]).output()
        && path.status.success()
    {
        let path = String::from_utf8(path.stdout).unwrap();
        run.env("PATH", Path::new(path.trim()).parent().unwrap());
    }
    let config = home.join(".config/nvim/init.lua");
    fs::create_dir_all(config.parent().unwrap()).unwrap();
    check(&mut run, false);
    fs::write(&config, "vim.o.tabstop = 3; vim.fn.writefile({tostring(vim.o.tabstop)}, 'proof')").unwrap();
    check(&mut run, true);
    assert_eq!(fs::read_to_string(home.join("proof")).unwrap(), "3\n");
    fs::write(&config, "vim.api.nvim_create_autocmd('VimEnter', {callback=function() error('late failure') end})").unwrap();
    check(&mut run, false);
    fs::write(config, "error('private-config-detail')").unwrap();
    let report = check(&mut run, false);
    assert!(!report.to_string().contains("private-config-detail"));
}

#[test]
fn ghostty_rejects_a_pid_for_an_unrelated_process() {
    let tmp = tempdir().unwrap();
    let mut run = reload(tmp.path(), "ghostty");
    run.arg("--pid").arg(std::process::id().to_string());
    check(&mut run, false);
}
