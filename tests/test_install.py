"""Installer safety and network behavior without real model downloads."""
import json
from pathlib import Path
import socket
import sqlite3
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from types import SimpleNamespace
from urllib.error import URLError

import pytest
from werkzeug.security import check_password_hash

import install as setup


@pytest.fixture
def daemon():
    state = dict(models=[], calls=[], events=[{"status": "pulling", "total": 100, "completed": 50}, {"status": "success"}])

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def reply(self, data):
            self.send_response(200)
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            state["calls"].append(self.path)
            self.reply(json.dumps({"models": state["models"]}).encode())

        def do_POST(self):
            b = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            state["calls"].append((self.path, b))
            if any(e.get("status") == "success" for e in state["events"]):
                state["models"].append({"name": b["model"]})
            self.reply(b"\n".join(json.dumps(e).encode() for e in state["events"]) + b"\n")

    srv = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield "http://127.0.0.1:" + str(srv.server_port), state
    srv.shutdown()
    srv.server_close()


@pytest.fixture(autouse=True)
def capacity(monkeypatch):
    import psutil
    monkeypatch.setattr(psutil, "virtual_memory", lambda: SimpleNamespace(available=8e9))


def test_fresh_password_and_rerun_preserve_auth_and_data(tmp_path, monkeypatch):
    import auth
    monkeypatch.setenv("GAIA_DATA", str(tmp_path))
    monkeypatch.setattr(sys, "stdin", SimpleNamespace(isatty=lambda: True))
    monkeypatch.setattr(auth.getpass, "getpass", lambda _: "local-test-password")
    setup.configure()
    key = (tmp_path / "session.key").read_bytes()
    with sqlite3.connect(tmp_path / "gaia.db") as db:
        before = dict(db.execute("SELECT key,value FROM settings"))
        assert check_password_hash(before["password"], "local-test-password")
        db.execute("INSERT INTO chats(id,title,created,updated) VALUES('saved','Keep this',0,0)")
    monkeypatch.setattr(auth, "set_password", lambda: pytest.fail("Password reset on rerun"))
    setup.configure()
    with sqlite3.connect(tmp_path / "gaia.db") as db:
        assert before == dict(db.execute("SELECT key,value FROM settings"))
        assert db.execute("SELECT title FROM chats WHERE id='saved'").fetchone()[0] == "Keep this"
    assert (tmp_path / "session.key").read_bytes() == key


def test_no_unattended_default_password(tmp_path, monkeypatch):
    monkeypatch.setenv("GAIA_DATA", str(tmp_path))
    monkeypatch.setattr(sys, "stdin", SimpleNamespace(isatty=lambda: False))
    with pytest.raises(RuntimeError, match="interactive terminal"):
        setup.configure()
    with sqlite3.connect(tmp_path / "gaia.db") as db:
        assert not db.execute("SELECT value FROM settings WHERE key='password'").fetchone()


def test_occupied_port_fails_before_bootstrap(monkeypatch):
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        s.listen()
        monkeypatch.setenv("GAIA_PORT", str(s.getsockname()[1]))
        monkeypatch.setattr(sys, "argv", ["install.py"])
        monkeypatch.setattr(setup, "bootstrap", lambda _: pytest.fail("Installed dependencies on occupied port"))
        with pytest.raises(RuntimeError, match="existing Gaia Chat service"):
            setup.main()


@pytest.mark.skipif(sys.platform == "win32", reason="POSIX TCP reuse semantics")
def test_immediate_rerun_allows_time_wait(monkeypatch):
    srv = socket.socket()
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind(("127.0.0.1", 0))
    port = srv.getsockname()[1]
    srv.listen()
    client = socket.create_connection(("127.0.0.1", port))
    conn, _ = srv.accept()
    conn.close()
    client.close()
    srv.close()
    monkeypatch.setenv("GAIA_HOST", "127.0.0.1")
    monkeypatch.setenv("GAIA_PORT", str(port))
    setup.check_port()


@pytest.mark.parametrize("name", [".venv", "venv"])
def test_reuses_explicit_environment_python(tmp_path, monkeypatch, name):
    py = setup.env_python(tmp_path / name)
    py.parent.mkdir(parents=True)
    py.touch()
    calls = []
    monkeypatch.setattr(setup, "ROOT", tmp_path)
    monkeypatch.setattr(sys, "argv", ["install.py", "--skip-ollama"])
    monkeypatch.setattr(subprocess, "run", lambda cmd, **kw: calls.append(cmd) or SimpleNamespace(returncode=0))
    monkeypatch.setattr(subprocess, "call", lambda cmd, **kw: calls.append(cmd) or 0)
    assert setup.bootstrap(SimpleNamespace(venv=None)) == 0
    assert [str(py), "-m", "pip", "install"] == calls[-2][:4]
    assert calls[-1][0] == str(py)
    assert "--prepared" in calls[-1] and "--skip-ollama" in calls[-1]


def test_existing_daemon_is_reused_without_process(monkeypatch, daemon):
    base, _ = daemon
    monkeypatch.setattr(subprocess, "Popen", lambda *a, **kw: pytest.fail("Started another daemon"))
    assert setup.ensure_ollama(base) is None


def test_environment_without_pip_or_ensurepip_bootstraps_in_venv(tmp_path, monkeypatch):
    import io
    calls = []
    py = setup.env_python(tmp_path / ".venv")
    monkeypatch.setattr(setup, "ROOT", tmp_path)
    monkeypatch.setattr(sys, "argv", ["install.py"])
    def run(cmd, **kw):
        calls.append(cmd)
        return SimpleNamespace(returncode=int("--version" in cmd or "ensurepip" in cmd))
    monkeypatch.setattr(subprocess, "run", run)
    monkeypatch.setattr(subprocess, "call", lambda *a, **kw: 0)
    monkeypatch.setattr(setup, "urlopen", lambda url, **kw: io.BytesIO(b"# test bootstrap only"))
    assert setup.bootstrap(SimpleNamespace(venv=None)) == 0
    assert calls[0] == [sys.executable, "-m", "venv", "--without-pip", str(tmp_path / ".venv")]
    bootstrap = next(c for c in calls if c[-1].endswith("get-pip.py"))
    assert bootstrap[0] == str(py)
    assert calls[-1][:4] == [str(py), "-m", "pip", "install"]


def test_system_python_is_rejected_as_venv(tmp_path, monkeypatch):
    py = setup.env_python(tmp_path)
    py.parent.mkdir(parents=True)
    py.touch()
    monkeypatch.setattr(subprocess, "run", lambda *a, **kw: SimpleNamespace(returncode=1))
    with pytest.raises(RuntimeError, match="virtual environment"):
        setup.bootstrap(SimpleNamespace(venv=str(tmp_path)))


def test_started_daemon_is_loopback_only_and_owned(tmp_path, monkeypatch):
    calls = []
    child = object()
    count = iter([False, True])
    def tags(_):
        if not next(count):
            raise URLError("offline")
        return []
    monkeypatch.setattr(setup, "ROOT", tmp_path)
    monkeypatch.setattr(setup, "tags", tags)
    monkeypatch.setattr(setup.shutil, "which", lambda _: "/test/ollama")
    monkeypatch.setattr(subprocess, "Popen", lambda cmd, **kw: calls.append((cmd, kw["env"])) or child)
    assert setup.ensure_ollama("http://127.0.0.1:11434") is child
    assert calls[0][0] == ["/test/ollama", "serve"]
    assert calls[0][1]["OLLAMA_HOST"] == "127.0.0.1:11434"


def test_failed_daemon_start_is_cleaned_up(tmp_path, monkeypatch):
    child = SimpleNamespace(poll=lambda: 1)
    stopped = []
    monkeypatch.setattr(setup, "ROOT", tmp_path)
    monkeypatch.setattr(setup, "tags", lambda _: (_ for _ in ()).throw(URLError("offline")))
    monkeypatch.setattr(setup.shutil, "which", lambda _: "/test/ollama")
    monkeypatch.setattr(subprocess, "Popen", lambda *a, **kw: child)
    monkeypatch.setattr(setup, "stop", lambda p: stopped.append(p))
    with pytest.raises(RuntimeError, match="did not become ready"):
        setup.ensure_ollama("http://127.0.0.1:11434")
    assert stopped == [child]


def test_existing_local_model_avoids_download(daemon):
    base, state = daemon
    state["models"] = [{"name": "local:3b"}]
    setup.prepare_model(base, None)
    assert not any(isinstance(c, tuple) for c in state["calls"])


def test_empty_or_cloud_only_install_pulls_starter_and_rerun_reuses(daemon):
    base, state = daemon
    state["models"] = [{"name": "remote:cloud", "remote_host": "example.invalid"}]
    setup.prepare_model(base, None)
    setup.prepare_model(base, None)
    pulls = [c for c in state["calls"] if isinstance(c, tuple)]
    assert pulls == [("/api/pull", {"model": setup.STARTER, "stream": True})]


def test_explicit_model_installed_even_when_another_exists(daemon):
    base, state = daemon
    state["models"] = [{"name": "local:3b"}]
    setup.prepare_model(base, "llama3.2:3b")
    assert ("/api/pull", {"model": "llama3.2:3b", "stream": True}) in state["calls"]


@pytest.mark.parametrize("events,match", [([{"error": "disk full"}], "disk full"), ([{"status": "pulling"}], "before success")])
def test_pull_errors_are_failures(daemon, events, match):
    base, state = daemon
    state["events"] = events
    with pytest.raises(RuntimeError, match=match):
        setup.prepare_model(base, None)


def test_low_ram_stops_before_download(daemon, monkeypatch):
    import psutil
    base, state = daemon
    monkeypatch.setattr(psutil, "virtual_memory", lambda: SimpleNamespace(available=500e6))
    with pytest.raises(RuntimeError, match="free RAM"):
        setup.prepare_model(base, None)
    assert not any(isinstance(c, tuple) for c in state["calls"])


def test_disk_preflight_uses_configured_store(daemon, tmp_path, monkeypatch):
    base, state = daemon
    monkeypatch.setenv("OLLAMA_MODELS", str(tmp_path))
    monkeypatch.setattr(setup.shutil, "disk_usage", lambda _: SimpleNamespace(free=100))
    with pytest.raises(RuntimeError, match="space"):
        setup.prepare_model(base, None)
    assert not any(isinstance(c, tuple) for c in state["calls"])


def test_unavailable_custom_ollama_does_not_install_or_spawn(monkeypatch):
    monkeypatch.setattr(setup, "tags", lambda _: (_ for _ in ()).throw(URLError("offline")))
    monkeypatch.setattr(subprocess, "Popen", lambda *a, **kw: pytest.fail("Started custom daemon"))
    with pytest.raises(RuntimeError, match="Configured OLLAMA_URL"):
        setup.ensure_ollama("http://custom.invalid:11434")


def test_owned_ollama_cleaned_up_on_failed_model_setup(monkeypatch):
    child = object()
    stopped = []
    monkeypatch.setattr(sys, "argv", ["install.py", "--prepared", "--no-start"])
    monkeypatch.setattr(setup, "configure", lambda: None)
    monkeypatch.setattr(setup, "ensure_ollama", lambda _: child)
    monkeypatch.setattr(setup, "prepare_model", lambda *a: (_ for _ in ()).throw(RuntimeError("broken pull")))
    monkeypatch.setattr(setup, "stop", lambda p: stopped.append(p))
    with pytest.raises(RuntimeError, match="broken pull"):
        setup.main()
    assert stopped == [child]


def test_skip_ollama_no_start_makes_no_daemon_requests(monkeypatch):
    monkeypatch.setattr(sys, "argv", ["install.py", "--prepared", "--skip-ollama", "--no-start"])
    monkeypatch.setattr(setup, "configure", lambda: None)
    monkeypatch.setattr(setup, "ensure_ollama", lambda _: pytest.fail("Ollama checked despite skip"))
    monkeypatch.setattr(setup, "launch", lambda: pytest.fail("Launched despite no-start"))
    assert setup.main() == 0


def test_server_exit_is_not_reported_ready(monkeypatch, capsys):
    child = SimpleNamespace(poll=lambda: 1)
    monkeypatch.setattr(subprocess, "Popen", lambda *a, **kw: child)
    monkeypatch.setattr(setup, "stop", lambda _: None)
    with pytest.raises(RuntimeError, match="exited during startup"):
        setup.launch()
    assert "Gaia Chat is ready" not in capsys.readouterr().out
