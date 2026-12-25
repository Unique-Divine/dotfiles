use std::env;
use std::fs;
use std::path::PathBuf;

mod source;

fn link_archive(directory: &std::path::Path, library: &str) {
    println!("cargo:rustc-link-search=native={}", directory.display());
    println!("cargo:rustc-link-lib=static={library}");
}

fn main() {
    // The vendored source stays at the repository root, shared with its maintenance scripts.
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"));
    let vendor_dir = manifest_dir.join("../../vendor");
    let vendored_dir = vendor_dir.join("libghostty-vt");

    println!("cargo:rerun-if-changed=build.rs");
    for path in [
        vendor_dir.join("libghostty-vt.vendor.json"),
        vendored_dir.join("build.zig"),
        vendored_dir.join("build.zig.zon"),
        vendored_dir.join("include"),
        vendored_dir.join("pkg"),
        vendored_dir.join("src"),
        vendored_dir.join("VERSION"),
    ] {
        println!("cargo:rerun-if-changed={}", path.display());
    }
    println!("cargo:rerun-if-env-changed=LIBGHOSTTY_VT_OPTIMIZE");
    println!("cargo:rerun-if-env-changed=LIBGHOSTTY_VT_SIMD");
    println!("cargo:rerun-if-env-changed=LIBGHOSTTY_VT_ZIG_SYSTEM_DIR");
    println!("cargo:rerun-if-env-changed=ZIG");
    println!("cargo:rerun-if-env-changed=HERDR_CI_ZIG_TIMINGS");
    println!("cargo:rerun-if-env-changed=HERDR_CI_ZIG_ARCHIVE_DIR");
    println!("cargo:rerun-if-env-changed=HERDR_CI_ZIG_ARCHIVE_KEY");
    println!("cargo:rerun-if-env-changed=LIBGHOSTTY_VT_WINDOWS_LIBC");

    println!("cargo:rerun-if-changed=source.rs");
    println!("cargo:rerun-if-env-changed=HERDR_WINDOWS_CROSS_LIBC");
    let target = env::var("TARGET").expect("TARGET");
    let (library, archive) = if target.ends_with("windows-msvc") {
        ("ghostty-vt-static", "ghostty-vt-static.lib")
    } else {
        ("ghostty-vt", "libghostty-vt.a")
    };
    let archive_cache = env::var_os("HERDR_CI_ZIG_ARCHIVE_DIR").map(PathBuf::from);
    // CI restores this directory only for an exact build-input key.
    if let Some(cache) = archive_cache
        .as_ref()
        .filter(|dir| dir.join(archive).is_file())
    {
        println!("cargo:warning=libghostty-vt static archive cache hit");
        link_archive(cache, library);
        return;
    }
    let mut lib_dir = source::build(&vendored_dir, &target);
    if let Some(cache) = archive_cache {
        fs::create_dir_all(&cache).expect("failed to create libghostty-vt archive cache");
        fs::copy(lib_dir.join(archive), cache.join(archive))
            .expect("failed to cache libghostty-vt static archive");
        lib_dir = cache;
    }
    link_archive(&lib_dir, library);
}
