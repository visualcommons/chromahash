# chromahash-uniffi

The Rust core exposed through [UniFFI](https://mozilla.github.io/uniffi-rs/),
which generates the Kotlin, Swift and Python bindings. It has no algorithm of its
own.

| Used by | From |
|---|---|
| Android AAR | [`android/`](android/); see [Using ChromaHash on Android](../../docs/android.md) |
| JVM JAR | [`jvm/`](jvm/README.md) |
| Swift package | [`swift/`](../../swift/) |
| Python wheel | [`python/`](../../python/) |

- [`src/lib.rs`](src/lib.rs) is the whole API. Rust panics must not cross into
  another language, so each call checks its arguments and returns an error.
- [`src/bytes.rs`](src/bytes.rs) passes byte arrays across in one copy.
- [`uniffi.toml`](uniffi.toml) sets the names of the generated packages.

Generated code and native libraries are build outputs. Never edit or commit them.

## Test it

This needs only Rust, and replays the shared vectors through the binding:

```sh
mise run test:android
mise run lint:android
```

## Build the AAR

This needs the Android SDK and NDK, with `ANDROID_HOME` and `ANDROID_NDK_HOME`
set.

```sh
rustup target add aarch64-linux-android armv7-linux-androideabi \
  x86_64-linux-android i686-linux-android
mise run build:android:aar
```

One command compiles the native library for each ABI, generates the Kotlin, and
writes `android/build/outputs/aar/chromahash-android-release.aar`. The ABI list
is `abis` in `android/build.gradle.kts`.

To try it in an app, run `./gradlew publishToMavenLocal` in `android/`. A version
tag publishes it: see [RELEASING.md](../../RELEASING.md#publishing).
