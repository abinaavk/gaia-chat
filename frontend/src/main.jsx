import React, { useEffect, useRef, useState, useCallback, lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { AnimatePresence, motion, MotionConfig } from 'framer-motion';
import { ArrowDown, ArrowUp, ArrowRight, Plus, Search, PanelLeftClose, PanelLeftOpen, X, ChevronDown, ChevronRight, Check, Copy, Pencil, Trash2, RotateCcw, Square, Paperclip, SlidersHorizontal, Cpu, HardDrive, Download, Pause, Play, Sun, Moon, Monitor, LogOut, ShieldCheck, Sparkles, Code2, PenLine, Lightbulb, MessageCircle, Leaf, LockKeyhole, Loader2, AlertCircle, Upload, MoreHorizontal, ExternalLink, Menu, CornerDownLeft, ImagePlus, CheckCircle2, ArrowLeft, Command, Scan, Type } from 'lucide-react';
import { api, post, patch, stream, shrink } from './api';
import './style.css';

const RichText = lazy(() => import('./Markdown'));
function Markdown({ text }) { return <Suspense fallback={<p style={{ whiteSpace: 'pre-wrap' }}>{text}</p>}><RichText text={text}/></Suspense>; }

const cn = (...xs) => xs.filter(Boolean).join(' ');
const fmt = n => n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + 'k' : String(n || 0);
const gb = n => (n / 1e9).toFixed(1) + ' GB';
const nameOf = n => n ? n.split(':')[0].replaceAll('-', ' ') : 'Choose a model';
const defaults = { system: '', temp: .7, num_ctx: 8192 };
const prompts = [
  { icon: PenLine, label: 'Find the right words', text: 'Help me write something', prompt: 'Help me turn an idea into a clear, thoughtful piece of writing. Start by asking what I have in mind.' },
  { icon: Lightbulb, label: 'Follow a little curiosity', text: 'Explain something new', prompt: 'Teach me something fascinating about the natural world. Make it easy to understand.' },
  { icon: Code2, label: 'Make something work', text: 'Think through some code', prompt: 'I want help with a coding project. Ask me about what I am building and where I am stuck.' },
  { icon: Sparkles, label: 'See where an idea goes', text: 'Explore a possibility', prompt: 'Be my brainstorming partner. Help me explore an idea from a few unexpected angles.' },
];

// The Draft-style brand tile: a quiet ink square with Gaia Chat's initial.
function Mark({ small = false }) {
  return <span aria-hidden="true" className={cn('mark', small && 'small')}>G</span>;
}
const when = ts => { const d = new Date(ts * 1000), t = new Date(); return d.toDateString() === t.toDateString() ? d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); };
const edited = ts => { const d = new Date(ts * 1000), t = new Date(); return d.toDateString() === t.toDateString() ? 'Edited today at ' + when(ts) : 'Edited ' + d.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: d.getFullYear() === t.getFullYear() ? undefined : 'numeric' }); };
function IconBtn({ label, children, className, ...p }) { return <button type="button" className={cn('icon-btn', className)} title={label} aria-label={label} {...p}>{children}</button>; }
function Dialog({ title, children, onClose, wide = false, popover = false }) {
  const ref = useRef();
  useEffect(() => {
    const old = document.activeElement;
    ref.current?.querySelector('input,textarea,button,select')?.focus();
    const key = e => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'Tab') {
        const els = [...ref.current.querySelectorAll('button,input,textarea,select,a[href]')].filter(a => !a.disabled && a.offsetParent !== null);
        if (e.shiftKey && document.activeElement === els[0]) { e.preventDefault(); els.at(-1)?.focus(); }
        else if (!e.shiftKey && document.activeElement === els.at(-1)) { e.preventDefault(); els[0]?.focus(); }
      }
    };
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('keydown', key); old?.focus(); };
  }, [onClose]);
  return <div className={cn("modal-backdrop", popover && "popover-backdrop")} onMouseDown={e => e.target === e.currentTarget && onClose()}><motion.section initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className={cn('dialog', wide && 'wide', popover && 'popover')} ref={ref} role="dialog" aria-modal="true" aria-label={title}><div className="dialog-head"><h2>{title}</h2><IconBtn label="Close dialog" onClick={onClose}><X size={18}/></IconBtn></div>{children}</motion.section></div>;
}
function Login({ configured, onLogin, offline }) {
  const [pw, setPw] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const submit = async e => { e.preventDefault(); setBusy(true); setErr(''); try { await post('/login', { password: pw }); onLogin(); } catch (e) { setErr(e.message); } finally { setBusy(false); } };
  return <main className="login"><div className="login-brand"><Mark/><span>Gaia Chat</span></div><div className="login-card"><div className="eyebrow"><LockKeyhole size={13}/> A SPACE THAT’S ONLY YOURS</div><h1>Welcome to<br/>your own corner.</h1><p>Good conversations start with a little privacy.<br/>Your models. Your device. Your ideas.</p>{offline ? <div className="setup-note"><h3>Your workspace is offline</h3><p>Reconnect to your Gaia Chat server to sign in and continue your conversations.</p><button className="btn" onClick={() => location.reload()}>Try again <RotateCcw size={15}/></button></div> : configured ? <form onSubmit={submit}><label htmlFor="password">Workspace password</label><input id="password" type="password" autoComplete="current-password" placeholder="Enter your password" value={pw} onChange={e => setPw(e.target.value)} required autoFocus maxLength={1024}/>{err && <p role="alert" className="form-error">{err}</p>}<button className="btn primary" disabled={busy}>{busy ? <Loader2 className="spin" size={17}/> : <>Enter your workspace <ArrowRight size={17}/></>}</button></form> : <div className="setup-note"><h3>Make yourself at home</h3><p>Set your password in the server’s terminal, then refresh this page.</p><code>python auth.py set-password</code><button className="btn" onClick={() => location.reload()}>I’ve set my password <ArrowRight size={16}/></button></div>}<div className="login-footer"><ShieldCheck size={15}/> Private by design. Always local.</div></div><div className="login-bottom">A little space for big ideas.</div></main>;
}

function App() {
  // Keep session state separate from chat state: signing out must immediately
  // remove private content even when a request is still returning.
  const [auth, setAuth] = useState(null), [configured, setConfigured] = useState(false), [sessionErr, setSessionErr] = useState(false);
  const [cs, setCs] = useState([]), [chat, setChat] = useState(null), [page, setPage] = useState('chat');
  const [models, setModels] = useState([]), [model, setModel] = useState(''), [vision, setVision] = useState(false), [modelErr, setModelErr] = useState(''), [modelLoad, setModelLoad] = useState(true);
  const [side, setSide] = useState(innerWidth >= 900), [search, setSearch] = useState(false), [query, setQuery] = useState(''), [results, setResults] = useState([]);
  const [prefs, setPrefs] = useState(false), [opts, setOpts] = useState(defaults), [text, setText] = useState(''), [images, setImages] = useState([]), [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState(false), [job, setJob] = useState(null), [loading, setLoading] = useState(false), [thinking, setThinking] = useState(false), [away, setAway] = useState(false);
  const [toast, setToast] = useState(null), [confirm, setConfirm] = useState(null), [rename, setRename] = useState(null), [edit, setEdit] = useState(null);
  const [pick, setPick] = useState(false), [theme, setTheme] = useState(localStorage.getItem('gaia-theme') || 'system'), [menu, setMenu] = useState(false), [install, setInstall] = useState(null);
  const [focus, setFocus] = useState(false), [mono, setMono] = useState(localStorage.getItem('gaia-font') === 'mono');
  const drafts = useRef(new Map()), epoch = useRef(0), focusSide = useRef(false);
  const [reconnect, setReconnect] = useState('');
  const input = useRef(), file = useRef(), bottom = useRef(), pane = useRef(), near = useRef(true), active = useRef(null), liveJob = useRef(null), importFile = useRef();
  const notify = useCallback((msg, kind = 'error') => setToast({ msg, kind, id: Date.now() }), []);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 6500); return () => clearTimeout(t); }, [toast]);
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)');
    const apply = () => { const dark = theme === 'dark' || theme === 'system' && media.matches; document.documentElement.dataset.theme = dark ? 'dark' : 'light'; document.querySelector('meta[name="theme-color"]').content = dark ? '#202623' : '#faf8f4'; };
    apply(); media.addEventListener('change', apply); localStorage.setItem('gaia-theme', theme);
    return () => media.removeEventListener('change', apply);
  }, [theme]);
  // Keep unsent text and images only in memory. Navigation is safe, while
  // reloading or signing out leaves no private drafts in browser storage.
  const keepDraft = () => {
    const key = chat?.id || 'new';
    if (text || images.length || edit || JSON.stringify(opts) !== JSON.stringify(defaults)) drafts.current.set(key, { text, images, edit, opts, model });
    else drafts.current.delete(key);
  };
  const restoreDraft = key => {
    const d = drafts.current.get(key);
    setText(d?.text || ''); setImages(d?.images || []); setEdit(d?.edit || null);
    return d;
  };
  const clearPrivate = useCallback(() => {
    // Invalidate in-flight reads as well as removing the visible workspace.
    // A late response must not bring a conversation back after sign-out.
    epoch.current++; history.replaceState(null, '', location.pathname + location.search); setReconnect(''); active.current = null; liveJob.current = null; drafts.current.clear();
    setAuth(false); setCs([]); setChat(null); setText(''); setImages([]); setEdit(null);
    setModels([]); setModel(''); setVision(false); setOpts(defaults); setPage('chat');
    setSearch(false); setQuery(''); setResults([]); setPrefs(false); setPick(false);
    setMenu(false); setConfirm(null); setRename(null); setToast(null); setFocus(false);
    setBusy(false); setJob(null); setThinking(false); setLoading(false); setAway(false);
  }, []);
  useEffect(() => {
    api('/session').then(v => { setAuth(v.authenticated); setConfigured(v.configured); }).catch(e => { setAuth(false); setSessionErr(true); notify(e.message); });
    const out = clearPrivate;
    const ins = e => { e.preventDefault(); setInstall(e); };
    window.addEventListener('gaia:unauthorized', out); window.addEventListener('beforeinstallprompt', ins);
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
    return () => { window.removeEventListener('gaia:unauthorized', out); window.removeEventListener('beforeinstallprompt', ins); };
  }, [notify, clearPrivate]);
  const list = useCallback(async () => { const seq = epoch.current; try { const rows = await api('/chats'); if (seq === epoch.current) { setCs(rows); return rows; } } catch (e) { if (seq === epoch.current) notify(e.message); } }, [notify]);
  const loadModels = useCallback(async () => {
    const seq = epoch.current; setModelLoad(true);
    try { const ms = await api('/models'); if (seq !== epoch.current) return; setModels(ms); setModelErr(''); setModel(old => ms.some(m => m.name === old) ? old : ms[0]?.name || ''); }
    catch (e) { if (seq === epoch.current) { setModelErr(e.message); setModels([]); } }
    finally { if (seq === epoch.current) setModelLoad(false); }
  }, []);
  useEffect(() => {
    if (!auth) return;
    const seq = epoch.current;
    list().then(rows => {
      if (seq !== epoch.current || active.current) return;
      const saved = location.hash.match(/^#chat=([a-f0-9]{32})$/)?.[1];
      const c = rows?.find(c => c.id === saved) || rows?.find(c => c.active_job);
      if (c) open(c.id);
    });
    loadModels();
  }, [auth, list, loadModels]);
  useEffect(() => {
    setVision(false); let cancelled = false;
    if (model) api('/models/show?name=' + encodeURIComponent(model)).then(v => { if (!cancelled) setVision(v.capabilities?.includes('vision')); }).catch(() => {});
    return () => { cancelled = true; };
  }, [model]);
  useEffect(() => { if (near.current) bottom.current?.scrollIntoView({ behavior: 'smooth' }); }, [chat?.messages?.at(-1)?.content, thinking]);
  useEffect(() => { if (input.current) { input.current.style.height = 'auto'; input.current.style.height = Math.min(input.current.scrollHeight, 190) + 'px'; } }, [text, edit]);
  const fresh = () => {
    if (busy) return;
    history.replaceState(null, '', location.pathname + location.search);
    keepDraft(); const d = restoreDraft('new'); if (d?.model) setModel(d.model);
    active.current = null; setChat(null); setLoading(false); setAway(false); setOpts(d?.opts || defaults); setPage('chat'); setPick(false); setPrefs(false); if (innerWidth < 900) setSide(false); setTimeout(() => input.current?.focus(), 30);
  };
  useEffect(() => {
    const key = e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearch(true); } if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'o') { e.preventDefault(); if (!liveJob.current) fresh(); } if (e.key === 'Escape') { setPick(false); setMenu(false); if (focus) exitFocus(); } };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  }, [fresh]);
  useEffect(() => { if (!search) return; let ok = true; const t = setTimeout(() => api('/chats?q=' + encodeURIComponent(query)).then(v => ok && setResults(v)).catch(e => notify(e.message)), 180); return () => { ok = false; clearTimeout(t); }; }, [query, search, cs, notify]);
  const open = async id => {
    if (busy) return;
    const seq = epoch.current; keepDraft();
    active.current = id; setPage('chat'); setLoading(true); if (innerWidth < 900) setSide(false);
    try { const c = await api('/chats/' + id); if (active.current !== id || seq !== epoch.current) return; setChat(c); history.replaceState(null, '', '#chat=' + id); if (c.active_job) followChat(id, c.active_job, seq); restoreDraft(id); setAway(false); setOpts({ system: c.system, temp: c.temp, num_ctx: c.num_ctx }); setModel(c.model || models[0]?.name || ''); near.current = true; setTimeout(() => bottom.current?.scrollIntoView(), 50); }
    catch (e) { if (seq === epoch.current && active.current === id) notify(e.message); } finally { if (seq === epoch.current && active.current === id) setLoading(false); }
  };
  // Capability checks happen in both layers. The UI helps the user choose;
  // Flask still rejects unsupported images if a request bypasses this control.
  const addFiles = async fs => {
    if (!vision) { notify('Choose a vision model to attach images.'); return; }
    if (images.length + fs.length > 4) { notify('You can attach up to four images per message.'); return; }
    const seq = epoch.current, cid = active.current;
    try { const ims = await Promise.all([...fs].map(shrink)); if (seq !== epoch.current || cid !== active.current) return; setImages(old => [...old, ...ims].slice(0, 4)); } catch (e) { notify(e.message); }
  };
  const saveOpts = async val => { const seq = epoch.current; try { if (chat) { const c = await patch('/chats/' + chat.id, val); if (seq !== epoch.current) return; setChat(c); } setOpts(val); setPrefs(false); } catch (e) { notify(e.message); } };
  const choose = async n => {
    const seq = epoch.current;
    try { if (chat) { const c = await patch('/chats/' + chat.id, { model: n }); if (seq !== epoch.current) return; setChat(c); } setModel(n); setPick(false); if (n !== model) setImages([]); }
    catch (e) { notify(e.message); }
  };
  // Replay starts at the first event, so reset only the streaming message.
  // A failed reader retries observation; it never sends a cancellation write.
  const followChat = async (cid, id, seq) => {
    if (liveJob.current === id) return;
    liveJob.current = id; setJob(id); setBusy(true); setThinking(true);
    const current = () => seq === epoch.current && active.current === cid && liveJob.current === id;
    while (current()) {
      try {
        const c = await api('/chats/' + cid);
        if (!current()) return;
        setReconnect('');
        if (!c.active_job) { setChat(c); break; }
        setChat({ ...c, messages: c.messages.map(m => m.status === 'streaming' ? { ...m, content: '' } : m) });
        await stream(id, v => {
          if (!current()) return;
          if (v.type === 'token') {
            setThinking(false);
            setChat(c => c && ({ ...c, messages: c.messages.map(m => m.id === c.leaf ? { ...m, content: m.content + v.content } : m) }));
          }
          if (v.type === 'error') notify(v.error);
          if (v.type === 'done') setThinking(false);
        });
        if (!current()) return;
        const done = await api('/chats/' + cid);
        if (!current()) return;
        setChat(done);
        if (!done.active_job) break;
      } catch (e) {
        if (!current()) return;
        setReconnect(e.message);
      }
      await new Promise(resolve => setTimeout(resolve, 2000));
    }
    if (current()) {
      liveJob.current = null; setJob(null); setBusy(false); setThinking(false); setReconnect('');
      list(); requestAnimationFrame(() => input.current?.focus());
    }
  };
  const send = async (e, regen = null) => {
    e?.preventDefault(); if (busy || loading || (!text.trim() && !images.length && !regen)) return;
    if (!model || !models.some(m => m.name === model)) { notify('Install and select a model to start chatting.'); return; }
    const seq = epoch.current, key = chat?.id || 'new';
    setBusy(true); setAway(false); near.current = true; let cid = chat?.id;
    try {
      if (!cid) { const c = await post('/chats', { model }); cid = c.id; await patch('/chats/' + cid, opts); if (seq !== epoch.current) return; active.current = cid; }
      const payload = regen ? { regenerate: regen } : { content: text, images: images.map(({ name, data }) => ({ name, data })), ...(edit ? { parent_id: edit.parent_id } : {}) };
      const res = await post('/chats/' + cid + '/generate', payload);
      if (seq !== epoch.current) return;
      history.replaceState(null, '', '#chat=' + cid);
      if (!regen) { drafts.current.delete(key); setText(''); setImages([]); setEdit(null); }
      list(); followChat(cid, res.job, seq);
    } catch (e) {
      if (seq !== epoch.current) return;
      notify(e.message); setBusy(false);
      // If the POST response was lost, rediscover its accepted job before
      // allowing another send. The original draft remains available.
      if (cid) {
        try { const c = await api('/chats/' + cid); if (seq === epoch.current) { setChat(c); if (c.active_job) { if (!regen) { setText(''); setImages([]); setEdit(null); drafts.current.delete(key); } followChat(cid, c.active_job, seq); } } } catch {}
      }
    }
  };
  const stop = async () => { if (job) { try { await post('/jobs/' + job + '/cancel'); } catch (e) { notify(e.message); } } };
  const copy = async s => { try { await navigator.clipboard.writeText(s); notify('Copied to clipboard', 'success'); } catch { notify('Clipboard access is unavailable in this browser.'); } };
  const branch = async id => { const seq = epoch.current; try { const c = await patch('/chats/' + chat.id, { leaf: id }); if (seq === epoch.current) setChat(c); } catch (e) { notify(e.message); } };
  const editMsg = async m => {
    const seq = epoch.current;
    const ims = await Promise.all(m.attachments.map(async a => { const r = await fetch('/api/attachments/' + a.id); return shrink(new File([await r.blob()], a.name, { type: a.mime })); })).catch(e => { notify(e.message); return []; });
    if (seq !== epoch.current) return;
    setEdit(m); setText(m.content); setImages(ims); input.current?.focus();
  };
  // Exports are fetched with the authenticated API rather than navigating
  // away, so errors remain visible and no private blob URL is kept afterward.
  const exportAll = async () => { try { const v = await api('/export'); const url = URL.createObjectURL(new Blob([JSON.stringify(v, null, 2)], { type: 'application/json' })); const a = document.createElement('a'); a.href = url; a.download = 'gaia-chats.json'; a.click(); URL.revokeObjectURL(url); setMenu(false); } catch (e) { notify(e.message); } };
  const importAll = async f => { if (!f) return; try { if (f.size > 32 * 1024 * 1024) throw new Error('Import files must be under 32 MB.'); const v = await post('/import', JSON.parse(await f.text())); notify(v.imported + ' conversations imported', 'success'); list(); } catch (e) { notify(e.message); } };
  const logout = async () => { try { await post('/logout'); clearPrivate(); } catch (e) { notify(e.message); } };
  useEffect(() => { localStorage.setItem('gaia-font', mono ? 'mono' : 'serif'); }, [mono]);
  // Focus mode hides navigation for reading; leaving it restores the sidebar as it was.
  const enterFocus = () => { focusSide.current = side; setSide(false); setMenu(false); setFocus(true); };
  const exitFocus = () => { setFocus(false); setSide(focusSide.current); };
  useEffect(() => { if (page !== 'chat' && focus) exitFocus(); }, [page]);
  const closeSearch = useCallback(() => setSearch(false), []), closePrefs = useCallback(() => setPrefs(false), []);
  let prevGroup = '';
  const group = ts => { const d = new Date(ts * 1000), today = new Date(); const start = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime(); return d >= start ? 'Today' : d >= start - 86400000 ? 'Yesterday' : d >= start - 7 * 86400000 ? 'Previous 7 days' : 'Earlier'; };
  const used = chat?.used_tokens || 0, win = opts.num_ctx, estimate = used + Math.ceil(new TextEncoder().encode(text).length / 4) + images.length * 1024;
  if (auth === null) return <div className="boot"><Mark/><span>Making a little space…</span></div>;
  if (!auth) return <><Login configured={configured} onLogin={() => setAuth(true)} offline={sessionErr}/>{toast && <Toast toast={toast} onClose={() => setToast(null)}/>}</>;
  return <MotionConfig reducedMotion="user"><div className={cn('app', focus && page === 'chat' && 'focus', mono && 'mono')}>
    {side && <div className="mobile-scrim" onClick={() => setSide(false)}/>}
    <aside className={cn('sidebar', side && 'open')} aria-label="Sidebar" inert={!side ? true : undefined}>
      <div className="sidebar-brand"><button className="brand" onClick={() => !busy && fresh()}><Mark small/><span>Gaia Chat</span></button><IconBtn label="Close sidebar" onClick={() => setSide(false)}><PanelLeftClose size={18}/></IconBtn></div>
      <button aria-keyshortcuts="Control+Shift+O Meta+Shift+O" className="new-chat" onClick={fresh} disabled={busy}><Plus size={18}/><span>New conversation</span><kbd>Ctrl ⇧ O</kbd></button>
      <button aria-keyshortcuts="Control+K Meta+K" className="search-btn" onClick={() => setSearch(true)}><Search size={17}/><span>Search conversations</span><kbd>Ctrl K</kbd></button>
      <div className="chat-nav"><div className="nav-label">YOUR CONVERSATIONS</div>{cs.length === 0 ? <div className="sidebar-empty"><MessageCircle size={21}/><p>Your next idea starts here.</p><span>Conversations will appear<br/>as you make them.</span></div> : <nav>{cs.map(c => { const g = group(c.updated), head = g !== prevGroup; prevGroup = g; return <React.Fragment key={c.id}>{head && <div className="date-label">{g}</div>}<div className={cn('chat-link', chat?.id === c.id && page === 'chat' && 'selected')}><button disabled={busy} onClick={() => open(c.id)} title={c.title}><span className="chat-text"><span>{c.title}</span><small>{when(c.updated)}{c.model ? ' · ' + nameOf(c.model) : ''}</small></span>{c.active_job ? <Loader2 size={12} className="spin" aria-label="Generating"/> : c.response_status === 'error' ? <AlertCircle size={12} className="failed-dot" aria-label="Response failed"/> : null}</button><div className="chat-tools"><IconBtn label={'Rename ' + c.title} disabled={busy} onClick={() => setRename(c)}><Pencil size={13}/></IconBtn><IconBtn label={'Delete ' + c.title} disabled={busy} onClick={() => setConfirm({ title: 'Delete this conversation?', text: 'This will remove “' + c.title + '” and all its branches and attachments.', action: async () => { await api('/chats/' + c.id, { method: 'DELETE' }); if (chat?.id === c.id) { const d = restoreDraft('new'); setChat(null); active.current = null; setOpts(d?.opts || defaults); if (d?.model) setModel(d.model); } drafts.current.delete(c.id); list(); } })}><Trash2 size={13}/></IconBtn></div></div></React.Fragment>; })}</nav>}</div>
      <div className="sidebar-bottom"><button className={cn('models-nav', page === 'models' && 'selected')} onClick={() => { setPage('models'); if (innerWidth < 900) setSide(false); }}><Cpu size={18}/><span>Model library</span><span className="count">{models.length}</span></button><div className="local-card"><span className={cn('status-dot', modelErr && 'offline')}/><div><strong>{modelErr ? 'Ollama disconnected' : 'Everything stays local'}</strong><span>{modelErr ? 'Open library to reconnect' : 'A private space, powered by you'}</span></div><ShieldCheck size={16}/></div>
      <div className="account"><div className="avatar"><Leaf size={16}/></div><div><strong>Personal workspace</strong><span>Just you & your ideas</span></div><div className="account-menu-wrap"><IconBtn label="Workspace menu" onClick={() => setMenu(!menu)} aria-expanded={menu}><MoreHorizontal size={18}/></IconBtn>{menu && <><div className="dismiss" onClick={() => setMenu(false)}/><div className="workspace-menu"><div className="menu-title">Appearance</div><div className="themes">{[['light', Sun], ['dark', Moon], ['system', Monitor]].map(([n, I]) => <button className={theme === n ? 'on' : ''} key={n} onClick={() => setTheme(n)} aria-label={n + ' theme'} title={n + ' theme'}><I size={16}/></button>)}</div><button onClick={exportAll}><Download size={15}/> Export conversations</button><button onClick={() => { importFile.current.click(); setMenu(false); }}><Upload size={15}/> Import conversations</button>{install && <button onClick={async () => { await install.prompt(); setInstall(null); }}><Download size={15}/> Install Gaia Chat app</button>}<div className="menu-rule"/><button onClick={logout}><LogOut size={15}/> Sign out</button></div></>}</div></div></div>
    </aside>
    <input hidden ref={importFile} type="file" accept="application/json,.json" onChange={e => { importAll(e.target.files[0]); e.target.value = ''; }}/>
    <div className="main-shell"><header className="topbar" inert={focus && page === 'chat' ? true : undefined}><div className="topbar-left">{!side && <IconBtn label="Open sidebar" onClick={() => setSide(true)}><Menu size={19}/></IconBtn>}<span className={cn('top-title', busy && 'busy')}>{page === 'models' ? 'Model library' : chat?.title || 'New conversation'}</span>{chat && page === 'chat' && <IconBtn label="Rename conversation" disabled={busy} onClick={() => setRename(chat)}><Pencil size={13}/></IconBtn>}</div><div className="top-acts">{page === 'chat' && <><button type="button" className="pill" aria-pressed={mono} aria-label="Typewriter font" title="Typewriter font" onClick={() => setMono(!mono)}><Type size={16}/><span>Typewriter</span></button><button type="button" className="pill" aria-pressed={focus} aria-label="Focus mode" title="Focus mode" onClick={enterFocus}><Scan size={16}/><span>Focus</span></button></>}<span className="private-pill"><span className="status-dot"/> <span>Private workspace</span></span></div></header>
    {focus && page === 'chat' && <button type="button" className="esc" onClick={exitFocus}>Exit focus · Esc</button>}
    {page === 'models' ? <Models models={models} refresh={loadModels} err={modelErr} notify={notify} onBack={() => setPage('chat')} busy={busy} onUse={n => { if (busy) return; fresh(); if (n !== (drafts.current.get('new')?.model || model)) setImages([]); setModel(n); }} onConfirm={setConfirm}/> : <>
    <main className={cn('conversation', !chat?.messages?.length && 'empty-conversation')} ref={pane} onScroll={e => { const p = e.currentTarget; near.current = p.scrollHeight - p.scrollTop - p.clientHeight < 140; setAway(!near.current); }}>
      {loading ? <div className="message-column skeletons"><div className="skeleton short"/><div className="skeleton"/><div className="skeleton"/><div className="skeleton medium"/></div> : !chat?.messages?.length ? <motion.div className="welcome" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .35 }}><div className="welcome-symbol"><Mark/></div><div className="eyebrow">A LITTLE SPACE FOR BIG IDEAS</div><h1>What’s on your mind?</h1><p>A fresh perspective. A first draft. A spark of something.<br/>Make yourself at home.</p><div className="suggestions">{prompts.map(p => <button key={p.text} onClick={() => { setText(p.prompt); input.current?.focus(); }}><p.icon size={19}/><span><strong>{p.text}</strong><small>{p.label}</small></span><ArrowUp className="suggestion-arrow" size={14}/></button>)}</div></motion.div> : <div className="message-column"><header className="paper-head"><h1>{chat.title}</h1><p>{edited(chat.updated)} · {nameOf(chat.model)} · {chat.messages.length} {chat.messages.length === 1 ? 'message' : 'messages'}</p></header>
      {chat.messages.map((m, i) => <motion.article key={m.id} initial={{ opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .18 }} className={cn('message', m.role, m.trimmed && 'trimmed')}>
        <div className="message-label">{m.role === 'assistant' ? <><Mark small/><span>Gaia Chat</span><small>{nameOf(chat.model)}</small></> : <><div className="user-dot">Y</div><span>You</span></>}{m.trimmed === 1 && <span className="trim-tag">Outside current context</span>}</div>
        {m.attachments?.length > 0 && <div className="message-images">{m.attachments.map(a => <a key={a.id} href={'/api/attachments/' + a.id} target="_blank" rel="noreferrer"><img alt={a.name} src={'/api/attachments/' + a.id}/></a>)}</div>}
        <div className="message-body">{m.content ? <Markdown text={m.content}/> : busy && i === chat.messages.length - 1 ? <div className="thinking"><span/><span/><span/><small>{thinking ? 'Thinking it through' : 'Getting started'}</small></div> : <span className="muted">{m.status === 'error' ? 'No complete response.' : m.status === 'stopped' ? 'You stopped this response.' : 'No response generated.'}</span>}</div>
        {m.role === 'assistant' && m.status === 'error' && <div className="response-error" role="alert"><AlertCircle size={18}/><div><strong>Response failed</strong><p>{m.error || 'This response was interrupted before failure details were available. Regenerate to try again.'}</p><small>{{ ollama_error: 'Ollama reported a problem', ollama_offline: 'Ollama unavailable', timeout: 'Response timed out', invalid_stream: 'Invalid model response', connection_lost: 'Ollama connection lost', server_restart: 'Server restarted' }[m.error_code] || 'Response interrupted'}</small>{!busy && <button className="btn" onClick={() => send(null, m.parent_id)}><RotateCcw size={14}/> Try this response again</button>}</div></div>}
        {m.role === 'assistant' && m.status === 'complete' && <div className="response-state"><Check size={12}/> Complete</div>}
        {!busy && <div className="message-actions"><IconBtn label="Copy message" onClick={() => copy(m.content)}><Copy size={14}/></IconBtn>{m.role === 'user' ? <IconBtn label="Edit and branch" onClick={() => editMsg(m)}><Pencil size={14}/></IconBtn> : <IconBtn label="Regenerate response" onClick={() => send(null, m.parent_id)}><RotateCcw size={14}/></IconBtn>}{m.status === 'stopped' && <span>Stopped</span>}{m.role === 'assistant' && m.tokens > 0 && <span>{fmt(m.tokens)} tokens</span>}</div>}
      </motion.article>)}
      {!busy && chat.branches?.length > 1 && <div className="branches"><span>Conversation branch</span><select aria-label="Conversation branch" value={chat.leaf || ''} onChange={e => branch(e.target.value)}>{chat.branches.map((b, i) => <option value={b.id} key={b.id}>{i + 1} · {b.content.slice(0, 45) || 'Empty response'}</option>)}</select></div>}
      <div ref={bottom}/></div>}
    </main>
    <div className={cn('composer-area', drag && 'dragging')} onDragOver={e => { e.preventDefault(); setDrag(true); }} onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget)) setDrag(false); }} onDrop={e => { e.preventDefault(); setDrag(false); if (!busy) addFiles(e.dataTransfer.files); }}>
      <div className="composer-width">{away && chat?.messages?.length > 0 && <div className="latest-wrap"><button className="latest-btn" onClick={() => { near.current = true; setAway(false); bottom.current?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' }); }}><ArrowDown size={14}/> Jump to latest</button></div>}{modelErr && <div className="connection-note"><AlertCircle size={15}/><span>Ollama is offline. Start it on your server, then retry.</span><button disabled={modelLoad} onClick={loadModels}><RotateCcw size={13} className={modelLoad ? 'spin' : ''}/>{modelLoad ? 'Checking…' : 'Retry'}</button><button onClick={() => setPage('models')}>Open library <ArrowRight size={13}/></button></div>}
      {!modelErr && !modelLoad && !models.length && <div className="connection-note"><Cpu size={15}/><span>Your workspace is ready. Add your first model to begin.</span><button onClick={() => setPage('models')}>Find a model <ArrowRight size={13}/></button></div>}
      {busy && <div className={cn('run-status', reconnect && 'reconnecting')} role="status"><Loader2 size={17} className="spin"/><div><strong>{reconnect ? 'Reconnecting to your response' : 'Generating on your server'}</strong><span>{reconnect ? 'The connection dropped. Retrying automatically; the server may still be working.' : 'You can close this site. Come back to find your response here.'}</span></div><button type="button" onClick={stop}>Stop</button></div>}
      <div className="sr-only" role="status">{busy ? "Gaia Chat is generating a response." : "Ready for your message."}</div>
      <span id="composer-keys" className="sr-only">Enter sends your message. Shift+Enter adds a new line.</span><form className="composer" onSubmit={send}>
        {drag && <div className="drop-target"><ImagePlus size={24}/>{vision ? 'Drop images here' : 'Choose a vision model for images'}</div>}
        {edit && <div className="edit-note"><Pencil size={13}/><span>Editing creates a new branch. Your original stays saved.</span><IconBtn label="Cancel edit" onClick={() => { setEdit(null); setText(''); setImages([]); }}><X size={14}/></IconBtn></div>}
        {images.length > 0 && <div className="attachment-previews">{images.map(a => <div key={a.id}><img src={'data:image/jpeg;base64,' + a.data} alt={a.name}/><button type="button" aria-label={'Remove ' + a.name} onClick={() => setImages(images.filter(b => b.id !== a.id))}><X size={12}/></button><span>{a.name}</span></div>)}</div>}
        <textarea ref={input} aria-label="Message Gaia Chat" aria-describedby="composer-help composer-keys" rows={1} placeholder={busy ? 'Gaia Chat is thinking…' : 'Let’s think about it together…'} value={text} disabled={busy || loading} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(e); } }} onPaste={e => { const fs = [...e.clipboardData.files]; if (fs.length) { e.preventDefault(); addFiles(fs); } }}/>
        <div className="composer-controls"><div className="composer-left"><IconBtn label={vision ? 'Attach images' : 'Images need a vision model'} disabled={busy || !vision} onClick={() => file.current.click()}><Paperclip size={18}/></IconBtn><input hidden ref={file} type="file" multiple accept="image/png,image/jpeg,image/webp" onChange={e => { addFiles(e.target.files); e.target.value = ''; }}/><div className="composer-divider"/><div className="picker-wrap"><button type="button" className="model-picker" onClick={() => setPick(!pick)} disabled={busy || !models.length} aria-expanded={pick}><span className="model-orb"/>{modelLoad ? 'Finding models…' : nameOf(model)}{model && <small>{model.split(':')[1]}</small>}<ChevronDown size={13}/></button>{pick && <><div className="dismiss" onClick={() => setPick(false)}/><div className="model-menu"><div className="menu-title">ON THIS DEVICE</div>{models.map(m => <button type="button" key={m.name} onClick={() => choose(m.name)}><Cpu size={16}/><div><strong>{nameOf(m.name)}</strong><small>{m.details?.parameter_size} · {m.details?.quantization_level}</small></div>{model === m.name && <Check size={15}/>}</button>)}<button type="button" className="manage-link" onClick={() => { setPage('models'); setPick(false); }}><Plus size={15}/> Explore the model library</button></div></>}</div></div><div className="composer-right"><button type="button" className="context-meter" title={'Estimated next prompt: ' + estimate + ' tokens. Last prompt: ' + (chat?.prompt_tokens || 0) + ' tokens reported by Ollama.'} onClick={() => setPrefs(true)} disabled={busy}><svg viewBox="0 0 20 20"><circle className="meter-bg" cx="10" cy="10" r="7"/><circle className={estimate / win > .8 ? 'meter-fill warn' : 'meter-fill'} cx="10" cy="10" r="7" strokeDasharray={Math.min(1, estimate / win) * 44 + ' 44'}/></svg><span>{fmt(estimate)} <span>/ {fmt(win)}</span></span></button><IconBtn label="Conversation settings" disabled={busy} onClick={() => setPrefs(true)}><SlidersHorizontal size={16}/></IconBtn>{busy ? <button className="send-btn stop" type="button" aria-label="Stop generating" title="Stop generating" onClick={stop}><Square size={15} fill="currentColor"/></button> : <button className="send-btn" type="submit" aria-label="Send message" disabled={loading || !!modelErr || (!text.trim() && !images.length) || !model || !models.some(m => m.name === model)}><ArrowUp size={20}/></button>}</div></div>
      </form><div id="composer-help" className="composer-caption"><span><LockKeyhole size={11}/> {model && !vision ? "Images need a vision model." : "Your ideas stay yours."}</span><span>{text || images.length ? <span title="Unsent text and images stay in memory while you switch conversations. Reloading or signing out clears them.">Draft kept while you switch chats</span> : 'Enter to send · AI can make mistakes.'}</span></div>{!vision && images.length === 0 && <span className="sr-only">Image attachments are available with a vision model.</span>}</div>
    </div></>}
    </div>
    {search && <Dialog title="Find a conversation" onClose={closeSearch} wide><div className="search-field"><Search size={18}/><input aria-label="Search conversations" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search by title or something you said…"/><kbd>esc</kbd></div><div className="search-results">{results.length ? results.map(c => <button key={c.id} disabled={busy} onClick={() => { open(c.id); setSearch(false); }}><MessageCircle size={17}/><span>{c.title}<small>{new Date(c.updated * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</small></span><CornerDownLeft size={14}/></button>) : <div className="search-empty"><Search size={24}/><p>{query ? 'No conversations found.' : 'A fresh start. Your conversations will appear here.'}</p></div>}</div><div className="dialog-foot muted">Search stays on your device.</div></Dialog>}
    {prefs && <Settings opts={opts} onSave={saveOpts} onClose={closePrefs}/>}
    {rename && <Rename chat={rename} onClose={() => setRename(null)} onSave={async title => { try { await patch('/chats/' + rename.id, { title }); if (chat?.id === rename.id) setChat(c => ({ ...c, title })); list(); setRename(null); } catch (e) { notify(e.message); } }}/ >}
    {confirm && <Dialog title={confirm.title} onClose={() => setConfirm(null)}><p className="dialog-copy">{confirm.text}</p><div className="dialog-actions"><button className="btn" onClick={() => setConfirm(null)}>Keep it</button><button className="btn danger" onClick={async () => { try { await confirm.action(); setConfirm(null); } catch (e) { notify(e.message); } }}>Delete</button></div></Dialog>}
    <AnimatePresence>{toast && <Toast key={toast.id} toast={toast} onClose={() => setToast(null)}/>}</AnimatePresence>
  </div></MotionConfig>;
}
function Toast({ toast, onClose }) { return <motion.div className={cn('toast', toast.kind)} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} role={toast.kind === 'error' ? 'alert' : 'status'}>{toast.kind === 'error' ? <AlertCircle size={17}/> : <CheckCircle2 size={17}/>}<span>{toast.msg}</span><IconBtn label="Dismiss notification" onClick={onClose}><X size={15}/></IconBtn></motion.div>; }
function Rename({ chat, onClose, onSave }) { const [v, setV] = useState(chat.title); return <Dialog title="A name for this conversation" onClose={onClose}><form onSubmit={e => { e.preventDefault(); onSave(v.trim()); }}><div className="dialog-body"><label htmlFor="chat-title">Conversation title</label><input id="chat-title" value={v} maxLength={120} onChange={e => setV(e.target.value)}/></div><div className="dialog-actions"><button className="btn" type="button" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!v.trim()}>Save title</button></div></form></Dialog>; }
function Settings({ opts, onSave, onClose }) {
  const [v, setV] = useState(opts);
  return <Dialog title="Make this conversation yours" onClose={onClose} popover><form onSubmit={e => { e.preventDefault(); onSave(v); }}><div className="dialog-body settings"><label htmlFor="system">System prompt<span>Give Gaia Chat a role, a style, or a little direction.</span></label><textarea id="system" rows={4} maxLength={32000} value={v.system} onChange={e => setV({ ...v, system: e.target.value })} placeholder="You are a thoughtful, helpful companion…"/><label htmlFor="temp" className="range-label">Temperature <strong>{v.temp.toFixed(1)}</strong></label><input id="temp" type="range" min="0" max="2" step=".1" value={v.temp} onChange={e => setV({ ...v, temp: +e.target.value })}/><div className="range-ends"><span>More focused</span><span>More imaginative</span></div><label htmlFor="context">Context window<span>More context uses more memory on your device.</span></label><select id="context" value={v.num_ctx} onChange={e => setV({ ...v, num_ctx: +e.target.value })}>{[1024, 2048, 4096, 8192, 16384, 32768, 65536, 131072].map(n => <option key={n} value={n}>{n.toLocaleString()} tokens</option>)}</select><p className="context-explain"><ShieldCheck size={17}/>When the window fills, Gaia Chat keeps your system prompt and the newest whole turns. Older messages stay saved and are marked in the chat.</p></div><div className="dialog-actions"><button className="btn" type="button" onClick={onClose}>Cancel</button><button className="btn primary">Save settings</button></div></form></Dialog>;
}

function Models({ models, refresh, err, notify, onBack, onUse, onConfirm, busy }) {
  const [tab, setTab] = useState(models.length ? 'installed' : 'discover'), [query, setQuery] = useState(''), [cat, setCat] = useState(null), [error, setError] = useState(''), [large, setLarge] = useState(false), [filter, setFilter] = useState('all');
  const [pull, setPull] = useState(null), [progress, setProgress] = useState({}), [paused, setPaused] = useState(false), [pulling, setPulling] = useState(false), [loading, setLoading] = useState(true);
  // A pull belongs to this page. Unmounting closes its server-side request;
  // resuming later lets Ollama reuse its cached partial layers.
  const mounted = useRef(true), jid = useRef(null);
  const load = useCallback(async () => { setLoading(true); try { setCat(await api('/catalog')); setError(''); } catch (e) { setError(e.message); } finally { setLoading(false); } }, []);
  useEffect(() => { load(); mounted.current = true; return () => { mounted.current = false; if (jid.current) post('/jobs/' + jid.current + '/cancel').catch(() => {}); }; }, [load]);
  const download = async m => {
    setPull(m); setPaused(false); setPulling(true); setProgress({ status: 'Checking disk space…' });
    try {
      const { job } = await post('/models/pull', { name: m.name }); jid.current = job;
      let failed = false, cancelled = false;
      await stream(job, v => { if (!mounted.current) return; if (v.type === 'progress') setProgress(v); if (v.type === 'error') { failed = true; notify(v.error); } if (v.type === 'done') cancelled = v.stopped; });
      if (mounted.current) { if (failed || cancelled) setPaused(true); else { notify(m.title + ' is ready to chat', 'success'); setPull(null); setTab('installed'); refresh(); load(); } }
    } catch (e) { if (mounted.current) { notify(e.message); setPaused(true); } }
    finally { if (mounted.current) setPulling(false); jid.current = null; }
  };
  const pause = async () => { try { if (jid.current) await post('/jobs/' + jid.current + '/cancel'); } catch (e) { notify(e.message); } };
  const total = progress.total || 0, completed = progress.completed || 0, pct = total ? Math.floor(completed / total * 100) : 0;
  const dev = cat?.device;
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = m => words.every(w => [m.name, m.title, m.description, ...(m.tags || [])].join(' ').toLowerCase().includes(w));
  const local = models.filter(matches);
  const catalog = cat?.models.filter(m => (large || m.fit.rank < 2) && (filter === 'all' || m.tags.includes(filter)) && matches(m)) || [];
  return <main className="model-page"><div className="library-heading"><div className="eyebrow"><Cpu size={13}/> YOUR LOCAL INTELLIGENCE</div><h1>A model for every<br/><em>train of thought.</em></h1><p>Find the right mind to think alongside.<br className="mobile-only"/> Download once. Make it yours.</p></div>
    <div className="device-summary"><div className="device-icon"><Monitor size={24}/></div><div className="device-title"><strong>Your device</strong><span>{dev?.gpu || 'CPU workspace'}</span></div><div className="device-stat"><span>MEMORY</span><strong>{dev ? dev.ram_total_gb + ' GB' : '—'} <small>RAM</small></strong><small>{dev?.ram_free_gb ?? '—'} GB available</small></div><div className="device-stat"><span>PROCESSOR</span><strong>{dev?.cores || '—'} <small>cores</small></strong><small>{dev?.gpu ? dev.vram_free_gb + ' GB VRAM free' : 'CPU inference'}</small></div><div className="device-stat"><span>STORAGE</span><strong>{cat?.disk_free_gb ?? '—'} <small>GB free</small></strong><small>Room for your next idea</small></div></div>
    {(err || error) && <div className="library-alert"><AlertCircle size={19}/><div><strong>Let’s reconnect to Ollama</strong><p>{err || error}</p><p>Install Ollama, then run <code>ollama serve</code> on your server.</p></div><button className="btn" onClick={() => { refresh(); load(); }}>Retry <RotateCcw size={14}/></button></div>}
    <div className="library-tabs"><div role="tablist" aria-label="Models"><button role="tab" aria-selected={tab === 'installed'} className={tab === 'installed' ? 'active' : ''} onClick={() => setTab('installed')}>Installed <span>{models.length}</span></button><button role="tab" aria-selected={tab === 'discover'} className={tab === 'discover' ? 'active' : ''} onClick={() => setTab('discover')}>Discover <Sparkles size={14}/></button></div><button className="text-btn" onClick={() => { refresh(); load(); }}><RotateCcw size={14}/> Refresh</button></div>
    <div className="model-search"><Search size={17}/><input type="search" aria-label="Search models" placeholder="Search by name, task, or capability…" value={query} onChange={e => setQuery(e.target.value)}/>{query && <IconBtn label="Clear model search" onClick={() => setQuery('')}><X size={15}/></IconBtn>}</div>
    {pull && <div className="download-card" role="status"><div className="download-title"><div className="download-icon">{paused ? <Pause size={20}/> : <Download size={20}/>}</div><div><strong>{paused ? 'Download paused' : 'Bringing ' + pull.title + ' home'}</strong><span>{pull.name} · {paused ? 'Resume to continue the cached download' : progress.status}</span></div><span className="download-pct">{pct}%</span></div><div className="progress-track"><div style={{ width: pct + '%' }}/></div><div className="download-bottom"><span>{total ? gb(completed) + ' / ' + gb(total) + ' · current layer' : 'Preparing model files'}</span><div>{paused ? <button onClick={() => download(pull)} disabled={pulling}><Play size={13}/> Resume</button> : <button onClick={pause}><Pause size={13}/> Pause</button>}<button onClick={async () => { await pause(); setPull(null); }}><X size={13}/> Cancel</button></div></div></div>}
    {tab === 'installed' ? <section role="tabpanel" aria-label="Installed models">{local.length ? <div className="installed-list">{local.map(m => <div className="installed-card" key={m.name}><div className="model-art"><Cpu size={25}/></div><div className="installed-info"><h3>{nameOf(m.name)} <span>{m.details?.parameter_size}</span></h3><p>{m.name}</p><div className="model-specs"><span>{gb(m.size)}</span><span>{m.details?.quantization_level || 'Unknown quantization'}</span><span>Last used {m.last_used ? new Date(m.last_used * 1000).toLocaleDateString() : 'never'}</span></div></div><span className="ready-label"><span className="status-dot"/> Ready</span><button className="btn use-model" disabled={busy || pulling || !!err} onClick={() => onUse(m.name)} aria-label={'Chat with ' + m.name}>Chat <ArrowRight size={14}/></button><IconBtn label={'Delete model ' + m.name} onClick={() => onConfirm({ title: 'Remove this model?', text: '“' + m.name + '” will be removed from Ollama. Your conversations stay saved. You can download it again later.', action: async () => { await api('/models', { method: 'DELETE', body: JSON.stringify({ name: m.name }) }); await refresh(); load(); } })}><Trash2 size={16}/></IconBtn></div>)}</div> : query ? <div className="search-empty"><Search size={24}/><p>No installed models match “{query}”.</p><button className="btn" onClick={() => setQuery('')}>Clear search</button></div> : <div className="library-empty"><div className="empty-cpu"><Cpu size={32}/></div><h2>Meet your first model.</h2><p>A thoughtful writing partner? A curious coder?<br/>There’s a local model for that.</p><button className="btn primary" onClick={() => setTab('discover')}>Explore models <ArrowRight size={16}/></button></div>}<p className="library-foot"><ShieldCheck size={14}/> These models run entirely on your device. No API keys. No subscriptions.</p></section> : <section role="tabpanel" aria-label="Discover models"><div className="catalog-controls"><div className="filter-chips">{['all', 'vision', 'code', 'reasoning'].map(s => <button key={s} className={filter === s ? 'active' : ''} onClick={() => setFilter(s)}>{s === 'all' ? 'All models' : s[0].toUpperCase() + s.slice(1)}</button>)}</div><label className="toggle-label"><input type="checkbox" checked={large} onChange={e => setLarge(e.target.checked)}/><span className="toggle"/>Show too large</label></div><div className="catalog-caption">CURATED FOR YOUR CURIOSITY <span>Sorted by fit for your device</span></div>{loading ? <div className="catalog-grid">{[1, 2, 3, 4].map(n => <div key={n} className="model-card"><div className="skeleton"/><div className="skeleton medium"/><div className="skeleton"/></div>)}</div> : <div className="catalog-grid">{catalog.map(m => { const has = models.some(x => x.name === m.name); return <article className="model-card" key={m.name}><div className="model-card-head"><div className={cn('catalog-mark', m.tags[0])}>{m.tags.includes('vision') ? <ImagePlus size={21}/> : m.tags.includes('reasoning') ? <Sparkles size={21}/> : m.tags.includes('code') ? <Code2 size={21}/> : <MessageCircle size={21}/>}</div><span className="param-badge">{m.params}</span></div><h3>{m.title}</h3><p>{m.description}</p><div className="tags">{m.tags.map(t => <span key={t}>{t}</span>)}</div><div className={cn('fit', 'fit-' + m.fit.rank)}><span className="status-dot"/><strong>{m.fit.label}</strong><span className="fit-help" title={m.fit.reason}><AlertCircle size={12}/></span></div><p className="fit-reason">{m.fit.reason}</p><div className="card-bottom"><span><HardDrive size={13}/>{m.size_gb} GB <small>download</small></span><button className={cn('install-btn', has && 'installed')} disabled={has || pulling || !!err} onClick={() => download(m)}>{has ? <><Check size={14}/> Installed</> : <><Download size={14}/> Install</>}</button></div></article>; })}</div>}{!loading && !catalog.length && <div className="search-empty"><p>No models match this view. Try another search or show larger models.</p><button className="btn" onClick={() => { setQuery(''); setFilter('all'); setLarge(true); }}>Reset filters</button></div>}<p className="library-foot">Fit ratings are estimates. Context size and other apps also affect memory use.</p></section>}
  </main>;
}

createRoot(document.getElementById('root')).render(<App/>);
