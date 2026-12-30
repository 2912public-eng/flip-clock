#!/usr/bin/env python3
"""Builds SPLIT-Flip-Clock-<version>.apk with the Android SDK command line
tools only (no Gradle / Android Studio project required).

Pipeline:
    sync assets -> icons -> aapt2 compile -> aapt2 link -> javac -> d8
    -> add classes.dex -> zipalign -> apksigner -> verify -> copy to app root

Requirements (override locations through environment variables if needed):
    JAVA_HOME          JDK 17+ (uses javac, java, keytool)
    ANDROID_SDK_ROOT   Android SDK with platforms/android-35 and
                       build-tools/35.0.0 (aapt2, d8, zipalign, apksigner)
    node + sharp       only needed for regenerating the launcher icons
                       (uses ../desktop/node_modules/sharp)

Usage:
    python build.py [--skip-icons]
"""
from __future__ import annotations

import argparse
import glob
import os
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
APP_ROOT = ROOT.parent
BUILD = ROOT / "build"
DIST = BUILD / "dist"

VERSION = "1.0.0"
VERSION_CODE = "1"
MIN_SDK = "24"
TARGET_SDK = "35"
BUILD_TOOLS_VERSION = "35.0.0"
PLATFORM = "android-35"

KS = ROOT / "keystore" / "flipclock-release.jks"
KS_ALIAS = "flipclock"
KS_PASS = os.environ.get("SPLIT_ANDROID_KEYSTORE_PASSWORD")

APP_FILES = [
    "index.html",
    "style.css",
    "spatial.css",
    "script.js",
    "spatial.js",
    "weather.js",
    "engine-wasm.js",
    "widgets.css",
    "widgets.js",
    "extra-widgets.js",
    "liquid-glass.js",
    "clock-studio.css",
    "clock-studio.js",
    "calendar.css",
    "calendar.js",
    "native-widgets.js",
    "logo.svg",
]

APK_NAME = f"SPLIT-Flip-Clock-{VERSION}.apk"


def find_tools() -> tuple[Path, Path]:
    """Locate the JDK and Android SDK."""
    java_home = os.environ.get("JAVA_HOME")
    if java_home and (Path(java_home) / "bin" / "javac.exe").exists():
        jdk = Path(java_home)
    else:
        jdk = None
        candidates = []
        tmp = Path(os.environ.get("LOCALAPPDATA", "")) / "Temp" / "opencode" / "pkgtools" / "jdk"
        candidates += sorted(tmp.glob("jdk-*")) if tmp.exists() else []
        candidates += [Path(r"C:\Program Files\Java\jdk-21"), Path(r"C:\Program Files\Java\jdk-17")]
        for c in candidates:
            if (c / "bin" / "javac.exe").exists():
                jdk = c
                break
        if jdk is None:
            sys.exit("JDK not found - set JAVA_HOME to a JDK 17+ installation.")

    sdk_env = os.environ.get("ANDROID_SDK_ROOT") or os.environ.get("ANDROID_HOME")
    sdk = Path(sdk_env) if sdk_env else None
    if sdk is None or not sdk.exists():
        tmp = Path(os.environ.get("LOCALAPPDATA", "")) / "Temp" / "opencode" / "pkgtools" / "android-sdk"
        sdk = tmp
    if not sdk.exists():
        sys.exit("Android SDK not found - set ANDROID_SDK_ROOT (needs platforms/%s and build-tools/%s)."
                 % (PLATFORM, BUILD_TOOLS_VERSION))
    return jdk, sdk


def run(cmd: list, cwd: Path | None = None, capture: bool = False) -> str:
    printable = " ".join(str(c) for c in cmd)
    print("  $ " + printable)
    res = subprocess.run(
        [str(c) for c in cmd],
        cwd=str(cwd) if cwd else None,
        stdout=subprocess.PIPE if capture else None,
        stderr=subprocess.STDOUT if capture else None,
        text=True,
    )
    out = res.stdout or ""
    if res.returncode != 0:
        if capture:
            print(out)
        sys.exit(f"Command failed ({res.returncode}): {printable}")
    return out


def main() -> None:
    if not KS_PASS:
        sys.exit("Missing signing password: set SPLIT_ANDROID_KEYSTORE_PASSWORD")
    parser = argparse.ArgumentParser()
    parser.add_argument("--skip-icons", action="store_true", help="reuse existing res/mipmap-* PNGs")
    args = parser.parse_args()

    jdk, sdk = find_tools()
    java = jdk / "bin" / "java.exe"
    javac = jdk / "bin" / "javac.exe"
    android_jar = sdk / "platforms" / PLATFORM / "android.jar"
    bt = sdk / "build-tools" / BUILD_TOOLS_VERSION
    aapt2 = bt / "aapt2.exe"
    zipalign = bt / "zipalign.exe"
    d8_jar = bt / "lib" / "d8.jar"
    apksigner_jar = bt / "lib" / "apksigner.jar"
    for p in (java, javac, android_jar, aapt2, zipalign, d8_jar, apksigner_jar):
        if not p.exists():
            sys.exit(f"Missing build tool: {p}")
    if not KS.exists():
        sys.exit(f"Missing signing keystore: {KS}")

    print(f"[1/8] Syncing web app into assets/")
    assets = ROOT / "assets"
    if assets.exists():
        shutil.rmtree(assets)
    assets.mkdir(parents=True)
    for name in APP_FILES:
        src = APP_ROOT / name
        if not src.exists():
            sys.exit(f"Missing app file: {src}")
        shutil.copy2(src, assets / name)
    print("      " + ", ".join(APP_FILES))

    print("[2/8] Preparing build directory + icons")
    if BUILD.exists():
        shutil.rmtree(BUILD)
    for sub in ("gen", "classes", "dex", "dist"):
        (BUILD / sub).mkdir(parents=True, exist_ok=True)
    if not args.skip_icons:
        run(["node", "make-icons.js"], cwd=ROOT)

    print("[3/8] aapt2 compile resources")
    res_zip = BUILD / "res.zip"
    run([aapt2, "compile", "--dir", ROOT / "res", "-o", res_zip])

    print("[4/8] aapt2 link -> base APK")
    base_apk = BUILD / "base.apk"
    run([
        aapt2, "link",
        "-o", base_apk,
        "-I", android_jar,
        "--manifest", ROOT / "AndroidManifest.xml",
        "-R", res_zip,
        "--java", BUILD / "gen",
        "-A", assets,
        "--auto-add-overlay",
    ])

    print("[5/8] javac + d8 (classes.dex)")
    classes = BUILD / "classes"
    r_java = BUILD / "gen" / "com" / "split" / "flipclock" / "R.java"
    java_sources = sorted(glob.glob(str(ROOT / "java" / "**" / "*.java"), recursive=True))
    if not java_sources:
        sys.exit("No Java sources found under java/")
    run([
        javac, "-encoding", "UTF-8", "-source", "8", "-target", "8", "-Xlint:-options",
        "-bootclasspath", android_jar, "-classpath", android_jar,
        "-d", classes, r_java, *java_sources,
    ])
    class_files = sorted(glob.glob(str(classes / "**" / "*.class"), recursive=True))
    if not class_files:
        sys.exit("javac produced no class files")
    dex_dir = BUILD / "dex"
    run([
        java, "-cp", d8_jar, "com.android.tools.r8.D8",
        "--release", "--lib", android_jar, "--min-api", MIN_SDK,
        "--output", dex_dir, *class_files,
    ])
    dex_files = sorted(dex_dir.glob("classes*.dex"))
    if not dex_files:
        sys.exit("d8 produced no dex files")

    print("[6/8] Packaging classes.dex + zipalign")
    unaligned = BUILD / "unaligned.apk"
    shutil.copy2(base_apk, unaligned)
    with zipfile.ZipFile(unaligned, "a", zipfile.ZIP_DEFLATED) as z:
        for dex in dex_files:
            z.write(dex, dex.name)
    aligned = BUILD / "aligned.apk"
    run([zipalign, "-f", "-p", "4", unaligned, aligned])

    print("[7/8] Signing (APK Signature Scheme v1+v2+v3)")
    signed = DIST / APK_NAME
    run([
        java, "-jar", apksigner_jar, "sign",
        "--ks", KS, "--ks-key-alias", KS_ALIAS,
        "--ks-pass", f"pass:{KS_PASS}", "--key-pass", f"pass:{KS_PASS}",
        "--min-sdk-version", MIN_SDK,
        "--v1-signing-enabled", "true", "--v2-signing-enabled", "true", "--v3-signing-enabled", "true",
        "--out", signed, aligned,
    ])

    print("[8/8] Verifying + copying to app folder")
    verify = run([java, "-jar", apksigner_jar, "verify", "--verbose", "--print-certs", signed], capture=True)
    for line in verify.splitlines():
        if line.startswith(("Verifies", "Verified using", "Signer #1 certificate DN", "Signer #1 certificate SHA-256")):
            print("      " + line.strip())
    badging = run([aapt2, "dump", "badging", signed], capture=True)
    for line in badging.splitlines():
        if line.startswith(("package:", "sdkVersion:", "targetSdkVersion:", "application-label:", "launchable-activity:")):
            print("      " + line.strip())

    final = APP_ROOT / APK_NAME
    shutil.copy2(signed, final)
    size_mb = final.stat().st_size / (1024 * 1024)
    print(f"\nDone: {final} ({size_mb:.2f} MB)")
    print(f"Copy to a device and install, or run: adb install -r \"{final}\"")


if __name__ == "__main__":
    main()
