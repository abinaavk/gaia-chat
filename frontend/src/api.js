export async function api(path, opts = {}) {
  let r;
  try {
    r = await fetch('/api' + path, { ...opts, headers: { 'Content-Type': 'application/json', 'X-Request': 'Gaia', ...opts.headers }, credentials: 'same-origin' });
  } catch {
    throw new Error('Gaia is offline. Reconnect to your server to continue.');
  }
  const v = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401 && path !== '/login') window.dispatchEvent(new Event('gaia:unauthorized'));
    throw new Error(v.error || 'Something went wrong. Please try again.');
  }
  return v;
}
export const post = (p, b = {}) => api(p, { method: 'POST', body: JSON.stringify(b) });
export const patch = (p, b) => api(p, { method: 'PATCH', body: JSON.stringify(b) });
export async function stream(id, fn) {
  let r;
  try { r = await fetch('/api/jobs/' + id + '/events', { credentials: 'same-origin' }); }
  catch { throw new Error('Connection lost. Reconnect, then regenerate the response or resume the download.'); }
  if (r.status === 401) window.dispatchEvent(new Event('gaia:unauthorized'));
  if (!r.ok || !r.body) throw new Error('The stream could not be opened. Please try again.');
  const reader = r.body.getReader(), dec = new TextDecoder();
  let buf = '', ended = false;
  const emit = line => {
    if (!line.trim()) return;
    const v = JSON.parse(line); fn(v);
    if (v.type === 'done') ended = true;
  };
  try {
    while (!ended) {
      const { done, value } = await reader.read();
      buf += dec.decode(value || new Uint8Array(), { stream: !done });
      const lines = buf.split('\n'); buf = lines.pop();
      for (const line of lines) emit(line);
      if (done) { if (buf.trim()) emit(buf); break; }
    }
    // A closed connection is not proof of completion. Otherwise a truncated
    // model download looks successful and a broken response silently stops.
    if (!ended) throw new Error('Connection lost before completion. Reconnect, then regenerate the response or resume the download.');
  } catch (e) {
    throw new Error(e instanceof TypeError ? 'Connection lost. Reconnect, then regenerate the response or resume the download.' : e.message);
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}
// Decoding and rasterizing here keeps full-size originals off the wire.
export async function shrink(file) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('Choose a PNG, JPEG, or WebP image.');
  if (file.size > 25 * 1024 * 1024) throw new Error('Choose an image smaller than 25 MB.');
  const url = URL.createObjectURL(file);
  try {
    const im = new Image(); im.src = url; await im.decode();
    const scale = Math.min(1, 1568 / Math.max(im.width, im.height));
    const c = document.createElement('canvas'); c.width = Math.round(im.width * scale); c.height = Math.round(im.height * scale);
    const ctx = c.getContext('2d'); ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(im, 0, 0, c.width, c.height);
    const data = c.toDataURL('image/jpeg', .88).split(',')[1];
    return { id: crypto.randomUUID(), name: file.name || 'Pasted image', data };
  } finally { URL.revokeObjectURL(url); }
}
