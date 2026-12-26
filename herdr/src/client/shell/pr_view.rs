//! Opt-in client-local preview. Only a private display file crosses the worker boundary.
use super::*;
use serde::Deserialize;
use std::{
    path::Path,
    sync::{mpsc, Arc},
    time::{Duration, SystemTime},
};

#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
pub(super) struct Summary {
    pub open: u32,
    pub merged: u32,
    pub attention: bool,
    pub stale: bool,
}

#[derive(Debug, PartialEq, Deserialize)]
pub(super) struct Binding {
    pub provider: String,
    pub seq: u64,
    pub name: Option<String>,
    pub counts: Summary,
}

impl Binding {
    pub fn matches(&self, agent: &crate::protocol::ClientShellAgent) -> bool {
        agent.agent.as_deref() == Some(&self.provider)
            && self.seq == agent.state_change_seq
            && self.name == agent.name
    }
}

pub(super) type Counts = Arc<HashMap<String, Binding>>;

#[derive(Default)]
pub(super) struct View {
    current: Counts,
    open_on_start: bool,
    updates: Option<mpsc::Receiver<Counts>>,
}

fn read(path: &Path) -> Option<Counts> {
    let file = std::fs::File::open(path).ok()?;
    let meta = file.metadata().ok()?;
    if !meta.is_file()
        || meta.len() > 1024 * 1024
        || SystemTime::now()
            .duration_since(meta.modified().ok()?)
            .ok()?
            >= Duration::from_secs(8)
    {
        return None;
    }
    serde_json::from_reader(file).ok().map(Arc::new)
}

impl View {
    pub fn on_open(&self, agents_only: bool) -> Option<Counts> {
        (agents_only && !self.current.is_empty()).then(|| self.current.clone())
    }

    #[cfg(test)]
    pub fn fixture(&mut self, counts: HashMap<String, Binding>) {
        self.current = Arc::new(counts);
    }
}

impl ClientShellState {
    pub(crate) fn start_pr_view(&mut self) {
        let Some(path) = std::env::var_os("HERDR_PR_VIEW") else {
            return;
        };
        self.pr_view.open_on_start = std::env::var_os("HERDR_PREVIEW_NAVIGATOR").is_some();
        let (tx, rx) = mpsc::sync_channel(1);
        self.pr_view.updates = Some(rx);
        std::thread::spawn(move || loop {
            let counts = read(Path::new(&path)).unwrap_or_default();
            if tx.send(counts).is_err() {
                break;
            }
            std::thread::sleep(Duration::from_secs(1));
        });
    }

    pub(crate) fn tick_pr_view(&mut self) -> bool {
        let Some(rx) = &self.pr_view.updates else {
            return false;
        };
        let Ok(next) = rx.try_recv() else {
            return false;
        };
        if self.pr_view.open_on_start && self.snapshot.is_some() {
            self.pr_view.open_on_start = false;
            if self.overlay.is_none() {
                self.pr_view.current = next;
                self.open_agent_navigator_overlay();
                return true;
            }
        }
        if self.pr_view.current == next {
            return false;
        }
        self.pr_view.current = next;
        if let Some(ClientShellOverlay::Navigator(n)) = &mut self.overlay {
            if n.prs.is_some() {
                n.prs = Some(self.pr_view.current.clone());
                return true;
            }
        }
        false
    }
}

#[test]
fn expired_corrupt_and_missing_views_hide_counts() {
    use std::fs;
    let path = std::env::temp_dir().join(format!("herdr-counts-{}", std::process::id()));
    let file = fs::File::create_new(&path).unwrap();
    fs::write(&path, b"{").unwrap();
    assert!(read(&path).is_none());
    fs::write(&path, br#"{"w1:p5":{"provider":"codex","seq":2,"counts":{"open":1,"merged":4,"stale":false,"attention":true}}}"#).unwrap();
    assert_eq!(read(&path).unwrap()["w1:p5"].counts.merged, 4);
    file.set_modified(SystemTime::now() - Duration::from_secs(9))
        .unwrap();
    assert!(read(&path).is_none());
    drop(file);
    fs::remove_file(&path).unwrap();
    assert!(read(&path).is_none());
}
