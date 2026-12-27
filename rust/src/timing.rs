//! Stage timing for `mise run benchmark:stages` and `benchmark:decode-stages`.
//! Without the `bench-internals` feature every mark compiles to nothing.

/// Time since the previous mark on this thread, by stage name.
#[cfg(feature = "bench-internals")]
pub mod recorder {
    use std::cell::RefCell;
    use std::time::Instant;

    thread_local! {
        static MARKS: RefCell<Vec<(&'static str, u128)>> = const { RefCell::new(Vec::new()) };
        static LAST: RefCell<Option<Instant>> = const { RefCell::new(None) };
    }

    /// Begin a run, discarding any marks from a previous one.
    pub fn reset() {
        MARKS.with(|m| m.borrow_mut().clear());
        LAST.with(|l| *l.borrow_mut() = Some(Instant::now()));
    }

    /// Record the nanoseconds since the previous mark under `name`.
    pub fn mark(name: &'static str) {
        let now = Instant::now();
        LAST.with(|l| {
            if let Some(prev) = l.replace(Some(now)) {
                MARKS.with(|m| m.borrow_mut().push((name, (now - prev).as_nanos())));
            }
        });
    }

    /// Take the marks recorded since [`reset`].
    pub fn take() -> Vec<(&'static str, u128)> {
        MARKS.with(|m| m.take())
    }
}

#[cfg(feature = "bench-internals")]
macro_rules! stage {
    ($name:literal) => {
        $crate::timing::recorder::mark($name)
    };
}

#[cfg(not(feature = "bench-internals"))]
macro_rules! stage {
    ($name:literal) => {};
}

pub(crate) use stage;
