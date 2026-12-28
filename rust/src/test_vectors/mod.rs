//! The shared vectors in `spec/test-vectors/`: written here, read back here, and
//! read by every binding.

mod generate;
pub(crate) mod images;
#[cfg(feature = "spec-vectors")]
mod read_back;
