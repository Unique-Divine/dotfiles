mod source;

use std::env;
use std::path::PathBuf;
use std::process::{Command, Stdio};

fn link_archive(directory: &std::path::Path, library: &str) {
    println!("cargo:rustc-link-search=native={}", directory.display());
    println!("cargo:rustc-link-lib=static={library}");
}

fn main() {
    // The vendored source stays at the repository root, shared with its maintenance scripts.
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"));
    let vendor_dir = manifest_dir.join("../../vendor");
    let vendored_dir = vendor_dir.join("libghostty-vt");

    let scripts = manifest_dir.join("../../scripts");
    let installer = scripts.join("install_libghostty_vt.py");
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-changed=source.rs");
    for path in [
        &installer,
        &scripts.join("ghostty_inputs.py"),
        &vendor_dir.join("libghostty-vt.release.json"),
        &vendor_dir.join("libghostty-vt.vendor.json"),
        &vendor_dir.join("patches/libghostty-vt"),
        &vendored_dir,
    ] {
        println!("cargo:rerun-if-changed={}", path.display());
    }
    let overrides = [
        "LIBGHOSTTY_VT_OPTIMIZE",
        "LIBGHOSTTY_VT_SIMD",
        "LIBGHOSTTY_VT_ZIG_SYSTEM_DIR",
        "LIBGHOSTTY_VT_WINDOWS_LIBC",
        "ZIG",
    ];
    for key in overrides.into_iter().chain([
        "LIBGHOSTTY_VT_SOURCE",
        "LIBGHOSTTY_VT_OFFLINE",
        "CARGO_NET_OFFLINE",
        "XDG_CACHE_HOME",
        "LOCALAPPDATA",
        "HOME",
        "HERDR_CI_ZIG_TIMINGS",
        "HERDR_WINDOWS_CROSS_LIBC",
    ]) {
        println!("cargo:rerun-if-env-changed={key}");
    }

    let target = env::var("TARGET").expect("TARGET");
    let library = if target.ends_with("windows-msvc") {
        "ghostty-vt-static"
    } else {
        "ghostty-vt"
    };
    if !source::env_bool("LIBGHOSTTY_VT_SOURCE").unwrap_or(false)
        && !overrides.iter().any(|key| env::var_os(key).is_some())
    {
        let python = if cfg!(windows) { "python" } else { "python3" };
        let result = Command::new(python)
            .env("PYTHONIOENCODING", "utf-8")
            .arg(installer)
            .args(["--cargo", "--target", &target])
            .stderr(Stdio::inherit())
            .output()
            .expect("could not start Python 3 to install libghostty-vt");
        assert!(result.status.success(), "libghostty-vt installation failed");
        // An empty result requests a source build for changed inputs or an unpinned target.
        if !result.stdout.is_empty() {
            let path = String::from_utf8(result.stdout).expect("libghostty-vt archive path");
            let archive = PathBuf::from(path.trim_end());
            println!("cargo:rerun-if-changed={}", archive.display());
            link_archive(archive.parent().expect("archive directory"), library);
            return;
        }
    }

    let lib_dir = source::build(&vendored_dir, &target);
    link_archive(&lib_dir, library);
}
