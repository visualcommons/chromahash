#!/usr/bin/env bash
# Install each published package as a user would, and compare one encode and one
# decode with the vectors of that release.
#
#   tools/ci/smoke-published.sh VERSION [rust|npm|python|csharp|go|jvm ...]
#
# VERSION is written as in the tag, without the v: 0.8.0 or 0.8.0-rc2. Every
# package gets its own empty directory and cache, so nothing from this checkout
# or an earlier run can stand in for what was published. Swift needs macOS and
# Android a device; test those by hand.
set -euo pipefail

version=${1:?usage: smoke-published.sh VERSION [language ...]}
shift
languages=("$@")
((${#languages[@]})) || languages=(rust npm python csharp go jvm)

root=$(cd "$(dirname "$0")/../.." && pwd)
work=$(mktemp -d)
trap 'chmod -R u+w "$work"; rm -rf "$work"' EXIT

# source.rgba (16×16, sRGB) must encode at tier 2 to source.hash, and
# preview.hash must decode to preview.rgba.
mkdir "$work/data"
git -C "$root" show "v$version:spec/test-vectors/integration-encode.json" >"$work/encode.json"
git -C "$root" show "v$version:spec/test-vectors/integration-decode.json" >"$work/decode.json"
python3 -I - "$work" <<'PY'
import json, sys
from pathlib import Path

work = Path(sys.argv[1])
def case(file, name):
    return next(c for c in json.loads((work / file).read_text()) if c["name"] == name)
def write(name, values):
    (work / "data" / name).write_bytes(bytes(values))

encode = case("encode.json", "gradient_16x16_t2")
decode = case("decode.json", "strip_100x1_t2_decode")
write("source.rgba", encode["input"]["rgba"])
write("source.hash", encode["expected"]["hash"])
write("preview.hash", decode["input"]["hash"])
write("preview.rgba", decode["expected"]["rgba"])
PY
export DATA="$work/data"

smoke_rust() {
  mkdir src
  cat >Cargo.toml <<EOF
[package]
name = "smoke"
version = "0.0.0"
edition = "2024"
[dependencies]
chromahash = "=$version"
EOF
  cat >src/main.rs <<'EOF'
use chromahash::{ChromaHash, Gamut};
fn main() {
    let dir = std::env::var("DATA").unwrap();
    let read = |name: &str| std::fs::read(format!("{dir}/{name}")).unwrap();
    let hash = ChromaHash::encode_with_quality(16, 16, &read("source.rgba"), Gamut::Srgb, 2);
    assert_eq!(hash.as_bytes(), read("source.hash"), "encode");
    let preview = ChromaHash::from_bytes(&read("preview.hash")).unwrap();
    assert_eq!(preview.decode().2, read("preview.rgba"), "decode");
}
EOF
  CARGO_TARGET_DIR="$PWD/target" cargo run --quiet
}

smoke_npm() {
  echo '{ "type": "module", "private": true }' >package.json
  npm install --silent --cache "$PWD/cache" "@visualcommons/chromahash@$version"
  cat >smoke.js <<'EOF'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ChromaHash, init } from "@visualcommons/chromahash";
import { decode } from "@visualcommons/chromahash/decode";
const read = (name) => new Uint8Array(readFileSync(`${process.env.DATA}/${name}`));
const wasm = "node_modules/@visualcommons/chromahash/wasm/chromahash_wasm_bg.wasm";
await init(readFileSync(wasm));
const hash = ChromaHash.encodeWithQuality(16, 16, read("source.rgba"), "sRGB", 2);
assert.deepEqual([...hash.hash], [...read("source.hash")]);
const want = [...read("preview.rgba")];
assert.deepEqual([...ChromaHash.fromBytes(read("preview.hash")).decode().rgba], want);
assert.deepEqual([...decode(read("preview.hash")).rgba], want);
EOF
  node smoke.js
}

smoke_python() {
  # PyPI writes 0.8.0-rc1 as 0.8.0rc1.
  uv venv --quiet --cache-dir "$PWD/cache" venv
  uv pip install --quiet --cache-dir "$PWD/cache" --python venv/bin/python \
    "chromahash==${version/-rc/rc}"
  cat >smoke.py <<'EOF'
import os
from pathlib import Path
from chromahash import ChromaHash, Gamut
data = Path(os.environ["DATA"])
def read(name):
    return (data / name).read_bytes()
got = ChromaHash.encode_with_quality(16, 16, read("source.rgba"), Gamut.SRGB, 2)
assert got.as_bytes() == read("source.hash"), "encode"
preview = ChromaHash.from_bytes(read("preview.hash"))
assert bytes(preview.decode()[2]) == read("preview.rgba"), "decode"
EOF
  venv/bin/python smoke.py
}

smoke_csharp() {
  cat >smoke.csproj <<EOF
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net9.0</TargetFramework>
    <ImplicitUsings>enable</ImplicitUsings>
  </PropertyGroup>
  <ItemGroup><PackageReference Include="ChromaHash" Version="[$version]" /></ItemGroup>
</Project>
EOF
  cat >Program.cs <<'EOF'
using ChromaHash;
using CH = ChromaHash.ChromaHash;
byte[] Read(string name) =>
    File.ReadAllBytes(Path.Combine(Environment.GetEnvironmentVariable("DATA")!, name));
var hash = CH.EncodeWithQuality(16, 16, Read("source.rgba"), Gamut.Srgb, 2);
if (!hash.AsBytes().SequenceEqual(Read("source.hash"))) throw new Exception("encode");
var preview = CH.FromBytes(Read("preview.hash")).Decode();
if (!preview.Rgba.SequenceEqual(Read("preview.rgba"))) throw new Exception("decode");
EOF
  NUGET_PACKAGES="$PWD/cache" dotnet run --verbosity quiet
}

smoke_go() {
  cat >main.go <<'EOF'
package main

import (
	"bytes"
	"os"
	"path/filepath"

	chromahash "github.com/visualcommons/chromahash/go"
)

func read(name string) []byte {
	data, err := os.ReadFile(filepath.Join(os.Getenv("DATA"), name))
	if err != nil {
		panic(err)
	}
	return data
}

func main() {
	hash := chromahash.EncodeWithQuality(16, 16, read("source.rgba"), chromahash.GamutSRGB, 2)
	if !bytes.Equal(hash.Hash, read("source.hash")) {
		panic("encode")
	}
	preview, err := chromahash.FromBytes(read("preview.hash"))
	if err != nil {
		panic(err)
	}
	if _, _, rgba := preview.Decode(); !bytes.Equal(rgba, read("preview.rgba")) {
		panic("decode")
	}
}
EOF
  export GOMODCACHE="$PWD/cache" GOFLAGS=-mod=mod
  go mod init smoke 2>/dev/null
  go get "github.com/visualcommons/chromahash/go@v$version" 2>/dev/null
  go run .
}

smoke_jvm() {
  mkdir -p src/main/kotlin
  echo 'rootProject.name = "smoke"' >settings.gradle.kts
  cat >build.gradle.kts <<EOF
plugins {
    kotlin("jvm") version "2.2.20"
    application
}
repositories { mavenCentral() }
dependencies { implementation("io.github.visualcommons:chromahash-jvm:$version") }
application { mainClass.set("SmokeKt") }
EOF
  cat >src/main/kotlin/Smoke.kt <<'EOF'
import io.chromahash.ffi.ChromaHash
import io.chromahash.ffi.Gamut
import java.io.File

fun read(name: String) = File(System.getenv("DATA"), name).readBytes()

fun main() {
    val tier = 2
    val hash = ChromaHash.encodeWithQuality(16u, 16u, read("source.rgba"), Gamut.SRGB, tier.toUByte())
    check(hash.asBytes().contentEquals(read("source.hash"))) { "encode" }
    val preview = ChromaHash.fromBytes(read("preview.hash")).decode()
    check(preview.rgba.contentEquals(read("preview.rgba"))) { "decode" }
}
EOF
  "$root/bindings/uniffi/jvm/gradlew" --project-dir "$PWD" --no-daemon --quiet run
}

failed=()
for language in "${languages[@]}"; do
  mkdir "$work/$language"
  # A subshell with its own -e: a function tested by `if` would ignore errors.
  set +e
  (
    set -e
    cd "$work/$language"
    "smoke_$language"
  )
  status=$?
  set -e
  if ((status == 0)); then
    echo "$language $version: ok"
  else
    echo "$language $version: FAILED"
    failed+=("$language")
  fi
done
((${#failed[@]} == 0))
