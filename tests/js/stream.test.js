import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stream } from '../../frontend/src/api.js';

// Exercise the shared reader independently of model speed or TCP packet sizes.
// Both generation and model installation depend on recognizing a real finish.
test('stream decodes split UTF-8 and a final event without a newline', async t => {
  const bytes = new TextEncoder().encode('{"type":"token","content":"🌱"}\n{"type":"done"}');
  const body = new ReadableStream({ start(c) { for (const b of bytes) c.enqueue(new Uint8Array([b])); c.close(); } });
  t.mock.method(globalThis, 'fetch', async () => new Response(body));
  const events = []; await stream('test', v => events.push(v));
  assert.deepEqual(events, [{ type: 'token', content: '🌱' }, { type: 'done' }]);
});

test('EOF without done is an interrupted operation, including an empty body', async t => {
  for (const body of ['', '{"type":"progress","status":"pulling"}\n']) {
    const stub = t.mock.method(globalThis, 'fetch', async () => new Response(body));
    await assert.rejects(stream('test', () => {}), /Connection lost before completion/);
    stub.mock.restore();
  }
});

test('done releases the response even if the server has not closed it', async t => {
  let cancelled = false;
  const body = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('{"type":"done"}\n')); }, cancel() { cancelled = true; } });
  t.mock.method(globalThis, 'fetch', async () => new Response(body));
  await stream('test', () => {}); assert.equal(cancelled, true);
});

test('a failed connection reports a useful recovery action', async t => {
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('Failed to fetch'); });
  await assert.rejects(stream('test', () => {}), /regenerate the response or resume the download/);
});

test('an expired streaming session announces sign-out', async t => {
  const old = globalThis.window; globalThis.window = new EventTarget();
  t.after(() => { if (old) globalThis.window = old; else delete globalThis.window; });
  let called = false; window.addEventListener('gaia:unauthorized', () => { called = true; });
  t.mock.method(globalThis, 'fetch', async () => new Response('{}', { status: 401 }));
  await assert.rejects(stream('test', () => {}), /could not be opened/);
  assert.equal(called, true);
});

test('malformed events fail and cancel the body instead of succeeding', async t => {
  let cancelled = false;
  const body = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('invalid JSON\n')); }, cancel() { cancelled = true; } });
  t.mock.method(globalThis, 'fetch', async () => new Response(body));
  await assert.rejects(stream('test', () => {})); assert.equal(cancelled, true);
});
