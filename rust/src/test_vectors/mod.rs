//! The shared vectors in `spec/test-vectors/`: written here, read back here, and
//! read by every binding.

mod generate;
mod images;
#[cfg(feature = "spec-vectors")]
mod read_back;
