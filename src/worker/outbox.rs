// SPDX-License-Identifier: Apache-2.0
//! What the worker has to tell the server, kept until the server confirms it, so a lost connection
//! loses nothing: everything unconfirmed is sent again on the next one, in order.

use std::collections::{HashSet, VecDeque};
use std::sync::Mutex;

use tokio::sync::Notify;
use uuid::Uuid;

use crate::protocol::{SessionEvent, WorkerMsg};

/// Most messages kept. Beyond it streamed text is dropped (the chat misses some words; never a status).
const MAX: usize = 50_000;

#[derive(Default)]
pub struct Outbox {
    inner: Mutex<Inner>,
    wake: Notify,
}

#[derive(Default)]
struct Inner {
    last: u64,
    items: VecDeque<(u64, WorkerMsg)>,
}

impl Outbox {
    pub fn send(&self, m: WorkerMsg) {
        let mut i = self.inner.lock().unwrap();
        if i.items.len() >= MAX && matches!(&m, WorkerMsg::Event { event: SessionEvent::TextDelta { .. }, .. }) {
            return;
        }
        i.last += 1;
        let n = i.last;
        i.items.push_back((n, m));
        drop(i);
        self.wake.notify_one();
    }

    /// The first message after number `n`, once there is one.
    pub async fn after(&self, n: u64) -> (u64, WorkerMsg) {
        loop {
            let wake = self.wake.notified();
            {
                let i = self.inner.lock().unwrap();
                // Numbers are consecutive, so the position follows from the first one's.
                if let Some(first) = i.items.front().map(|x| x.0) {
                    if let Some(m) = i.items.get((n + 1).saturating_sub(first) as usize) {
                        return m.clone();
                    }
                }
            }
            wake.await;
        }
    }

    /// The server has everything up to `n`.
    pub fn confirm(&self, n: u64) {
        let mut i = self.inner.lock().unwrap();
        while i.items.front().is_some_and(|x| x.0 <= n) {
            i.items.pop_front();
        }
    }

    /// Number `n` will never be sent. What came before it may still be unconfirmed, so its place stays: with
    /// something small in it that changes nothing.
    pub fn confirm_one(&self, n: u64) {
        let mut i = self.inner.lock().unwrap();
        let Some(first) = i.items.front().map(|x| x.0) else { return };
        if let Some(x) = i.items.get_mut((n - first) as usize) {
            if let WorkerMsg::Event { session_id, .. } = x.1 {
                x.1 = WorkerMsg::Event { session_id, event: SessionEvent::Tool { summary: "(a step too big to show)".into(), detail: None } };
            } else {
                x.1 = WorkerMsg::Diff { request_id: Uuid::nil(), ok: false, stat: String::new(), patch: String::new(), error: String::new(), work: None };
            }
        }
        drop(i);
        self.wake.notify_one();
    }

    /// Nobody will take it any more.
    pub fn clear(&self) {
        self.inner.lock().unwrap().items.clear();
    }

    pub fn is_empty(&self) -> bool {
        self.inner.lock().unwrap().items.is_empty()
    }

    /// Turns whose end is unconfirmed.
    pub fn turns(&self) -> Vec<(Uuid, i64)> {
        self.inner
            .lock()
            .unwrap()
            .items
            .iter()
            .filter_map(|(_, m)| match m {
                WorkerMsg::Status { session_id, turn, .. } => Some((*session_id, *turn)),
                _ => None,
            })
            .collect()
    }

    /// Sessions with something unconfirmed.
    pub fn sessions(&self) -> HashSet<Uuid> {
        self.inner
            .lock()
            .unwrap()
            .items
            .iter()
            .filter_map(|(_, m)| match m {
                WorkerMsg::Status { session_id, .. } | WorkerMsg::Event { session_id, .. } => Some(*session_id),
                _ => None,
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(session_id: Uuid, t: &str) -> WorkerMsg {
        WorkerMsg::Event { session_id, event: SessionEvent::TextDelta { text: t.into() } }
    }

    #[tokio::test]
    async fn keeps_messages_until_confirmed() {
        let (o, s) = (Outbox::default(), Uuid::new_v4());
        for t in ["a", "b", "c"] {
            o.send(text(s, t));
        }
        assert_eq!(o.after(0).await.0, 1);
        assert_eq!(o.after(2).await.0, 3);
        o.confirm(2);
        assert_eq!(o.after(0).await.0, 3, "a new connection starts at the first unconfirmed one");
        assert_eq!(o.sessions(), HashSet::from([s]));
        o.confirm(3);
        assert!(o.is_empty());
        // Waits for the next one.
        let next = async { o.after(3).await.0 };
        let later = async { o.send(text(s, "d")) };
        assert_eq!(tokio::join!(next, later).0, 4);
    }

    #[test]
    fn when_full_only_streamed_text_is_dropped() {
        let (o, s) = (Outbox::default(), Uuid::new_v4());
        for _ in 0..MAX + 5 {
            o.send(text(s, "x"));
        }
        o.send(WorkerMsg::Event { session_id: s, event: SessionEvent::TextDone { text: String::new() } });
        assert_eq!(o.inner.lock().unwrap().items.len(), MAX + 1);
    }
}
