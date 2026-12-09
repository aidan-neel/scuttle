use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use tauri::{Emitter, Window};

use crate::bridge::WINDOW_STATE_EVENT;
use crate::window::{WindowState, current_frame, window_state};
use crate::window_frame::{Observed, Placement, track, write_placement};

const SETTLE_DELAY: Duration = Duration::from_millis(250);

/// Remembers the last normal frame and maximized flag. A burst of move or resize events is
/// sampled once when it starts and once after it settles, then saved, so each OS tick during a
/// drag costs one atomic increment instead of window queries and a spawned task.
pub struct FrameTracker {
    dir: PathBuf,
    placement: Mutex<Placement>,
    last_state: Mutex<Option<WindowState>>,
    generation: AtomicU64,
    settling: AtomicBool,
    writing: Mutex<()>,
}

impl FrameTracker {
    pub fn new(dir: PathBuf, initial: Placement) -> Arc<Self> {
        Arc::new(Self {
            dir,
            placement: Mutex::new(initial),
            last_state: Mutex::new(None),
            generation: AtomicU64::new(0),
            settling: AtomicBool::new(false),
            writing: Mutex::new(()),
        })
    }

    pub fn observe(self: &Arc<Self>, window: &Window) {
        self.generation.fetch_add(1, Ordering::SeqCst);
        if self.settling.swap(true, Ordering::SeqCst) {
            return;
        }

        self.sample(window);
        let (tracker, window) = (Arc::clone(self), window.clone());
        tauri::async_runtime::spawn(async move { tracker.settle(window).await });
    }

    /// Holds `settling` until a sample and save saw no newer events, so a burst that arrives
    /// while saving is never dropped.
    async fn settle(self: Arc<Self>, window: Window) {
        let mut seen = self.generation.load(Ordering::SeqCst);
        loop {
            tokio::time::sleep(SETTLE_DELAY).await;
            let latest = self.generation.load(Ordering::SeqCst);
            if latest != seen {
                seen = latest;
                continue;
            }

            self.sample_on_main(&window).await;
            let tracker = Arc::clone(&self);
            let _ = tauri::async_runtime::spawn_blocking(move || tracker.flush()).await;
            seen = self.generation.load(Ordering::SeqCst);
            if seen != latest {
                continue;
            }

            self.settling.store(false, Ordering::SeqCst);
            let unchanged = self.generation.load(Ordering::SeqCst) == seen;
            if unchanged || self.settling.swap(true, Ordering::SeqCst) {
                return;
            }
            seen = self.generation.load(Ordering::SeqCst);
        }
    }

    /// Every window query from a worker is a round trip to the main thread; one hop does them all.
    async fn sample_on_main(self: &Arc<Self>, window: &Window) {
        let (done, finished) = tokio::sync::oneshot::channel();
        let (tracker, target) = (Arc::clone(self), window.clone());
        let queued = window.run_on_main_thread(move || {
            tracker.sample(&target);
            let _ = done.send(());
        });
        if queued.is_ok() {
            let _ = finished.await;
        }
    }

    fn sample(&self, window: &Window) {
        let state = window_state(window);
        let changed = self
            .last_state
            .lock()
            .map(|mut last| last.replace(state) != Some(state))
            .unwrap_or(true);
        if changed {
            let _ = window.emit(WINDOW_STATE_EVENT, state);
        }

        let Some(frame) = current_frame(window) else {
            return;
        };
        let observed = Observed {
            minimized: window.is_minimized().unwrap_or(false),
            fullscreen: window.is_fullscreen().unwrap_or(false),
            maximized: state.maximized,
            frame,
        };
        if let Ok(mut placement) = self.placement.lock() {
            *placement = track(*placement, observed);
        }
    }

    pub fn flush(&self) {
        let _writing = self.writing.lock().unwrap_or_else(PoisonError::into_inner);
        let placement = *self
            .placement
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        let _ = write_placement(&self.dir, placement);
    }
}
