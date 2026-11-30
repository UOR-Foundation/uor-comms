# What uor-comms can take from CIRISEdge

A study of CIRISEdge for uor-comms, written 2026-11-30. Everything here is a **proposal** for the owner to
rule on, as in `docs/PHASE2-PROPOSALS.md`. Nothing in `host/` changed, `docs/DESIGN.md` is unchanged, and
the rules proposed below are written as LexLean modules in `app/src/Comms` that the kernel does not yet
build (section G says exactly what that means).

Source read: CIRISEdge at commit `ad1a68a` (2026-11-29), crate `ciris-edge` 45.3.1, starting at its README
section "The most advanced open peer-to-peer stack we know of" (`README.md` lines 24 to 66), then its
`src/transport`, `src/replication`, `src/chat.rs`, `docs/THREAT_MODEL.md`, `FSD/CIRIS_MESH.md`,
`docs/LIGHTNET_DARKNET.md`, `formal/onion_layers`, and the connection model it cites in its dependency
Leviculum (`docs/direct_link/` at tag `v0.34.0+ciris.4`: `DirectLinkPunch.tla`, `DirectLinkPunch.md`,
`matrix.md`, `frame-auth-note.md`). Code was read, not built or run. Paths below are CIRISEdge's unless they
start with `host/`, `app/` or `docs/`, which are this repository's. The earlier study of the same family,
`docs/CEWP-INSIGHTS.md`, covered CIRISEdge's README and `LIGHTNET_DARKNET.md` at the level of the
Constitution; this one reads the code.

## A. Summary

CIRISEdge is a large, real, single-author Rust library (about 369,000 lines in `src/`, 94,000 in `tests/`,
AGPL) that carries signed records between CIRIS nodes over Reticulum, through a CIRIS fork of the Leviculum
Rust implementation, with HTTPS as a fallback. It is not a general peer-to-peer stack, it does not run in a
browser, and most of the network machinery the README section advertises (addressing by key, path
discovery, hole punching, the connection model) lives in Leviculum, not in CIRISEdge.

Its README section overstates three things against its own evidence. The connection model it says
"proves" that both sides go direct together records that property (`NoLoneMove`) violated in four
scenarios with a lossy or slow relay (Leviculum `matrix.md`, gap G2 in `DirectLinkPunch.md`), and six of
its runs are capped, not exhaustive; nothing checks that the Rust matches the model. "Every byte on every
connection" is post-quantum only on Reticulum links: `docs/THREAT_MODEL.md` says the seal "does not cover
HTTPS", which is classical rustls with TLS 1.2 enabled. And "every limit in edge is one module" is not what
the code does (`route_fetch.rs`, `link_keying.rs`, `relay_tier.rs`, `egress_budget.rs` each keep their own).
Its threat model, by contrast, is candid, and section 9 of it is worth reading as a model for our own
`docs/STATUS.md`.

CIRISEdge does not solve the two limits uor-comms is known for. It has no TURN either: its last resort is a
"canonical" server the project runs, which our decisions 8 and 15 refuse. Its store-and-forward queue is in
memory, off by default, and has no wire protocol for fetching what waits (`src/transport/store_and_forward.rs`).

What it does have is a set of disciplines worth taking, and reading it against our host turned up two gaps
of our own (section C). Ranked, section F recommends:

1. **Adopt: bind the peer proof to the channel** (E1, now `Comms.Channel::proofAccepted`, adopted as decision 41). Today whoever carries
   the setup can sit between two peers unseen.
2. **Adopt: seal setup and show an address only to someone with a reason** (E2, `Comms.Setup::mayPublish`,
   `mayRevealAddress`). Today offers and answers, with every IP address in them, cross ntfy.sh in the clear,
   and anyone who knows a person's id can get one.
3. **Adopt: budgets in the model** (E5, `Comms.Budget`), which fills the "abuse control" gap `docs/DESIGN.md`
   lists as not designed.
4. **Adapt: members carry setup before the rendezvous** (E3, `Comms.Setup::route`), which cuts our load on
   ntfy.sh's rate limit at its source.
5. **Adapt: a member node may serve TURN** (E9), the honest answer to strict NATs within decision 15. No new
   rule: `Comms.Reach::mayForward` already covers it.
6. **Adapt, with slice 6: signed media chunks** (E7, `Comms.Chunk`), as `docs/CEWP-INSIGHTS.md` already
   recommended.
7. **Adapt: a path state machine with a two-sided commit** (E4, `Comms.Path`).
8. **Adapt, with the member node: mailbox bounds** (E6, `Comms.Mail`).
9. **Adapt: two direct rooms between the same two people resolve to one** (E8, `Comms.Pair`).

Rejected: Reticulum and LoRa transport, port prediction and the birthday spray, a project-run relay,
MLS for chat, onion routing and shaped links, replay windows, five-word verification codes. Section F gives
each reason. A post-quantum inner seal on our data channels (E10) is worth doing after E1 and is not
specified in the model.

E1 was adopted on 2026-11-30 as decision 41: `Comms.Channel`, RK-19, kernel operation 24, and the host's
proof bound to its channel. 45 more theorems are proposed. All were checked and verified by the hosted
LexLean prover on 2026-11-30 (section G); only `Comms.ChannelProofs` is in the kernel build.

## B. What CIRISEdge is, read from its code

| Area | What the code does | Where |
|---|---|---|
| Transport | Reticulum via Leviculum `v0.34.0+ciris.5` (LAN multicast, TCP, UDP, LoRa through RNode, I2P), and HTTPS (axum, reqwest, rustls with `ring` and TLS 1.2). No QUIC, WebRTC, WebSocket, libp2p or iroh; no wasm; no browser | `Cargo.toml` 994 to 1005, 735 to 800, 1257 to 1263; `src/transport/mod.rs` |
| Discovery | Reticulum's signed announces and path requests; LAN discovery is Reticulum's multicast, not mDNS; no DHT. Bootstrap is a baked "genesis bundle" naming serve nodes ("production has one") | `src/contact.rs` 37 to 47; `FSD/CIRIS_MESH.md` §0, §2.1 |
| Finding a person | Two keys per node: a federation key (Ed25519 + ML-DSA-65) that signs records, and a separate Reticulum identity (X25519 + Ed25519). A signed announce (Ed25519 only) or a hybrid-signed route row binds them; legitimacy is a directory whose chain ends at steward keys | `src/transport/identity_model.rs`; `docs/THREAT_MODEL.md` AV-42 |
| Private groups | Group addresses derived from what members hold, never announced; a two-person room's id is a hash of the two sorted ids | `src/scope_addressing.rs`; `src/chat.rs` 11 to 17 |
| NAT traversal | Leviculum moves a relayed link to a punched UDP path: a STUN-like "facilitator" (its own probe protocol) reports the public address, candidates go as signals over the relayed link, then simultaneous open, port prediction, and a capped "birthday" spray. Proposed only to people who share a room or are consented contacts, because proposing reveals the address. 1 hour backoff after a failure, retries doubling to 30 minutes | `src/transport/direct_path.rs` 4 to 50, 105 to 220, 280 to 330, 470 to 500 |
| Relays | Direct first; then a "roster relay" (a relay the destination was heard through whose node shares a room or is a consented contact), fewest hops then a seeded draw; the canonical server last. A relay admits forwarding only within a fraction of its capacity, with token buckets, except the canonical, which never refuses. Relays see addresses, sizes and timing | `src/transport/relay_tier.rs` 1 to 43 |
| Calls | Members relay for members along an application-layer multicast tree; every media chunk carries an Ed25519 signature under a per-stream key bound by a hybrid signature; a key seals at most 2^24 chunks. Up to four people in this release | `src/transport/av_call/alm.rs`; `src/transport/av_chunk_auth.rs`; issue #1052 |
| Link seal | Every edge frame on a Reticulum link sealed after one hybrid KEX per link (X25519 + ML-KEM-768), AES-256-GCM, separate keys per direction, a replay window of 128 per lane; a frame that fails to open closes the link. Only the responder is authenticated; a mutually authenticated handshake is "planned". No post-compromise security | `src/transport/link_seal.rs`; `docs/THREAT_MODEL.md` AV-53, R-C4 |
| Group keys | MLS through openmls 0.8.1 with an X-Wing suite keys call media and room addressing. Chat is not MLS: a key per community, sender and epoch wrapped to each member and rotated on revocation | `src/mls/`; `src/chat.rs` 19 to 37 |
| Offline delivery | Convergence, not acknowledgement: peers swap summaries, diffs and deliveries of content-addressed, append-only records (JSON). A separate queue (256 per destination, 64 MiB, 7 days, oldest evicted) is in memory, off by default, drained only through the Python binding | `src/replication/protocol.rs`; `src/transport/store_and_forward.rs` 80 to 88 |
| Abuse | A shared fair-eviction limiter ("charge the largest source") with backoff on repeated denial; at most 1,024 links awaiting a handshake; a stall guard (3 sends with nothing landing, or 30 s); deny-lists. The threat model concedes a swarm of new keys can fill the budget for first contact | `src/rate_limit.rs`; `link_seal.rs` 181; `link_stall.rs`; R-C5 |
| Formal | Leviculum's TLA+ model of the punch (TLC, bounded, hand-written from the code, with recorded counterexamples); in CIRISEdge itself, a TLA+ and Lean model of the dormant onion tier's layer deal, whose CI job is "to splice into" a workflow that does not exist. No protocol proofs of the seal, handshake or key schedule; no fuzzing; about 4,000 tests and a few property tests | Leviculum `docs/direct_link/`; `formal/onion_layers/` |
| Dormant | Onion routing (no deployment qualifies), packet-radio drivers (a trait only), NAT classification (reads "unknown"), consent-gated routes (off) | `src/onion/mod.rs`; `README.md` Status |

## C. Two gaps in uor-comms that the comparison exposed

Reading CIRISEdge's rule that a node "proposes only to a peer it shares a room with ... because proposing
reveals this node's public address" (`direct_path.rs` 105 to 122), and its responder-authenticated seal,
against `host/transport.mjs`:

**C1. The peer proof is not bound to the channel.** After a data channel opens, each side signs the other's
fresh nonce (`host/transport.mjs` 326 to 340: the signed bytes are the label and the nonce). WebRTC's DTLS
keys are authenticated only by the fingerprints in the offer and answer, and those travel over ntfy.sh. So
whoever can publish on the meeting topic, or ntfy.sh itself, can answer each side with its own fingerprints,
open one channel to each, and pass each nonce and signature through. Both sides then believe they hold a
proven channel to the other, and the party in the middle reads everything that is not sealed end to end:
which events and addresses are offered, read receipts, typing, presence, reports (which decision 37 leaves
unsealed on the channel), link previews. It cannot forge events, which are signed, nor read sealed content.
It can drop and delay at will.

**C2. Setup is in the clear, and a person's address goes to anyone who asks.** Offers and answers cross
ntfy.sh as plain JSON (`host/transport.mjs` 236 to 246), with every candidate address in them. A person's
identity topic is BLAKE3 over a label, their id and the hour (`topicFor`, line 44), and the id is public,
so anyone can derive it, listen to it, and say hello on it; a device answers a hello on its own topic with
an offer (`stranger`, lines 280 to 291). Anyone who knows a person's id can learn the IP addresses of their
online devices, hour by hour, and anyone listening on the topic reads every offer and answer published there.

Neither is in `docs/STATUS.md` as known. Both are fixed by host code alone; E1 and E2 put the rules in the
model first.

## D. Point by point

Each point says what CIRISEdge does, what uor-comms does, and what the idea would improve, replace,
conflict with, and cost.

**Transport.** CIRISEdge: Reticulum and HTTPS, native only. uor-comms: WebRTC data channels in the browser
(decisions 7 and 12). Reticulum gives mesh routing and radio, which a browser cannot open. *Improve:* nothing
reachable from a page. *Replace:* the whole transport. *Conflicts:* decisions 3, 7, 12. *Cost:* a native
host. Rejected.

**Discovery and rendezvous.** CIRISEdge floods signed announces through transport nodes and bootstraps from a
shipped bundle of servers; private groups use derived addresses, which we already adopted from the same
source (decision 15). What we lack is its habit of sending setup over a path that already exists: Leviculum
exchanges punch candidates over the relayed link, not over the rendezvous. *Improve:* a member connected to
both peers carries their offer and answer, so ntfy.sh is used only when no member can (E3); this attacks the
429 problem #70 worked around, and removes the third party from most setups in a group. *Replace:* nothing.
*Conflicts:* decision 12 says ntfy.sh carries the setup; E3 narrows it to "when no member can". *Cost:* one
transport message forwarded one hop, sealed to the target (E2).

**Who learns an address.** CIRISEdge proposes a punch only to room peers or consented contacts. uor-comms
offers to anyone saying hello on a device's identity topic (C2). *Improve:* E2 ties revealing an address to
a reason: a shared room, someone this device reached for, its own identity, or proof of holding a link the
person gave out. *Conflicts:* none; it is decision 15's "members only" carried down to addresses. *Cost:* an
invite link must carry something the hello can prove (a secret, or a tag derived from one); today's links
carry the Prism id, which is public, so a link joiner's first hello needs that addition. **Not verified:**
what Holo Messenger's invite link carries beyond the id.

**NAT traversal.** CIRISEdge has its own facilitator, port prediction and a birthday spray. A browser cannot
do any of that: ICE does simultaneous open with STUN candidates and nothing more, and a page cannot open raw
UDP sockets. *Improve:* nothing directly. The lesson that does carry is the backoff: a failed attempt with a
peer means a hard NAT pair, so try again later, not on every hello (E5's `backoff`). *Rejected* otherwise.

**Relaying.** CIRISEdge prefers roster relays (people you share a room with) to its canonical server,
spreads load with a seeded draw among equals, and lets a relay refuse beyond its capacity. uor-comms has the
member relay for fetches (`Comms.Reach::mayForward`, decision 15) and no limit or preference among
forwarders. *Improve:* a carrier preference every peer computes the same way (own device, then a member's
always-on node, then a joined member, ties by a seeded draw: `Comms.Path::carrierRank`, `prefers`), and a
relay that admits within capacity (`Comms.Budget::relayAdmits`). *Replace:* the canonical tier is **not**
proposed: it is a third party carrying traffic, which decisions 8 and 15 refuse. What fills its place is a
member's always-on node running a TURN server (E9): WebRTC already knows how to use one, it sees only DTLS
ciphertext, sizes and addresses, and `mayForward` already allows a member-owned node that consents.
*Conflicts:* decision 12 says "there is no TURN relay"; E9 amends it to "no third-party TURN". *Cost:* the
member node (P5, not built), a TURN server on it, and per-member credentials.

**Connection states.** CIRISEdge's best idea here is its discipline, not its proof: a link is in one of four
states with a short list of moves, a failed upgrade leaves the relayed path exactly as it was, and both sides
must confirm before traffic moves. Its own counterexample is the lesson: with a lossy carrier one side can
move alone, and a silence timeout is what recovers. uor-comms reports "direct", "members" or "none" per
member (`host/transport.mjs` 774 to 780) and has no model of the switch. *Improve:* `Comms.Path` (E4) states
the moves and proves the per-side guarantees: a failed or silent upgrade keeps the relay, a relayed path never
jumps to direct without an upgrade, a side moves only when it has both sent and heard confirmation, and a
silent direct path drops. That both sides end in the same state is a property of two machines and a lossy
carrier; it is not proved here, any more than CIRISEdge proved it. *Cost:* small host change once the member
relay carries whole channels, not only fetches.

**Identity.** CIRISEdge signs with Ed25519 and ML-DSA-65 together, keeps a transport key apart from the
identity key, and roots legitimacy in a steward directory. uor-comms takes identity from Prism ID (decision
24) and restates none of it. *Improve:* whether Prism ID's device signatures should be hybrid is Prism ID's
question, not ours; a forged signature needs a quantum computer at the time of forging, so the urgency is
lower than for encryption. *Rejected* as a uor-comms change; worth raising with Prism ID. The steward
directory is the opposite of decision 1's serverless identity.

**Encryption.** CIRISEdge seals every frame of a link with a hybrid post-quantum KEX; uor-comms seals content
and room keys with X-Wing (decisions 16, 27, 28) but its channels are WebRTC DTLS, which is classical. So
anyone recording a data channel today can later read, with a quantum computer, what travels on it outside
the content seal: event records (who sent what kind, when, citing what), receipts, presence, typing, reports.
*Improve:* E10, an inner seal on the data channel: each side encapsulates X-Wing to the other's device key
(devices already have one, decision 28), and frames are AES-256-GCM under a key from both encapsulations and
the two DTLS fingerprints. This also authenticates both sides, which CIRISEdge's seal does not. *Cost:*
moderate host work, an extra round trip at setup; needs E1 first. Not specified in the model: it is a rule
about bytes, and the kernel has nothing to decide. CIRISEdge's MLS is **rejected**: it would replace the key
schedule of decisions 28, 29 and 35, and CIRISEdge itself does not use it for chat. MLS's one real gain,
post-compromise security, is noted for a later study.

**Store-and-forward.** CIRISEdge's working answer is the same as ours: content-addressed records reconciled
by summaries (our `Comms.Sync` compares heads, which is cheaper than its per-record summaries; its issue
#1060 records that cost). Its explicit queue gives numbers worth copying: a cap per destination, a total
cap, a time to live, oldest evicted. *Improve:* `Comms.Mail::mayKeep` (E6) bounds what an always-on member
node keeps: only for a recipient who holds that epoch, only while younger than its time to live, only below
its cap. *Conflicts:* none; it narrows `mayHoldMail`. *Cost:* nothing until the member node exists (P5).
CIRISEdge's push-to-wake through its canonical server is the shape P5 already proposed, minus the server.

**Replay.** CIRISEdge keeps sliding replay windows per sender and per lane. uor-comms admits by content
address, so a replayed event is the same event, and a read marker only moves forward (decision 22).
*Rejected:* nothing to add. One gap of the same kind remains open, as `docs/STATUS.md` says: nothing beyond
"one ask held per person and room" limits how often notes are sent, which E5 addresses.

**Abuse and budgets.** CIRISEdge has a shared limiter, caps on pending handshakes, a stall guard and
deny-lists, and concedes that minted keys can starve first contact. uor-comms: `docs/DESIGN.md` lists abuse
control as not designed; the host holds one ask per person and room, 200 notes of a kind per room, a
30-second pause after a 429 that the code itself marks "not a model rule". *Improve:* `Comms.Budget` (E5)
puts the shape of every limit in the model: a queue admits only below a per-source share and a total
capacity, a relay only below its capacity, a pause is at least the floor and at least what the server asked,
and a backoff after failure stays between its floor and its cap and grows below the cap. The numbers stay
the host's, passed in, as `Comms.Rules` takes the required power. CIRISEdge's "charge the largest source"
eviction needs a list of sources, which this prover handles poorly; it is left to the host. *Cost:* small.

**Media.** CIRISEdge signs every chunk and lets relays check before forwarding, and retires a stream key
before 2^24 chunks. `docs/CEWP-INSIGHTS.md` recommended the first already, unbuilt because slice 6 has no
media code. *Improve:* `Comms.Chunk` (E7) states the relay's rule: forward a chunk only if its signature
holds, its stream key is bound by a device signature, that device may sign, and its sender is in the call;
seal no chunk past the key's limit. *Cost:* in a browser, signing media frames needs encoded transforms
(`RTCRtpScriptTransform`) and an Ed25519 signature per frame. **Not verified:** the cost of that per frame
on a phone browser, and Ed25519 in WebCrypto across the browsers Holo Messenger supports.

**Two-person rooms.** CIRISEdge derives a two-person room's id from the sorted pair of ids, so two people
always meet in one room. uor-comms names a room by its creating event, so two people who create a direct
room at the same moment get two, both of which stand (`docs/STATUS.md`). *Improve:* `Comms.Pair::kept` (E8):
of two direct rooms between the same two people, both peers keep the one with the lower address and show the
other as earlier history. Deriving the room id instead would change `Comms.Create` and every proof built on
it; the lower-address rule changes nothing proved. *Conflicts:* none; decision 13 already reuses a room held.

**Formal guarantees.** CIRISEdge's formal work is model checking of a dependency's protocol, bounded,
hand-written, with recorded counterexamples, not run in CI; and Lean arithmetic for a dormant feature. Our
kernel is compiled from the model and every theorem runs in the gate, which is stronger where it applies.
What CIRISEdge has and we lack is any model of interleavings: two machines and a carrier that loses messages.
Our prover's arithmetic is linear and cannot carry that. *Not proposed:* a bounded model check of setup and
glare would be the honest complement, as a separate piece of work.

## E. The proposals

Each names its module, its rules and its theorems. Section G gives the proof status of every theorem.

### E1. Bind the peer proof to the channel (`Comms.Channel::proofAccepted`): adopted, decision 41

Each side signs, with its Prism device, the label, the other's nonce, and the two DTLS fingerprints as it
sees them (its own and the peer's, from the local and remote descriptions). The checker accepts only when the
signature holds and the fingerprints signed are the channel's two ends as the checker sees them. A party in
the middle has its own fingerprint on each leg, so a proof made on one leg fails on the other.

Rule: `Comms.Channel::proofAccepted signatureValid senderEndMatches receiverEndMatches`, the form
`Comms.Admission::admitted` takes for an address: the kernel compares the 32-byte fingerprints itself
(operation 24, `sameAddress`) and passes the two matches to the rule. Theorems: `forgedProofRefused`,
`proofForAnotherChannelRefused`, `proofForAnotherReceiverRefused`, `boundProofAccepted`,
`acceptedOnlyWhenAllHold`. Built: `host/transport.mjs` signs `proofBytes(nonce, own end, other end)` with
version 2 of the label and asks `engine.channelProofAccepted`; RK-19 pins the rule.

Improves: closes C1. Replaces: the nonce-only proof. Conflicts: none. Cost: a few lines in
`host/transport.mjs`; old and new peers cannot prove to each other, so it ships as a protocol version.

### E2. Seal setup; show an address only to someone with a reason (`Comms.Setup::mayPublish`, `mayRevealAddress`)

A hello (a session id and nothing else) may cross the rendezvous as it is; an offer or an answer only
sealed, and nothing else at all. A device offers, or answers, revealing its candidates, only to a peer that
shares a room with it, that it reached for, that is its own identity, or that proved it holds a link this
person gave out.

Sealing key: on a room topic, a key derived from the epoch secret the topic is already derived from; on an
identity topic, X-Wing to the target device's key when the sender has it, or a key derived from the invite
link's secret. Rules: `mayPublish kind sealed`, `mayRevealAddress sharesRoom reachedFor ownIdentity
holdsLink`. Theorems: `offerNeverInClear`, `answerNeverInClear`, `helloNeedsNoSeal`,
`unknownSetupNeverPublished`, `strangerLearnsNoAddress`, `roomPeerMayLearnAddress`.

Improves: closes C2; ntfy.sh then sees topics, timing and its clients' own addresses, and no one else's.
Conflicts: none. Cost: host sealing of two message kinds; an invite link that carries a secret (open, see D).
Limit: a peer that shares a room still learns your address, as in any direct connection.

### E3. Members carry setup before the rendezvous (`Comms.Setup::route`, `mayCarrySetup`)

When this device is connected to someone who is joined in a room with both peers, or to a device of either
peer, the offer and answer go through that connection, sealed as in E2. The rendezvous is used only when no
such carrier exists, and never while it has asked us to wait.

Rules: `route memberCarrier pausedUntil now` (0 through a member, 1 the rendezvous, 2 wait),
`mayCarrySetup joinedWithBoth deviceOfEither`. Theorems: `memberCarriesSetupFirst`,
`rendezvousOnlyWithoutMember`, `pausedRendezvousNotUsed`, `strangerCarriesNoSetup`.

Improves: fewer requests to ntfy.sh (the 429s that #69 and #70 worked around) and no third party in most
group setups. Conflicts: amends decision 12 ("ntfy.sh carries only the connection setup") to "when no member
can". Cost: one forwarded message kind. Limit: a first contact, and a direct chat where neither has another
device online, still need the rendezvous.

### E4. A path state machine with a two-sided commit (`Comms.Path`)

States: none (0), relayed (1), upgrading (2), direct (3). Signals: a relay found (0), try direct (1), both
confirmed (2), the attempt failed (3), silence (4), closed (5), direct at once (6). A side reports "both
confirmed" only when `commits sentOwn heardPeer`. Carriers rank own device (0), member node (1), joined
member (2), anyone else (3, never eligible); `prefers` orders by rank, then by a seeded draw, so peers spread
over equals instead of herding onto one.

Theorems: `closingEndsThePath`, `failedUpgradeKeepsTheRelay`, `silentUpgradeKeepsTheRelay`,
`relayedNeverJumpsToDirect`, `directOnlyByCommitOrAtOnce`, `silentDirectPathDrops`, `pathStaysInRange`,
`noMoveWithoutPeer`, `noMoveWithoutOwnConfirm`, `strangerNeverCarries`, `ownDeviceCarriesFirst`,
`lowerRankAlwaysPreferred`, `preferenceIsStrict`, `preferenceIsTotal`.

Improves: makes the member relay's retirement (`Comms.Reach::mayForward`, "a direct path retires it") a
defined switch instead of host judgement. Conflicts: none. Cost: host changes when the member relay carries
whole channels. Limit: not proved that both sides agree (D, "Connection states").

### E5. Budgets in the model (`Comms.Budget`)

Rules: `mayQueue fromSource total perSource capacity` for asks, reports, notes and pending setups;
`relayAdmits forwarding capacity`; `pause floor askedWait` after a 429; `backoff previous floor cap` after a
failed setup with the same peer. Theorems: `sourceNeverPastItsShare`, `queueNeverPastCapacity`,
`relayNeverPastCapacity`, `pauseAtLeastFloor`, `pauseAtLeastAsked`, `backoffNeverPastCap`,
`backoffAtLeastFloor`, `backoffGrowsBelowCap`.

Improves: the 30-second pause becomes a model rule; asks get a per-person share. Conflicts: none. Cost: small.
Limit: a swarm of fresh Prism ids each gets its own share; a per-source budget does not stop that, as
CIRISEdge concedes of itself.

### E6. Mailbox bounds (`Comms.Mail::mayKeep`)

A holder keeps mail only if `Comms.Reach::mayHoldMail` allows it, the recipient holds the mail's epoch
(`Comms.Epoch::holdsKey`), the mail is younger than its time to live, and the holder is below its cap; a new
item over the cap evicts the oldest (host). Theorems: `mailForARemovedMemberNotKept`,
`mailBeforeJoiningNotKept`, `expiredMailDropped`, `mailboxNeverPastCap`, `aPhoneNeverKeepsMail`.

Cost: nothing until the member node is built. Owner's numbers: CIRISEdge uses 256 per destination and 7 days.

### E7. Signed media chunks (`Comms.Chunk`)

Rules: `relayForwards chunkSigned bindingSigned deviceMaySign senderInCall`, `maySeal sealedUnderKey
limit`. Theorems: `unsignedChunkNotForwarded`, `unboundStreamKeyNotForwarded`,
`removedDeviceStreamNotForwarded`, `outsiderStreamNotForwarded`, `soundChunkForwarded`,
`streamKeyRetiresAtLimit`. Cost: with slice 6 (D, "Media").

### E8. One direct room per pair (`Comms.Pair::kept`)

Rule: of two direct rooms between the same two people, keep the one with the lower address. Theorems:
`oneDirectRoomIsKept`, `neverBothDirectRoomsKept`. That every peer keeps the same one follows from the rule
being a function of the two addresses. Cost: the host compares the addresses of the direct rooms it holds
with a person.

### E9. A member node may serve TURN (no new rule)

A member's always-on node runs a TURN server and gives credentials to the devices of people it shares rooms
with. `Comms.Reach::mayForward` already decides it: a member-owned node that consents, never once a direct
path exists. Improves: reach across symmetric NATs, the limit uor-comms is known for, without a third party.
Conflicts: decision 12's "no TURN relay", which this narrows to "no third-party TURN". Cost: the member node
(P5).

### E10. A post-quantum inner seal on data channels (not modelled)

As in D, "Encryption". Proposed after E1, as host code; there is no decision for the kernel to make.

## F. Ranked recommendation

| Rank | Idea | Verdict | Why |
|---|---|---|---|
| 1 | E1 channel-bound proof | Adopted, decision 41 | A real gap (C1) with a small fix and no conflict |
| 2 | E2 sealed setup, addresses by reason | Adopt now | A real gap (C2); one open question, what an invite link carries |
| 3 | E5 budgets | Adopt now | Fills a gap `docs/DESIGN.md` names; moves a host constant into the model |
| 4 | E3 members carry setup | Adapt | Attacks the ntfy.sh rate limit at its source; narrows decision 12 |
| 5 | E9 member TURN | Adapt, with the member node | The only honest answer to strict NATs inside decision 15 |
| 6 | E7 signed chunks | Adapt, with slice 6 | Already recommended by the CEWP study; needs media code |
| 7 | E4 path machine | Adapt | Useful once the member relay carries channels; per-side guarantees only |
| 8 | E10 inner PQ seal | Adapt, after E1 | Protects metadata from later decryption; no model rule |
| 9 | E6 mailbox bounds | Adapt, with the member node | Cheap to state now, useless until P5 |
| 10 | E8 one direct room | Adapt | Closes a race `docs/STATUS.md` lists; small |
| | Reticulum, LoRa, mesh routing | Reject | Not reachable from a browser (decisions 7, 12) |
| | Port prediction, birthday spray, own facilitator | Reject | A page cannot open raw sockets; ICE does what a browser can |
| | A project-run relay of last resort | Reject | A third party carrying traffic (decisions 8, 15); E9 instead |
| | MLS for room keys | Reject for now | Replaces decisions 28, 29, 35; CIRISEdge does not use it for chat either |
| | Hybrid ML-DSA signatures | Not ours | Prism ID's (decision 24); worth raising there |
| | Onion routing, shaped links | Reject | Dormant in CIRISEdge; latency cost, as the CEWP study found |
| | Replay windows | Reject | Content addressing already makes a replay the same event |
| | Five-word verification codes | Reject | Decision 34's 30 digits are stronger; CIRISEdge documents a weakness in its own |
| | Steward-rooted key directory | Reject | A trusted root is the server decision 1 removes |

## G. Proved, stated, and what is not done

**Verified.** All 50 theorems (5 adopted, 45 proposed) were checked (`lexlean check`), found canonical (`lexlean fmt --check`) and
verified (`lexlean verify`: the Lean kernel, with each theorem's axioms matched exactly) on the hosted
LexLean prover on 2026-11-30, profile `prism-app`, one draft per module, with this repository's own
`Comms.Epoch` and `Comms.Reach` where a module imports them: `Comms.ChannelProofs` 5 (adopted), and
`Comms.SetupProofs` 10, `Comms.PathProofs` 14,
`Comms.BudgetProofs` 8, `Comms.MailProofs` 5, `Comms.ChunkProofs` 6, `Comms.PairProofs` 2. The files
verified are byte for byte the files in this change. Two theorems are stated as implications over a
variable, because the prover's arithmetic finds nothing to work on when the rule is applied to a literal:
`roomPeerMayLearnAddress` (a peer that shares a room may learn the address) and `helloNeedsNoSeal` (a hello
may go unsealed). Those runs are diagnostics, as `docs/STATUS.md` says of every hosted run; the gate's run
is the one that counts: it proves `Comms.ChannelProofs` and not yet the proposals.

**Not in the gate.** The twelve proposal modules sit in `app/src/Comms` and are canonical as `lexlean fmt` writes
them, but they are not entrypoints in `app/lexlean.toml`, have no `RK` id in `model/ids.toml`, and no
kernel operation asks them. So `prismpm verify` in CI does not prove them, and nothing in `host/` follows
them. On adoption, each adopted module becomes an entrypoint, gets an id and a scenario (`AGENTS.md`, R3),
and, where the kernel answers it, an operation; with the acceptance vectors capped at 113, the new
operations would be tested by `host/test.mjs` against the built kernel, as the attachment rules are.

**Only stated, not proved.** That both sides of a link end in the same state (E4); that the host signs and checks the
right fingerprints (E1, tested only in that honest peers still connect); that the host seals what E2 says; that a swarm of ids cannot exhaust a budget (E5);
that every peer picks the same direct room (E8), beyond the rule being a function of two addresses.

**Assumed.** That two DTLS endpoints with different certificates have different fingerprints (E1), and that
X-Wing and AES-256-GCM are secure, as `docs/STATUS.md` already assumes.

## H. Decisions for the owner

1. **E2.** E1 is adopted (decision 41). Treat C2 as a defect and adopt E2? It needs a ruling on what an
   invite link carries, so a link joiner can prove it: today the link carries only the public Prism id, and
   `host/transport.mjs` accepts anyone who comes to a person's own identity topic for that reason.
2. **E3.** Narrow decision 12 so ntfy.sh carries setup only when no member can?
3. **E5.** Adopt budgets in the model, with the host passing the numbers?
4. **E9.** Narrow decision 12's "no TURN relay" to "no third-party TURN", for the member node?
5. **E4, E6, E7, E8, E10.** Adopt now as model text, building each with the slice it belongs to?
6. **Rejections.** Agree with section F's rejections, MLS in particular?

## I. Not verified

- Leviculum's code, CIRISVerify (where the hybrid KEX lives) and CIRISPersist were not read; what CIRISEdge
  says of them is its own account. Whether its post-quantum layer has forward secrecy could not be checked.
- The model's counts: the README says 107 scenarios; the matrix read lists 109 rows, 6 of them capped.
- What Holo Messenger's invite link carries beyond the Prism id (E2).
- The cost of signing media frames in a phone browser, and Ed25519 in WebCrypto across supported browsers (E7).
- C1 and C2 were found by reading `host/transport.mjs`; neither was demonstrated against a running page.
- Nothing proposed here was built or run.
