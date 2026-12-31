/* 先生と児童をつなぐ部品（src/peer.js）。本物の通信はせず、仲だちのサーバーと回線をまねた、小さな代わりでためす。
 * 時計もまねる（つなぎ直しは、何秒も間をあけるため）。 */
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import './setup.mjs';
import { RoomHost, RoomGuest } from '../src/peer.js';

/** 代わりの PeerJS。net.up = false で、仲だちのサーバーが落ちたことになる */
const network = () => {
  const net = { up: true, ids: new Map(), all: new Set(), n: 0, cut() { net.up = false; for (const p of net.all) p.offline(); } };
  class Hub { constructor() { this.h = {}; } on(e, f) { (this.h[e] = this.h[e] || []).push(f); return this; } emit(e, ...a) { for (const f of this.h[e] || []) f(...a); } }
  class Conn extends Hub {
    constructor(peer, metadata) { super(); this.peer = peer; this.metadata = metadata; this.open = false; }
    send(d) { if (!this.open) throw new Error('閉じている'); const o = this.other, s = JSON.stringify(d); setTimeout(() => o.open && o.emit('data', JSON.parse(s)), 5); }
    close() { if (!this.open) return; this.open = false; const o = this.other; setTimeout(() => { if (o.open) { o.open = false; o.emit('close'); } }, 5); this.emit('close'); }
  }
  net.Peer = class extends Hub {
    constructor(id) { super(); this.id = id || 'guest-' + ++net.n; this.open = false; this.disconnected = false; this.destroyed = false; this.conns = []; net.all.add(this); this.enter(true); }
    enter(first) {
      setTimeout(() => {
        if (this.destroyed) return;
        const fail = (type) => { if (first) this.destroy(); this.emit('error', { type }); if (!first) { this.disconnected = true; this.emit('disconnected'); } };
        if (!net.up) return fail('network');
        if (net.ids.has(this.id) && net.ids.get(this.id) !== this) return fail('unavailable-id');
        net.ids.set(this.id, this); this.open = true; this.disconnected = false; this.emit('open', this.id);
      }, 10);
    }
    reconnect() { this.enter(false); }
    offline() { if (this.destroyed || this.disconnected) return; if (net.ids.get(this.id) === this) net.ids.delete(this.id); this.disconnected = true; this.open = false; this.emit('disconnected'); }
    connect(id, o) {
      if (this.disconnected || this.destroyed) return undefined;
      const a = new Conn(id, o.metadata), b = new Conn(this.id, o.metadata); a.other = b; b.other = a; this.conns.push(a);
      setTimeout(() => { const t = net.ids.get(id); if (!t || t.destroyed) { this.emit('error', { type: 'peer-unavailable' }); return; }       // もういない相手（サーバーに名前だけ残っている）は、返事をしない
        t.conns.push(b); t.emit('connection', b); a.open = b.open = true; b.emit('open'); a.emit('open'); }, 10);
      return a;
    }
    destroy() { if (this.destroyed) return; this.destroyed = true; this.open = false; net.all.delete(this); if (net.ids.get(this.id) === this && !net.stale) net.ids.delete(this.id); for (const c of this.conns) c.close(); }
  };
  return net;
};
const scene = (t, more = {}) => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_000_000 });
  t.after(() => mock.timers.reset());
  const net = network(), log = { room: [], guests: [], got: [], state: [], back: [] };
  const host = new RoomHost({ Peer: net.Peer, onRoom: (x) => log.room.push(x), onGuests: (x) => log.guests.push(x), onMessage: (m, g) => log.got.push([m.type, g.key]), hello: () => ({ type: 'room', v: 2 }), ...more });
  const guest = (id = 'c1') => new RoomGuest({ Peer: net.Peer, clientId: id, onState: (x) => log.state.push(x), onMessage: (m) => log.back.push(m.type), greet: () => [{ type: 'sync_request', clientId: id }] });
  return { net, host, guest, log, wait: (ms) => { for (let i = 0; i < ms; i += 50) mock.timers.tick(50); }, last: (l) => l[l.length - 1] };
};

test('あいことばで入ると、つながって、あいさつが届く', (t) => {
  const { host, guest, log, wait, last } = scene(t); host.open(); wait(100);
  assert.equal(last(log.room).state, 'open'); assert.match(last(log.room).code, /^[A-HJKMNP-Z2-9]{10}$/);
  const g = guest(); g.join(host.code.toLowerCase()); wait(200);
  assert.equal(g.state, 'on'); assert.deepEqual(log.got, [['sync_request', 'c1']]); assert.deepEqual(log.back, ['room']); assert.deepEqual(last(log.guests), [{ key: 'c1', v: 2 }]);
  assert.equal(host.send('c1', { type: 'return' }), true); wait(50); assert.equal(last(log.back), 'return');
});

test('あいことばをまちがえたら、わけを知らせて止まる（ずっとためし続けない）', (t) => {
  const { net, guest, log, wait, last } = scene(t); const g = guest(); g.join('ABCDEFGHJK'); wait(300);
  assert.equal(last(log.state).state, 'off'); assert.equal(last(log.state).why, 'nobody');
  const n = net.n; wait(60000); assert.equal(net.n, n);
});

test('先生がページを開き直しても、同じあいことばで、児童は自分でもどってくる', (t) => {
  const { net, host, guest, log, wait } = scene(t); host.open(); wait(100); const code = host.code, g = guest(); g.join(code); wait(200);
  net.stale = true; host.close(true); wait(100); assert.equal(g.state, 'again');                // サーバーには、前の自分がまだ残っている
  host.open(code); wait(3000); net.stale = false; net.ids.delete('genko-pro-' + code); wait(40000);
  assert.equal(host.code, code); assert.equal(host.state, 'open'); assert.equal(host.changed, false); assert.equal(g.state, 'on'); assert.equal(log.got.length, 2);
});

test('先生が部屋を閉じたら、児童はつなぎ直そうとしない', (t) => {
  const { net, host, guest, log, wait, last } = scene(t); host.open(); wait(100); const g = guest(); g.join(host.code); wait(200);
  host.close(); wait(1000); assert.deepEqual([last(log.state).state, last(log.state).why], ['off', 'closed']);
  const n = net.n; wait(60000); assert.equal(net.n, n); assert.equal(last(log.room).state, 'off');
});

test('仲だちのサーバーが落ちても、つながっている児童はそのまま。もどれば、新しい児童も入れる', (t) => {
  const { net, host, guest, wait } = scene(t); host.open(); wait(100); const code = host.code, a = guest('a'); a.join(code); wait(200);
  net.cut(); wait(5000); assert.equal(a.state, 'on'); assert.equal(host.has('a'), true); assert.equal(a.send({ type: 'submission', data: {} }), true);
  net.up = true; wait(45000); const b = guest('b'); b.join(code); wait(300); assert.equal(b.state, 'on'); assert.equal(host.code, code);
});

test('ふたを閉じた Chromebook：返事がなくなったら切れたとみなし、先生の一覧からも外れる', (t) => {
  const { host, guest, log, wait, last } = scene(t); host.open(); wait(100); const g = guest(); g.join(host.code); wait(200);
  g.conn.other.send = () => {}; g.conn.send = () => {};           // どちらの字も届かない
  wait(70000); assert.notEqual(g.state, 'off'); assert.ok(log.state.some((x) => x.state === 'again' && x.why === 'lost') || g.state === 'again');
  wait(40000); assert.equal(g.state, 'on'); assert.equal(last(log.guests).length, 1);
});

test('同じ児童が 2 つの線でつながっても、1 人として数える', (t) => {
  const { host, guest, log, wait, last } = scene(t); host.open(); wait(100); guest('same').join(host.code); wait(200); guest('same').join(host.code); wait(200);
  assert.deepEqual(last(log.guests), [{ key: 'same', v: 2 }]);
});

test('前の版の児童（名札が無い）は、あいさつの中の名前で覚える', (t) => {
  const { net, host, log, wait, last } = scene(t); host.open(); wait(100);
  const p = new net.Peer(); wait(50); const c = p.connect('genko-pro-' + host.code, {}); wait(50); c.send({ type: 'sync_request', clientId: 'old-1', draftsInfo: {} }); wait(50);
  assert.deepEqual(last(log.guests), [{ key: 'old-1', v: 1 }]); assert.equal(host.send('old-1', { type: 'return' }), true);
});

test('提出には、前の版の先生が返すときに使う番号（peerId）をつける', (t) => {
  let seen; const { host, guest, wait } = scene(t, { onMessage: (m) => { if (m.type === 'submission') seen = m.data; } }); host.open(); wait(100); const g = guest(); g.join(host.code); wait(200);
  g.send({ type: 'submission', data: { id: 'w' } }); wait(50); assert.deepEqual(seen, { id: 'w', peerId: g.peer.id });
});

test('こわれたものが届いても、落ちない', (t) => {
  const { host, guest, log, wait } = scene(t); host.open(); wait(100); const g = guest(); g.join(host.code); wait(200); const n = log.got.length;
  for (const x of [null, 3, 'x', '{', [], { type: 5 }, {}]) { g.conn.send(x); host.guests.get('c1').conn.send(x); } wait(100);
  assert.equal(log.got.length, n); assert.equal(g.state, 'on');
});
