"""Gaia Chat's only network boundary. The browser never speaks to Ollama directly."""
import base64
import binascii
import http.client
import io
import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import sqlite3
import subprocess
import threading
import time
import uuid
from urllib.parse import urlsplit

from flask import Flask, Response, abort, g, jsonify, request, send_from_directory, session
from PIL import Image, UnidentifiedImageError
import psutil
from werkzeug.exceptions import HTTPException
from werkzeug.security import check_password_hash
from werkzeug.middleware.proxy_fix import ProxyFix
from auth import data_dir
from core import tokens, trim, fit

ROOT = Path(__file__).parent


def uid():
    return uuid.uuid4().hex


def now():
    return time.time()


class Job:
    """A bounded worker with replayable events and a cancellable upstream socket."""
    def __init__(self, kind, chat=None, model=None):
        self.id, self.kind, self.chat, self.model = uid(), kind, chat, model
        self.cv = threading.Condition()
        self.ev, self.stopped, self.done, self.conn, self.sock = [], False, False, None, None
        self.created = now()
        self.text, self.message_id = "", None

    def emit(self, typ, **kw):
        with self.cv:
            self.ev.append(dict(type=typ, **kw))
            self.cv.notify_all()

    def cancel(self):
        self.stopped = True
        # Closing the browser reader alone leaves inference running. Shutdown the
        # actual TCP stream, even while the worker is blocked awaiting a token.
        if self.sock:
            try:
                self.sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
        if self.conn:
            self.conn.close()
        with self.cv:
            self.cv.notify_all()

    def finish(self):
        with self.cv:
            self.done = True
            self.cv.notify_all()


def failure(e):
    # Preserve Ollama's explanation, and distinguish transport failures from a
    # model failure. These details travel with the saved response, not a toast.
    if isinstance(e, json.JSONDecodeError):
        return "invalid_stream", "Ollama returned an invalid response. Restart Ollama and try again."
    if isinstance(e, (TimeoutError, socket.timeout)):
        return "timeout", "Ollama did not respond for 120 seconds. Try a smaller model or lower the context window."
    if isinstance(e, ConnectionRefusedError):
        return "ollama_offline", "Cannot connect to Ollama. Start Ollama on the server, then regenerate this response."
    if isinstance(e, ValueError):
        return "ollama_error", str(e)[:1200]
    if isinstance(e, (OSError, http.client.HTTPException)):
        return "connection_lost", "The connection to Ollama was interrupted. Check that Ollama is running and the model fits in memory."
    return "generation_error", "Gaia Chat could not complete this response. Check the server logs, then regenerate it."


def create_app(cfg=None):
    app = Flask(__name__, static_folder=None)
    p = data_dir() if not cfg or "DATA" not in cfg else Path(cfg["DATA"])
    p.mkdir(parents=True, exist_ok=True, mode=0o700)
    (p / "images").mkdir(exist_ok=True, mode=0o700)
    key = p / "session.key"
    # Exclusive creation prevents competing startup processes overwriting keys.
    try:
        fd = os.open(key, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w") as f:
            f.write(secrets.token_hex(32))
    except FileExistsError:
        pass
    app.config.update(DATA=p, DB=str(p / "gaia.db"), SECRET_KEY=key.read_text(),
                      SESSION_COOKIE_HTTPONLY=True, SESSION_COOKIE_SAMESITE="Strict",
                      SESSION_COOKIE_SECURE=os.environ.get("GAIA_SECURE_COOKIE") == "1",
                      PERMANENT_SESSION_LIFETIME=86400 * 7, MAX_CONTENT_LENGTH=32 * 1024 * 1024,
                      TRUST_PROXY=os.environ.get("GAIA_TRUST_PROXY") == "1",
                      OLLAMA=os.environ.get("OLLAMA_URL", "http://127.0.0.1:11434"))
    if cfg:
        app.config.update(cfg)
    if app.config.get("TRUST_PROXY"):
        # Trust only the scheme set by one configured reverse proxy. Host must
        # be preserved by that proxy; forwarded client IPs remain untrusted.
        app.wsgi_app = ProxyFix(app.wsgi_app, x_for=0, x_proto=1, x_host=0, x_port=0, x_prefix=0)
    jobs, lock = {}, threading.RLock()
    app.extensions["jobs"] = jobs

    def db():
        if "db" not in g:
            g.db = sqlite3.connect(app.config["DB"], timeout=15)
            g.db.row_factory = sqlite3.Row
            g.db.execute("PRAGMA foreign_keys=ON")
        return g.db

    def setting(k):
        r = db().execute("SELECT value FROM settings WHERE key=?", (k,)).fetchone()
        return r[0] if r else None

    with sqlite3.connect(app.config["DB"]) as c:
        c.executescript("""
        PRAGMA journal_mode=WAL;
        CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS chats(id TEXT PRIMARY KEY,title TEXT NOT NULL DEFAULT 'New conversation',
          model TEXT NOT NULL DEFAULT '',system TEXT NOT NULL DEFAULT '',temp REAL NOT NULL DEFAULT 0.7,
          num_ctx INTEGER NOT NULL DEFAULT 8192,leaf TEXT,prompt_tokens INTEGER DEFAULT 0,
          used_tokens INTEGER DEFAULT 0,created REAL NOT NULL,updated REAL NOT NULL);
        CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY,chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
          role TEXT NOT NULL CHECK(role IN ('user','assistant')),content TEXT NOT NULL,tokens INTEGER NOT NULL DEFAULT 0,
          parent_id TEXT REFERENCES messages(id),trimmed INTEGER NOT NULL DEFAULT 0,status TEXT DEFAULT 'complete',created REAL NOT NULL);
        CREATE INDEX IF NOT EXISTS msg_chat ON messages(chat_id);
        CREATE TABLE IF NOT EXISTS attachments(id TEXT PRIMARY KEY,msg_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
          name TEXT NOT NULL,path TEXT NOT NULL,mime TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS attempts(ip TEXT NOT NULL,at REAL NOT NULL);
        CREATE TABLE IF NOT EXISTS model_use(name TEXT PRIMARY KEY,at REAL NOT NULL);
        """)
        # Additive migration preserves existing chats and credentials.
        cols = {r[1] for r in c.execute("PRAGMA table_info(messages)")}
        for col in ("error", "error_code"):
            if col not in cols:
                c.execute("ALTER TABLE messages ADD COLUMN " + col + " TEXT NOT NULL DEFAULT ''")
        c.execute("UPDATE messages SET status='error',error_code='server_restart',error=? WHERE status='streaming'",
                  ("The Gaia Chat server restarted before this response completed. Regenerate to try again.",))

    @app.teardown_appcontext
    def close(_):
        if "db" in g:
            g.db.close()

    @app.before_request
    def guard():
        if not request.path.startswith("/api/"):
            return
        # Custom headers cannot be added by a cross-site HTML form. No CORS is
        # enabled; checking Origin also protects deployments behind a proxy.
        if request.method not in ("GET", "HEAD", "OPTIONS"):
            if request.headers.get("X-Request") != "Gaia":
                abort(403, "Missing X-Request header.")
            org = request.headers.get("Origin")
            if org and org.rstrip("/") != request.host_url.rstrip("/"):
                abort(403, "Cross-origin writes are not allowed.")
        if request.path in ("/api/session", "/api/login"):
            return
        if not session.get("auth") or session.get("auth") != setting("auth_version"):
            abort(401, "Sign in to continue.")

    @app.after_request
    def headers(r):
        r.headers["X-Content-Type-Options"] = "nosniff"
        r.headers["Referrer-Policy"] = "same-origin"
        r.headers["X-Frame-Options"] = "DENY"
        # KaTeX sets inline styles; scripts and connections remain same-origin.
        r.headers["Content-Security-Policy"] = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
        if request.path.startswith("/api/") or request.path == "/":
            r.headers["Cache-Control"] = "no-store"
        return r

    @app.errorhandler(HTTPException)
    def http_error(e):
        return jsonify(error=e.description), e.code

    @app.errorhandler(ValueError)
    @app.errorhandler(TypeError)
    @app.errorhandler(KeyError)
    @app.errorhandler(OverflowError)
    def bad_value(e):
        msg = str(e) if isinstance(e, ValueError) else "Invalid request fields. Check your input or export file."
        return jsonify(error=msg), 400

    def body():
        b = request.get_json()
        if not isinstance(b, dict):
            abort(400, "Expected a JSON object.")
        return b

    def chat(cid):
        r = db().execute("SELECT * FROM chats WHERE id=?", (cid,)).fetchone()
        if not r:
            abort(404, "Conversation not found.")
        return dict(r)

    def active(cid):
        return any(j.chat == cid and not j.done for j in jobs.values())

    def idle(cid):
        if active(cid):
            abort(409, "Stop the current response first.")

    def wire(path, b=None, job=None, method=None):
        u = urlsplit(app.config["OLLAMA"])
        cls = http.client.HTTPSConnection if u.scheme == "https" else http.client.HTTPConnection
        c = cls(u.hostname, u.port, timeout=120)
        try:
            c.connect()
            if job:
                job.conn, job.sock = c, c.sock
                if job.stopped:
                    raise OSError("Cancelled")
            c.request(method or ("POST" if b is not None else "GET"), path,
                      body=json.dumps(b) if b is not None else None, headers={"Content-Type": "application/json"})
            r = c.getresponse()
            if r.status >= 400:
                s = r.read(8192).decode("utf-8", errors="replace")
                try:
                    s = json.loads(s).get("error", s)
                except ValueError:
                    pass
                raise ValueError("Ollama: " + s)
            return c, r
        except Exception:
            c.close()
            raise

    def oll(path, b=None, method=None):
        try:
            c, r = wire(path, b, method=method)
            try:
                raw = r.read()
                return json.loads(raw) if raw else {}
            finally:
                c.close()
        except (OSError, http.client.HTTPException) as e:
            raise ValueError("Cannot reach Ollama. Start Ollama on 127.0.0.1:11434.") from e

    def installed():
        return oll("/api/tags").get("models", [])

    def check_model(name):
        if not isinstance(name, str) or name not in [m["name"] for m in installed()]:
            abort(400, "Choose an installed model.")
        return oll("/api/show", {"model": name})

    @app.get("/api/session")
    def session_info():
        return jsonify(authenticated=bool(session.get("auth") and session["auth"] == setting("auth_version")), configured=bool(setting("password")))

    @app.post("/api/login")
    def login():
        b = body()
        ip = request.remote_addr or "local"
        c = db()
        # Persist attempts so restarting Waitress does not reset the limiter.
        with lock:
            c.execute("DELETE FROM attempts WHERE at<?", (now() - 900,))
            n = c.execute("SELECT count(*) FROM attempts WHERE ip=?", (ip,)).fetchone()[0]
            if n >= 5:
                r = jsonify(error="Too many attempts. Try again in 15 minutes.")
                r.headers["Retry-After"] = "900"
                return r, 429
            c.execute("INSERT INTO attempts VALUES(?,?)", (ip, now()))
            c.commit()
        h = setting("password")
        if not h:
            abort(503, "Set a password first: python auth.py set-password")
        pw = b.get("password", "")
        if not isinstance(pw, str) or len(pw) > 1024 or not check_password_hash(h, pw):
            abort(401, "That password did not match.")
        c.execute("DELETE FROM attempts WHERE ip=?", (ip,))
        c.commit()
        session.clear()
        session["auth"] = setting("auth_version")
        session.permanent = True
        return jsonify(ok=True)

    @app.post("/api/logout")
    def logout():
        for j in list(jobs.values()):
            if not j.done and j.kind == "pull":
                j.cancel()
        session.clear()
        return jsonify(ok=True)

    @app.get("/api/chats")
    def chats():
        q = request.args.get("q", "")[:200]
        rows = [dict(r) for r in db().execute("SELECT chats.*,(SELECT status FROM messages WHERE id=chats.leaf) AS response_status FROM chats WHERE title LIKE ? OR id IN (SELECT chat_id FROM messages WHERE content LIKE ?) ORDER BY updated DESC", ("%" + q + "%", "%" + q + "%"))]
        with lock:
            for c in rows:
                c["active_job"] = next((j.id for j in jobs.values() if j.chat == c["id"] and not j.done), None)
        return jsonify(rows)

    @app.post("/api/chats")
    def new_chat():
        b = body()
        cid = uid()
        db().execute("INSERT INTO chats(id,model,created,updated) VALUES(?,?,?,?)", (cid, str(b.get("model", ""))[:200], now(), now()))
        db().commit()
        return jsonify(chat(cid)), 201

    def chain(cid, leaf):
        rs = {r["id"]: dict(r) for r in db().execute("SELECT * FROM messages WHERE chat_id=?", (cid,))}
        arr, seen = [], set()
        while leaf:
            if leaf in seen or leaf not in rs:
                abort(400, "Invalid conversation branch.")
            seen.add(leaf)
            m = rs[leaf]
            m["attachments"] = [dict(a) for a in db().execute("SELECT id,name,mime FROM attachments WHERE msg_id=?", (leaf,))]
            arr.insert(0, m)
            leaf = m["parent_id"]
        return arr

    @app.get("/api/chats/<cid>")
    def get_chat(cid):
        # Pair the job snapshot and branch consistently with generate(). A
        # reconnect reads saved history plus the worker's latest partial text.
        with lock:
            c = chat(cid)
            c["messages"] = chain(cid, c["leaf"])
            j = next((j for j in jobs.values() if j.chat == cid and not j.done), None)
            c["active_job"] = j.id if j else None
            if j:
                for m in c["messages"]:
                    if m["id"] == j.message_id and m["status"] == "streaming":
                        m["content"] = j.text
        # Leaves expose alternate edits and regenerations without losing history.
        c["branches"] = [dict(r) for r in db().execute("SELECT id,content,created FROM messages WHERE chat_id=? AND id NOT IN (SELECT parent_id FROM messages WHERE parent_id IS NOT NULL) ORDER BY created", (cid,))]
        return jsonify(c)

    @app.patch("/api/chats/<cid>")
    def patch_chat(cid):
        chat(cid)
        idle(cid)
        b = body()
        vals = {}
        for k in ("title", "model", "system", "temp", "num_ctx", "leaf"):
            if k in b:
                vals[k] = b[k]
        if "title" in vals:
            vals["title"] = str(vals["title"]).strip()[:120] or "Untitled"
        if "system" in vals:
            vals["system"] = str(vals["system"])[:32000]
        if "temp" in vals:
            vals["temp"] = float(vals["temp"])
            if not 0 <= vals["temp"] <= 2:
                abort(400, "Temperature must be between 0 and 2.")
        if "num_ctx" in vals:
            vals["num_ctx"] = int(vals["num_ctx"])
            if not 1024 <= vals["num_ctx"] <= 131072:
                abort(400, "Context must be between 1024 and 131072.")
        if "leaf" in vals:
            chain(cid, vals["leaf"])
        if "model" in vals:
            check_model(vals["model"])
        if vals:
            db().execute("UPDATE chats SET " + ",".join(k + "=?" for k in vals) + ",updated=? WHERE id=?", [*vals.values(), now(), cid])
            db().commit()
        return get_chat(cid)

    @app.delete("/api/chats/<cid>")
    def delete_chat(cid):
        chat(cid)
        idle(cid)
        paths = db().execute("SELECT path FROM attachments WHERE msg_id IN (SELECT id FROM messages WHERE chat_id=?)", (cid,)).fetchall()
        # Self-referential parent links are deferred while cascading the chat.
        db().execute("PRAGMA defer_foreign_keys=ON")
        db().execute("DELETE FROM chats WHERE id=?", (cid,))
        db().commit()
        for a in paths:
            (p / "images" / a[0]).unlink(missing_ok=True)
        return jsonify(ok=True)

    def image(raw):
        try:
            bs = base64.b64decode(raw, validate=True)
            if len(bs) > 6 * 1024 * 1024:
                raise ValueError("Image exceeds 6 MB.")
            with Image.open(io.BytesIO(bs)) as im:
                if im.width * im.height > 24_000_000:
                    raise ValueError("Image dimensions are too large.")
                im.load()
                im = im.convert("RGB")
                im.thumbnail((1568, 1568))
                out = io.BytesIO()
                im.save(out, "JPEG", quality=88)
                return out.getvalue()
        except (binascii.Error, UnidentifiedImageError, OSError, Image.DecompressionBombError) as e:
            raise ValueError("Choose a valid PNG, JPEG, or WebP image.") from e

    @app.get("/api/attachments/<aid>")
    def attachment(aid):
        a = db().execute("SELECT * FROM attachments WHERE id=?", (aid,)).fetchone()
        if not a:
            abort(404)
        return send_from_directory(p / "images", a["path"], mimetype=a["mime"])

    def add_job(j):
        # Retain a short replay window, without keeping token events forever.
        for k, v in list(jobs.items()):
            if v.done and now() - v.created > 600:
                del jobs[k]
        if sum(not v.done for v in jobs.values()) >= 3:
            abort(429, "Three jobs are already running. Stop one first.")
        jobs[j.id] = j

    @app.post("/api/chats/<cid>/generate")
    def generate(cid):
        with lock:
            c = chat(cid)
            idle(cid)
            b = body()
            info = check_model(c["model"])
            regen = b.get("regenerate")
            if regen:
                m = db().execute("SELECT * FROM messages WHERE id=? AND chat_id=? AND role='user'", (regen, cid)).fetchone()
                if not m:
                    abort(400, "Choose a user turn to regenerate.")
                ms = chain(cid, regen)
                mid = regen
            else:
                text = str(b.get("content", "")).strip()
                ims = b.get("images", [])
                if not isinstance(ims, list) or len(ims) > 4 or any(not isinstance(a, dict) for a in ims):
                    abort(400, "Attach up to four images.")
                if not text and not ims:
                    abort(400, "Write a message or attach an image.")
                if len(text) > 200000:
                    abort(400, "Message is too long.")
                if ims and "vision" not in info.get("capabilities", []):
                    abort(400, "This model does not support images. Choose a vision model.")
                par = b.get("parent_id", c["leaf"])
                ms = chain(cid, par)
                if ms and ms[-1]["role"] == "user":
                    abort(400, "Regenerate the unanswered turn or edit it.")
                mid = uid()
                decoded = [(str(a.get("name", "Image"))[:200], image(a.get("data", ""))) for a in ims]
                ms.append(dict(id=mid, role="user", content=text, tokens=tokens(text), images=[1] * len(decoded)))
            # Build image context before estimating; image tokens need budget too.
            for m in ms:
                if m["id"] != mid or regen:
                    m["images"] = [base64.b64encode((p / "images" / a["path"]).read_bytes()).decode() for a in db().execute("SELECT path FROM attachments WHERE msg_id=?", (m["id"],))]
            kept, dropped, est = trim(ms, c["system"], c["num_ctx"])
            if any(m.get("images") for m in kept) and "vision" not in info.get("capabilities", []):
                abort(400, "This conversation contains images. Choose a vision model or start a new chat.")
            j = Job("chat", cid, c["model"])
            add_job(j)
            if not regen:
                db().execute("INSERT INTO messages(id,chat_id,role,content,tokens,parent_id,created) VALUES(?,?,'user',?,?,?,?)", (mid, cid, text, tokens(text), par, now()))
                for name, bs in decoded:
                    aid = uid()
                    fn = aid + ".jpg"
                    (p / "images" / fn).write_bytes(bs)
                    db().execute("INSERT INTO attachments VALUES(?,?,?,?,?)", (aid, mid, name, fn, "image/jpeg"))
                for m in kept:
                    if m["id"] == mid:
                        m["images"] = [base64.b64encode(bs).decode() for _, bs in decoded]
            db().execute("UPDATE messages SET trimmed=0 WHERE chat_id=?", (cid,))
            for did in dropped:
                db().execute("UPDATE messages SET trimmed=1 WHERE id=?", (did,))
            aid = uid()
            j.message_id = aid
            db().execute("INSERT INTO messages(id,chat_id,role,content,parent_id,status,created) VALUES(?,?,'assistant','',?,'streaming',?)", (aid, cid, mid, now()))
            title = c["title"]
            if title == "New conversation":
                title = (ms[0]["content"][:55].strip() or "Image conversation")
            db().execute("UPDATE chats SET leaf=?,title=?,updated=? WHERE id=?", (aid, title, now(), cid))
            db().execute("INSERT OR REPLACE INTO model_use VALUES(?,?)", (c["model"], now()))
            db().commit()
            msgs = ([{"role": "system", "content": c["system"]}] if c["system"] else [])
            msgs += [{k: m[k] for k in ("role", "content", "images") if k in m} for m in kept]
            opts = {"temperature": c["temp"], "num_ctx": c["num_ctx"], "num_predict": min(2048, max(256, c["num_ctx"] // 4))}
            j.emit("start", message_id=aid, trimmed=dropped, estimate=est)
            threading.Thread(target=run_chat, args=(j, c, msgs, opts, aid, est, len(ms) == 1), daemon=True).start()
            return jsonify(job=j.id), 202

    def run_chat(j, c, msgs, opts, aid, est, first):
        text, count, prompt, status = "", 0, est, "complete"
        err, code, saved = "", "", now()
        try:
            co, r = wire("/api/chat", {"model": c["model"], "messages": msgs, "options": opts, "stream": True}, j)
            finished = False
            try:
                while not j.stopped:
                    line = r.readline()
                    if not line:
                        break
                    v = json.loads(line)
                    if v.get("error"):
                        raise ValueError(v["error"])
                    s = v.get("message", {}).get("content", "")
                    if s:
                        text += s
                        j.text = text
                        # Checkpoint at most once a second; no browser is needed
                        # for progress to survive a later server interruption.
                        if now() - saved >= 1:
                            with app.app_context():
                                db().execute("UPDATE messages SET content=?,tokens=? WHERE id=?", (text, tokens(text), aid))
                                db().commit()
                            saved = now()
                        j.emit("token", content=s)
                    # Reasoning models may spend time before returning content.
                    if v.get("message", {}).get("thinking"):
                        j.emit("thinking")
                    if v.get("done"):
                        finished = True
                        count = v.get("eval_count", tokens(text))
                        prompt = v.get("prompt_eval_count", est)
                        break
                if not finished and not j.stopped:
                    raise ValueError("Ollama ended the stream before completing the response.")
            finally:
                co.close()
        except Exception as e:
            if not j.stopped:
                status = "error"
                code, err = failure(e)
                app.logger.warning("Generation %s failed (%s): %s", j.id, code, err)
                j.emit("error", error=err, code=code)
        finally:
            if j.stopped:
                status = "stopped"
            # Publish completion and its saved result together. A reconnect
            # must never replay tokens onto an already-complete message.
            with lock:
                with app.app_context():
                    db().execute("UPDATE messages SET content=?,tokens=?,status=?,error=?,error_code=? WHERE id=?", (text, count or tokens(text), status, err, code, aid))
                    db().execute("UPDATE chats SET prompt_tokens=?,used_tokens=?,updated=? WHERE id=?", (prompt, prompt + (count or tokens(text)), now(), c["id"]))
                    db().commit()
                j.emit("done", status=status, prompt_tokens=prompt, eval_count=count)
                j.finish()
        if first and text and status == "complete":
            # A second, short request titles only the first exchange. Manual
            # renames win because the update compares against the initial title.
            try:
                v = oll("/api/chat", {"model": c["model"], "stream": False,
                    "messages": [{"role": "user", "content": "Give this exchange a short title, 3-7 words. Reply only with the title.\nUser: " + msgs[-1]["content"][:800] + "\nAssistant: " + text[:800]}],
                    "options": {"num_predict": 30, "num_ctx": 2048}, "think": False})
                title = v.get("message", {}).get("content", "").strip().strip('"')[:80]
                if title:
                    with app.app_context():
                        db().execute("UPDATE chats SET title=? WHERE id=? AND title=?", (title, c["id"], msgs[-1]["content"][:55].strip() or "Image conversation"))
                        db().commit()
            except Exception:
                pass

    @app.get("/api/jobs/<jid>/events")
    def events(jid):
        j = jobs.get(jid)
        if not j:
            abort(404, "Job expired.")
        def stream():
            i = 0
            try:
                while True:
                    with j.cv:
                        if i >= len(j.ev) and not j.done:
                            j.cv.wait(10)
                        arr = j.ev[i:]
                        i += len(arr)
                        end = j.done
                    if not arr and not end:
                        yield json.dumps({"type": "heartbeat"}) + "\n"
                    for v in arr:
                        yield json.dumps(v) + "\n"
                    if end:
                        break
            finally:
                # Chat workers outlive all readers. Stop is an explicit write;
                # pull readers retain their pause-on-disconnect behavior.
                if not j.done and j.kind == "pull":
                    j.cancel()
        return Response(stream(), mimetype="application/x-ndjson", headers={"X-Accel-Buffering": "no", "Cache-Control": "no-store"})

    @app.post("/api/jobs/<jid>/cancel")
    def cancel(jid):
        j = jobs.get(jid)
        if not j:
            abort(404)
        j.cancel()
        return jsonify(ok=True)

    @app.get("/api/models")
    def models():
        ms = installed()
        use = {r["name"]: r["at"] for r in db().execute("SELECT * FROM model_use")}
        for m in ms:
            m["last_used"] = use.get(m["name"])
        return jsonify(ms)

    @app.get("/api/models/show")
    def show_model():
        return jsonify(check_model(request.args.get("name", "")))

    @app.delete("/api/models")
    def delete_model():
        name = body().get("name")
        with lock:
            if any(j.model == name and not j.done for j in jobs.values()):
                abort(409, "Stop jobs using this model first.")
            check_model(name)
            oll("/api/delete", {"model": name}, "DELETE")
        return jsonify(ok=True)

    def device():
        vm = psutil.virtual_memory()
        d = dict(ram_total_gb=round(vm.total / 1e9, 1), ram_free_gb=round(vm.available / 1e9, 1), cores=psutil.cpu_count(logical=False) or 1, vram_free_gb=0, gpu=None, vram_total_gb=0)
        # Optional tools must never prevent a CPU-only machine from working.
        try:
            s = subprocess.run(["nvidia-smi", "--query-gpu=name,memory.total,memory.free", "--format=csv,noheader,nounits"], capture_output=True, text=True, timeout=3, check=True).stdout.splitlines()[0].split(",")
            d.update(gpu=s[0].strip(), vram_total_gb=round(float(s[1]) * 1024**2 / 1e9, 1), vram_free_gb=round(float(s[2]) * 1024**2 / 1e9, 1))
        except (OSError, subprocess.SubprocessError, ValueError, IndexError):
            try:
                s = subprocess.run(["rocm-smi", "--showmeminfo", "vram", "--json"], capture_output=True, text=True, timeout=3, check=True)
                gpus = json.loads(s.stdout)
                for name, gpu in gpus.items():
                    total = float(gpu.get("VRAM Total Memory (B)", 0))
                    used = float(gpu.get("VRAM Total Used Memory (B)", 0))
                    if total:
                        d.update(gpu="AMD " + name, vram_total_gb=round(total / 1e9, 1), vram_free_gb=round((total - used) / 1e9, 1))
                        break
            except (OSError, subprocess.SubprocessError, ValueError, TypeError, AttributeError):
                pass
        return d

    @app.get("/api/catalog")
    def catalog():
        d = device()
        ms = json.loads((ROOT / "catalog.json").read_text())
        for m in ms:
            m["fit"] = fit(m, d)
        ms.sort(key=lambda m: (m["fit"]["rank"], m["size_gb"]))
        disk = shutil.disk_usage(os.environ.get("OLLAMA_MODELS", str(Path.home() / ".ollama")) if Path(os.environ.get("OLLAMA_MODELS", str(Path.home() / ".ollama"))).exists() else p)
        return jsonify(device=d, models=ms, disk_free_gb=round(disk.free / 1e9, 1))

    @app.post("/api/models/pull")
    def pull():
        b = body()
        ms = json.loads((ROOT / "catalog.json").read_text())
        m = next((m for m in ms if m["name"] == b.get("name")), None)
        if not m:
            abort(400, "Choose a model from the catalog.")
        disk_path = Path(os.environ.get("OLLAMA_MODELS", str(Path.home() / ".ollama")))
        free = shutil.disk_usage(disk_path if disk_path.exists() else p).free
        if free < (m["size_gb"] * 1.15 + 1) * 1e9:
            abort(400, "Not enough disk space. Allow download size plus 15% and 1 GB free.")
        with lock:
            if any(j.kind == "pull" and not j.done for j in jobs.values()):
                abort(409, "Pause the current download first.")
            j = Job("pull", model=m["name"])
            add_job(j)
            threading.Thread(target=run_pull, args=(j,), daemon=True).start()
        return jsonify(job=j.id), 202

    def run_pull(j):
        try:
            c, r = wire("/api/pull", {"model": j.model, "stream": True}, j)
            success = False
            try:
                while not j.stopped:
                    line = r.readline()
                    if not line:
                        break
                    v = json.loads(line)
                    if v.get("error"):
                        raise ValueError(v["error"])
                    j.emit("progress", **v)
                    if v.get("status") == "success":
                        success = True
                if not success and not j.stopped:
                    raise ValueError("Download connection ended early. Resume to retry.")
            finally:
                c.close()
        except Exception as e:
            if not j.stopped:
                j.emit("error", error=str(e) if isinstance(e, ValueError) else "Cannot reach Ollama. Start Ollama and try again.")
        finally:
            j.emit("done", stopped=j.stopped)
            j.finish()

    @app.get("/api/export")
    def export():
        cs = [dict(r) for r in db().execute("SELECT * FROM chats")]
        ms = [dict(r) for r in db().execute("SELECT * FROM messages ORDER BY created")]
        ats = []
        for a in db().execute("SELECT * FROM attachments"):
            v = dict(a)
            v["data"] = base64.b64encode((p / "images" / v.pop("path")).read_bytes()).decode()
            ats.append(v)
        # Passwords and signing keys are deliberately outside the portable file.
        return Response(json.dumps(dict(version=1, chats=cs, messages=ms, attachments=ats)), mimetype="application/json", headers={"Content-Disposition": 'attachment; filename="gaia-chats.json"'})

    @app.post("/api/import")
    def import_chats():
        b = body()
        if b.get("version") != 1 or not all(isinstance(b.get(k), list) for k in ("chats", "messages", "attachments")):
            abort(400, "Choose a Gaia Chat export (version 1).")
        if len(b["messages"]) > 20000 or len(b["chats"]) > 1000:
            abort(400, "This export is too large.")
        # Remap every identifier to make imports additive and prevent references
        # to existing private records. Validate completely before committing.
        cm, mm = {}, {}
        for a in b["chats"]:
            if a["id"] in cm:
                abort(400, "Duplicate chat id.")
            cm[a["id"]] = uid()
        for a in b["messages"]:
            if a["id"] in mm or a["chat_id"] not in cm or a["role"] not in ("user", "assistant"):
                abort(400, "Invalid message record.")
            mm[a["id"]] = uid()
        byid = {a["id"]: a for a in b["messages"]}
        for a in b["messages"]:
            seen, cur = set(), a
            while cur.get("parent_id"):
                par = cur["parent_id"]
                if par in seen or par not in byid or byid[par]["chat_id"] != a["chat_id"]:
                    abort(400, "Invalid branch references.")
                seen.add(par)
                cur = byid[par]
        pics = []
        for a in b["attachments"]:
            if a["msg_id"] not in mm:
                abort(400, "Invalid attachment reference.")
            pics.append((a, image(a["data"]), uid()))
        paths = []
        try:
            with db():
                db().execute("PRAGMA defer_foreign_keys=ON")
                for a in b["chats"]:
                    ctx = max(1024, min(131072, int(a.get("num_ctx", 8192))))
                    if a.get("leaf") and (a["leaf"] not in mm or byid[a["leaf"]]["chat_id"] != a["id"]):
                        raise ValueError("Invalid chat branch.")
                    db().execute("INSERT INTO chats(id,title,model,system,temp,num_ctx,leaf,created,updated) VALUES(?,?,?,?,?,?,?,?,?)", (cm[a["id"]], str(a["title"])[:120], str(a.get("model", ""))[:200], str(a.get("system", ""))[:32000], max(0, min(2, float(a.get("temp", .7)))), ctx, mm.get(a.get("leaf")), now(), now()))
                for a in b["messages"]:
                    txt = str(a["content"])[:200000]
                    status = a.get("status", "complete")
                    status = status if status in ("complete", "stopped", "error") else "stopped"
                    db().execute("INSERT INTO messages(id,chat_id,role,content,tokens,parent_id,status,error,error_code,created) VALUES(?,?,?,?,?,?,?,?,?,?)", (mm[a["id"]], cm[a["chat_id"]], a["role"], txt, tokens(txt), mm.get(a.get("parent_id")), status, str(a.get("error", ""))[:1200], str(a.get("error_code", ""))[:80], now()))
                for a, bs, aid in pics:
                    fn = aid + ".jpg"
                    path = p / "images" / fn
                    path.write_bytes(bs)
                    paths.append(path)
                    db().execute("INSERT INTO attachments VALUES(?,?,?,?,?)", (aid, mm[a["msg_id"]], str(a["name"])[:200], fn, "image/jpeg"))
        except (KeyError, TypeError, sqlite3.Error) as e:
            for path in paths:
                path.unlink(missing_ok=True)
            raise ValueError("Invalid export; no chats were imported.") from e
        return jsonify(imported=len(cm))

    @app.get("/", defaults={"path": ""})
    @app.get("/<path:path>")
    def index(path):
        if path.startswith("api/"):
            abort(404)
        dist = ROOT / "dist"
        if path and (dist / path).is_file():
            return send_from_directory(dist, path)
        if not (dist / "index.html").exists():
            return "Build the frontend first: npm install && npm run build", 503
        return send_from_directory(dist, "index.html")

    return app


if __name__ == "__main__":
    from waitress import serve
    serve(create_app(), host=os.environ.get("GAIA_HOST", "127.0.0.1"), port=int(os.environ.get("GAIA_PORT", "8080")), threads=12, channel_timeout=300)
