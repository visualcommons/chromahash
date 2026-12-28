# chromahash

> Modern, high-quality image placeholder representation for professional formats (LQIP)

`chromahash` encodes an image into a compact Low Quality Image Placeholder
(LQIP) — **32 bytes** at the default quality tier, 21 at the compact one and 108
at the highest — and decodes it back into a low-fidelity preview. Color is encoded in the perceptually-uniform
[OKLAB](https://bottosson.github.io/posts/oklab/) space with wide-gamut input
support (sRGB, Display P3, Adobe RGB, BT.2020, ProPhoto RGB), an adaptive DCT
grid, and alpha. The byte length is self-describing from the first byte.

This is the **Rust** implementation. It is part of a multi-language project whose
implementations are validated **bit-exact** against a shared specification, so the
same input produces the same placeholder in every language. The crate has
no dependencies by default.

```toml
[dependencies]
chromahash = "0.8"
```

The minimum supported Rust version (MSRV) is **1.85**.

To render into BT.2020 or ProPhoto RGB, or at 16 bits per channel, turn on the
`gamut` feature. It is unstable, needs Rust 1.92, and adds the `gamut-core` and
`gamut-color` crates. Its decodes take roughly twice as long, which is still
about 0.2 ms at the default size on the one machine measured so far
([record](https://github.com/visualcommons/chromahash/blob/master/experiments/gamut-path/Experiment.pkl)).

See the [project repository](https://github.com/visualcommons/chromahash) for the
full format specification, the other language implementations, and usage
examples.

> **Stability:** a hash made by 0.8.0 or later will decode to the same pixels in
> every later release. A newer encoder may make a different, better hash of the
> same picture. The API may still change before 1.0.

## License

Licensed under either of [Apache License, Version 2.0](https://github.com/visualcommons/chromahash/blob/master/LICENSE-APACHE)
or [MIT license](https://github.com/visualcommons/chromahash/blob/master/LICENSE-MIT)
at your option.
