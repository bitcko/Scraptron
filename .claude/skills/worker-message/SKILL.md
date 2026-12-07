---
name: worker-message
description: Add a request/answer between the Scraptron server and its workers over the worker WebSocket (protocol enums, hub reply channel, worker handler, server endpoint, fake-worker test). Use when the server needs something only a worker machine can do or know.
---

# A new server ⇄ worker message

Workers keep one WebSocket to the server (`routes/workers.rs` `run_socket`). Messages are JSON tagged with `type` (`src/protocol.rs`). The server asks with `ServerMsg` and the worker answers with `WorkerMsg`, matched by `request_id`. `CheckRepo` → `RepoInfo` and `ListDir` → `Dir` are the models to copy.

## Steps

1. **Protocol** (`src/protocol.rs`):
   - Add `ServerMsg::DoThing { request_id: Uuid, … }` and `WorkerMsg::ThingDone { request_id: Uuid, result: ThingResult }`.
   - New fields that older peers may not send get `#[serde(default)]`. Workers update themselves, but a worker can be older than the server for a while.
   - Result structs: `#[derive(Debug, Clone, Default, Serialize, Deserialize)]`.
2. **Hub** (`src/hub.rs`):
   - Add a field `things: Mutex<HashMap<Uuid, oneshot::Sender<ThingResult>>>` and initialise it in `impl Default for Hub`.
   - Add `expect_thing(request_id) -> Receiver` and `deliver_thing(request_id, result)`.
3. **Server side:**
   - In `routes/workers.rs` `handle` (the `WorkerMsg` match), add `WorkerMsg::ThingDone { request_id, result } => s.hub.deliver_thing(request_id, result)`.
   - The endpoint:
     1. Checks access to the worker.
     2. Checks `s.hub.is_online(w)`; offline is a 409 with a clear message.
     3. `let rx = s.hub.expect_thing(id); s.hub.send(w, ServerMsg::DoThing{..});`
     4. `tokio::time::timeout(Duration::from_secs(N), rx)`. A timeout means "did not answer (an older worker can't do this; restart it)".
4. **Worker side** (`src/worker/mod.rs`, the `ServerMsg` match):
   - Handle it in `tokio::spawn`, or `spawn_blocking` for file system work, so the connection loop never waits.
   - Send the answer with `out.send(WorkerMsg::ThingDone{..})`.
   - Put the logic in its own module (`worker/files.rs`, `worker/git.rs`) with unit tests.
   - Expand `~` on the worker, not on the server.
5. **Security:**
   - Never let the request name a command, flags or arbitrary paths without validation.
   - Keep the data a worker returns to what the asking person may see: a worker's files are its owner's.
6. **Tests:**
   - Unit-test the worker function.
   - API test with a fake worker that answers using the real function:

```rust
let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
state.hub.connect(wid, tx);
let hub = state.hub.clone();
tokio::spawn(async move {
    while let Some(m) = rx.recv().await {
        if let scraptron::protocol::ServerMsg::DoThing { request_id, .. } = m { hub.deliver_thing(request_id, /* real fn */); }
    }
});
```

7. Restart the server so the local worker runs the new code (`run-scraptron`). Other workers update on their own when they reconnect.
