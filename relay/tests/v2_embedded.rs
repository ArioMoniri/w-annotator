//! The relay inside the desktop app: rooms are made only from this computer.
//! Which peers may make a room is unit-tested in `src/lib.rs`; here the host,
//! which always connects over loopback, still makes its room and guests join.

mod common;

use common::*;

#[tokio::test]
async fn the_host_still_makes_a_room_over_loopback_and_guests_join() {
    let relay = TestRelay::with(|c| c.local_create_only = true).await;
    let (_host, guests) = relay.room("EMBED001", "shared", 1).await;
    assert_eq!(guests.len(), 1);
    // A second room too: the rule is about where, not how many.
    relay.create("EMBED002", "host-view").await;
}
