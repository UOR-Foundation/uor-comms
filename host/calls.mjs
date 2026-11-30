// One-to-one calls (docs/DESIGN.md decisions 38 to 40): ringing, accepting and hanging up over the data
// channel two peers already share, and the audio on that same WebRTC connection, renegotiated over the
// channel, so a call asks the rendezvous for nothing.
//
// Who decides. Every step of a call is the kernel's (`Comms.Call::step`, operation 5): this layer only
// says which signal arrived. Signals: 0 this side calls, 1 a ring arrives, 2 this side accepts, 3 the
// other side answered, 4 anyone hangs up. When both sides call at once, the call with the lower id
// yields (`Comms.Call::yields`), so exactly one call is left.
//
// How. A call rings every connected device of the person; the first that accepts takes the call and the
// others are told it was answered elsewhere. Media is added to that one peer's connection; each side
// renegotiates over the channel with the "perfect negotiation" pattern, the politer side giving way when
// both offer at once. A call reaches a person only while one of their pages is open.
import { hex } from "./event.mjs";

const STATE = Object.freeze({ idle: 0, calling: 1, ringing: 2, connected: 3, ended: 4 });
const SIGNAL = Object.freeze({ call: 0, ring: 1, accept: 2, answered: 3, hangUp: 4 });

/**
 * `step(state, signal)` is the kernel's answer, a state's name (`engine.callStep`). `self` is this page's
 * session id: the side with the larger one offered the connection, so the smaller is the polite one.
 * `ringFor` is how long a call rings unanswered before it ends as missed.
 */
export function callLayer({ step, self, random, now = () => Date.now(), ringFor = 45_000 }) {
  const calls = new Map(); // id -> call
  const listeners = new Set();
  const negotiating = new WeakMap(); // peer -> { makingOffer }

  const view = (c) => ({ id: c.id, with: c.with, role: c.role, video: c.video, state: Object.keys(STATE)[c.state], reason: c.reason ?? null,
    remote: c.remote ?? null, startedAt: c.startedAt, connectedAt: c.connectedAt ?? null, endedAt: c.endedAt ?? null });
  const emit = (c) => { for (const listener of listeners) listener(view(c)); };

  /** Moves a call by one signal, as the kernel answers; answers whether its state changed. */
  async function move(c, signal) {
    const next = STATE[await step(c.state, signal)];
    if (next === undefined || next === c.state) return false;
    c.state = next;
    if (next === STATE.connected) c.connectedAt = now();
    if (next === STATE.ended) { c.endedAt = now(); clearTimeout(c.timer); unplug(c); }
    emit(c);
    return true;
  }

  /**
   * The caller's tracks join the call's one peer connection, and renegotiation follows. The callee adds no
   * line of its own: it answers on the caller's (`answerOn`), so each kind of media has one line both ways
   * and the two sides never offer at once.
   */
  function plug(c) {
    if (!c.peer || !c.local || c.senders || c.role !== "caller") return;
    c.senders = c.local.getTracks().map((track) => c.peer.pc.addTrack(track, c.local));
  }
  /** The callee's media goes out on the lines the caller's offer opened, before it answers. */
  async function answerOn(peer) {
    for (const c of calls.values()) {
      if (c.peer !== peer || c.role !== "callee" || c.state !== STATE.connected || !c.local) continue;
      c.senders ??= [];
      for (const transceiver of peer.pc.getTransceivers()) {
        const kind = transceiver.receiver.track?.kind;
        const track = kind && c.local.getTracks().find((x) => x.kind === kind);
        if (!track || transceiver.sender.track || c.senders.includes(transceiver.sender)) continue;
        await transceiver.sender.replaceTrack(track);
        transceiver.sender.setStreams?.(c.local);
        transceiver.direction = "sendrecv";
        c.senders.push(transceiver.sender);
      }
    }
  }
  function unplug(c) {
    for (const sender of c.senders ?? []) { try { c.peer.pc.removeTrack(sender); } catch { /* the connection is gone */ } }
    c.senders = [];
  }

  async function end(c, reason, tell = true) {
    if (c.state === STATE.ended) return;
    c.reason ??= reason;
    if (tell) for (const p of c.rung) p.send({ t: "call", id: c.id, s: "hangup", reason });
    await move(c, SIGNAL.hangUp);
  }

  return {
    /** Called by the transport for each proven peer: renegotiation and incoming tracks. */
    attach(peer) {
      const state = { makingOffer: false };
      negotiating.set(peer, state);
      peer.pc.addEventListener("negotiationneeded", async () => {
        if (!peer.identity || peer.channel?.readyState !== "open") return; // the first connection is the transport's
        try {
          state.makingOffer = true;
          await peer.pc.setLocalDescription();
          peer.send({ t: "sdp", d: { type: peer.pc.localDescription.type, sdp: peer.pc.localDescription.sdp } });
        } catch { /* a newer negotiation took over */ } finally { state.makingOffer = false; }
      });
      peer.pc.addEventListener("track", (e) => {
        for (const c of calls.values()) {
          if (c.peer !== peer || c.state === STATE.ended) continue;
          c.remote = e.streams[0] ?? new MediaStream([e.track]);
          emit(c);
        }
      });
    },
    /** A proven peer went away: a call it carried, or was ringing on, ends. */
    lost(peer) {
      for (const c of calls.values()) {
        if (c.state === STATE.ended) continue;
        c.rung.delete(peer);
        if (c.peer === peer || (!c.peer && c.rung.size === 0)) end(c, "lost", false);
      }
    },
    /** A call or renegotiation message from a proven peer. */
    async receive(peer, m) {
      if (m.t === "sdp") {
        const state = negotiating.get(peer);
        const polite = self < peer.id;
        const collision = m.d?.type === "offer" && (state?.makingOffer || peer.pc.signalingState !== "stable");
        if (collision && !polite) return;
        await peer.pc.setRemoteDescription(m.d);
        if (m.d.type === "offer") {
          await answerOn(peer);
          await peer.pc.setLocalDescription();
          peer.send({ t: "sdp", d: { type: peer.pc.localDescription.type, sdp: peer.pc.localDescription.sdp } });
        }
        return;
      }
      if (m.t !== "call" || typeof m.id !== "string") return;
      const c = calls.get(m.id);
      if (m.s === "ring") {
        if (c) return;
        // Both called at once: the lower id yields (`Comms.Call::yields`), so one call is left.
        const crossed = [...calls.values()].find((x) => x.with === peer.identity && x.role === "caller" && x.state === STATE.calling);
        if (crossed) {
          if (!(crossed.id < m.id)) return; // theirs yields to ours: they end it on our ring
          await end(crossed, "crossed");
        }
        const call = { id: m.id, with: peer.identity, role: "callee", video: Boolean(m.video), state: STATE.idle, peer, rung: new Set([peer]), startedAt: now() };
        calls.set(m.id, call);
        await move(call, SIGNAL.ring);
        return;
      }
      if (!c || (c.with !== peer.identity)) return;
      if (m.s === "accept" && c.role === "caller" && c.state === STATE.calling) {
        c.peer = peer;
        for (const other of c.rung) if (other !== peer) other.send({ t: "call", id: c.id, s: "hangup", reason: "elsewhere" });
        c.rung = new Set([peer]);
        clearTimeout(c.timer);
        await move(c, SIGNAL.answered);
        plug(c);
        return;
      }
      if (m.s === "hangup") {
        // A device ringing declined: the call ends at once, and the person's other devices stop ringing.
        if (c.role === "caller" && c.state === STATE.calling && c.rung.has(peer)) {
          c.reason ??= m.reason ?? "declined";
          return end(c, "elsewhere");
        }
        c.reason ??= m.reason ?? (c.state === STATE.ringing ? "missed" : "hung up");
        if (c.peer === peer || c.role === "callee") await move(c, SIGNAL.hangUp);
      }
    },
    api: (connected) => ({
      /** Calls a person on every device of theirs connected now. Answers the call's id. */
      async start(withHex, local, { video = false } = {}) {
        const devices = connected(withHex);
        if (!devices.length) throw Object.assign(new Error("not connected"), { reason: "not connected" });
        if ([...calls.values()].some((x) => x.with === withHex && x.state !== STATE.ended)) throw Object.assign(new Error("already in a call"), { reason: "busy" });
        const id = hex(random(16));
        const c = { id, with: withHex, role: "caller", video, state: STATE.idle, peer: null, local, rung: new Set(devices), startedAt: now() };
        calls.set(id, c);
        await move(c, SIGNAL.call);
        for (const p of devices) p.send({ t: "call", id, s: "ring", video });
        c.timer = setTimeout(() => { if (c.state === STATE.calling) end(c, "missed"); }, ringFor);
        return id;
      },
      /** Accepts a ringing call with this side's media. */
      async accept(id, local) {
        const c = calls.get(id);
        if (!c || c.role !== "callee" || c.state !== STATE.ringing) throw Object.assign(new Error("not ringing"), { reason: "not ringing" });
        c.local = local;
        if (await move(c, SIGNAL.accept)) c.peer.send({ t: "call", id, s: "accept" }); // its media goes out on the caller's offer
      },
      /** Ends a call: declining while it rings (as busy, when this side is in another call), cancelling while it calls, hanging up once connected. */
      async hangUp(id, { busy = false } = {}) {
        const c = calls.get(id);
        if (!c) return;
        await end(c, c.state === STATE.ringing ? (busy ? "busy" : "declined") : c.state === STATE.calling ? "cancelled" : "hung up");
      },
      /** Every call this page knows, newest last. */
      list: () => [...calls.values()].map(view),
      /** Hears each change of a call: `{ id, with, role, video, state, reason, remote, startedAt, connectedAt, endedAt }`. */
      onCall(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    }),
  };
}
