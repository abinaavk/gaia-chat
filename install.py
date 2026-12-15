"""One command prepares Gaia Chat and runs its production server; only stdlib here."""
import argparse
import json
import os
from pathlib import Path
import shutil
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
from urllib.error import URLError
from urllib.parse import urlsplit
from urllib.request import Request, ProxyHandler, build_opener, urlopen

ROOT = Path(__file__).resolve().parent
STARTER = "qwen2.5:0.5b"


def say(s):
    print(s, flush=True)


def env_python(p):
    return p / ("Scripts/python.exe" if os.name == "nt" else "bin/python")


def bootstrap(args):
    # Use an explicit interpreter throughout: shell activation and the current
    # directory must never decide which app or dependency environment is used.
    if args.venv:
        p = Path(args.venv).expanduser().resolve()
    else:
        p = next((ROOT / n for n in (".venv", "venv") if env_python(ROOT / n).exists()), ROOT / ".venv")
    py = env_python(p)
    if not py.exists():
        say("Creating Python environment: " + str(p))
        # Some distribution Pythons omit ensurepip while still supplying venv.
        # Create isolation first; bootstrap pip inside it without touching the
        # system interpreter or requiring an operating-system package install.
        r = subprocess.run([sys.executable, "-m", "venv", "--without-pip", str(p)])
        if r.returncode:
            raise RuntimeError("Cannot create the environment. On Debian/Ubuntu install python3-venv, then rerun this command.")
    check = "import sys; sys.exit(0 if sys.prefix != sys.base_prefix and sys.version_info >= (3, 11) else 1)"
    if subprocess.run([str(py), "-c", check]).returncode:
        raise RuntimeError("The selected path must contain a Python 3.11+ virtual environment. Choose another path with --venv.")
    if subprocess.run([str(py), "-m", "pip", "--version"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode:
        if subprocess.run([str(py), "-m", "ensurepip", "--upgrade"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode:
            say("Preparing pip inside the virtual environment using PyPA's official bootstrap.")
            with tempfile.TemporaryDirectory(prefix="gaia-pip-") as d:
                script = Path(d) / "get-pip.py"
                with urlopen("https://bootstrap.pypa.io/get-pip.py", timeout=60) as r:
                    script.write_bytes(r.read())
                subprocess.run([str(py), str(script)], check=True)
    say("Installing Gaia Chat dependencies in " + str(p))
    subprocess.run([str(py), "-m", "pip", "install", "-r", str(ROOT / "requirements.txt")], check=True)
    return subprocess.call([str(py), str(ROOT / "install.py"), "--prepared"] + sys.argv[1:], cwd=ROOT)


def target():
    host = os.environ.get("GAIA_HOST", "127.0.0.1")
    port = int(os.environ.get("GAIA_PORT", "8080"))
    if not 1 <= port <= 65535:
        raise RuntimeError("GAIA_PORT must be between 1 and 65535.")
    return host, port


def check_port():
    host, port = target()
    # A running service must not be mistaken for this launch's successful HTTP
    # check. Do this before password setup or installing dependencies.
    try:
        for fam, typ, proto, _, addr in socket.getaddrinfo(host, port, type=socket.SOCK_STREAM):
            with socket.socket(fam, typ, proto) as s:
                # A just-stopped server leaves TCP TIME_WAIT sockets. Match the
                # server's POSIX reuse behavior so an immediate rerun succeeds.
                # Windows REUSEADDR can steal a live bind; request exclusivity.
                if os.name == "nt":
                    s.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
                else:
                    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                s.bind(addr)
    except OSError as e:
        raise RuntimeError("Cannot use Gaia Chat port " + str(port) + ". Stop the existing Gaia Chat service first, or choose another GAIA_PORT. " + str(e)) from e


def configure():
    from app import create_app
    from auth import set_password
    app = create_app()
    with sqlite3.connect(app.config["DB"]) as db:
        row = db.execute("SELECT value FROM settings WHERE key='password'").fetchone()
    say("Gaia Chat data: " + str(app.config["DATA"].resolve()))
    if row and row[0]:
        say("Keeping your existing password and conversations.")
        return
    # Passwords have no command-line or environment option: those leak through
    # shell history, process lists, and deployment logs. Only a hidden prompt.
    if not sys.stdin.isatty():
        raise RuntimeError("First setup needs an interactive terminal for your password. Rerun python3 install.py there.")
    set_password()


def request(base, path, body=None):
    bs = None if body is None else json.dumps(body).encode()
    return Request(base.rstrip("/") + path, data=bs, headers={"Content-Type": "application/json"})


def tags(base):
    # Local daemons must not depend on HTTP_PROXY/HTTPS_PROXY settings.
    with build_opener(ProxyHandler({})).open(request(base, "/api/tags"), timeout=3) as r:
        b = json.load(r)
    if not isinstance(b, dict) or not isinstance(b.get("models"), list):
        raise RuntimeError("Ollama returned an invalid model list.")
    return b["models"]


def stop(p):
    # Only children we started belong to us. Never stop an existing Ollama app,
    # system service, or another Gaia Chat instance as part of installer cleanup.
    if p and p.poll() is None:
        p.terminate()
        try:
            p.wait(timeout=5)
        except subprocess.TimeoutExpired:
            p.kill()
            p.wait()


def ensure_ollama(base):
    try:
        tags(base)
        say("Ollama is ready; reusing it.")
        return None
    except (OSError, URLError):
        pass
    u = urlsplit(base)
    if u.scheme != "http" or u.hostname not in ("localhost", "127.0.0.1") or u.port not in (None, 11434) or u.path not in ("", "/"):
        raise RuntimeError("Configured OLLAMA_URL is unavailable. Start that Ollama server, then rerun; Gaia Chat will not change its configuration.")
    cli = shutil.which("ollama")
    if not cli:
        if not sys.platform.startswith("linux"):
            raise RuntimeError("Install Ollama from https://ollama.com/download, then rerun this command. On macOS/Windows this is a one-time prerequisite.")
        say("Installing Ollama with its official Linux installer (may request sudo).")
        # Download to a file so transfer failure cannot execute a partial script.
        with tempfile.TemporaryDirectory(prefix="gaia-ollama-") as d:
            script = Path(d) / "install.sh"
            with urlopen("https://ollama.com/install.sh", timeout=60) as r:
                script.write_bytes(r.read())
            subprocess.run(["sh", str(script)], check=True)
        cli = shutil.which("ollama")
        if not cli:
            raise RuntimeError("Ollama was installed but is not on PATH. Reopen your terminal and rerun.")
        # The official installer may already have started the system service.
        try:
            tags(base)
            return None
        except (OSError, URLError):
            pass
    say("Starting local Ollama; logs: " + str(ROOT / "ollama-setup.log"))
    ev = dict(os.environ, OLLAMA_HOST="127.0.0.1:11434")
    with (ROOT / "ollama-setup.log").open("a") as log:
        p = subprocess.Popen([cli, "serve"], env=ev, stdout=log, stderr=log)
    try:
        end = time.monotonic() + 30
        while time.monotonic() < end:
            try:
                tags(base)
                return p
            except (OSError, URLError):
                if p.poll() is not None:
                    break
                time.sleep(.5)
        raise RuntimeError("Ollama did not become ready. Check ollama-setup.log, then rerun.")
    except BaseException:
        stop(p)
        raise


def prepare_model(base, model):
    ms = tags(base)
    local = [m for m in ms if not m.get("remote_host") and not m.get("remote_model") and not m.get("name", "").endswith(":cloud")]
    if not model and local:
        say("Keeping installed local models; no model download needed.")
        return
    name = model or STARTER
    if any(m.get("name") == name or m.get("model") == name for m in local):
        say("Model already installed: " + name)
        return
    cat = json.loads((ROOT / "catalog.json").read_text())
    entry = next((m for m in cat if m["name"] == name), None)
    if entry:
        import psutil
        need = float(entry["min_ram_gb"])
        free = psutil.virtual_memory().available / 1e9
        if free < need:
            raise RuntimeError("Model needs about " + str(need) + " GB free RAM; only {:.1f} GB available. Close other apps or use --skip-ollama and choose a smaller model later.".format(free))
    # Only check a known storage path; system Ollama can store weights as another
    # user. The daemon's own disk-full error remains authoritative in that case.
    path = Path(os.environ["OLLAMA_MODELS"]).expanduser() if os.environ.get("OLLAMA_MODELS") else None
    if path and path.exists() and entry:
        need = (float(entry["size_gb"]) * 1.15 + 1) * 1e9
        if shutil.disk_usage(path).free < need:
            raise RuntimeError("Not enough space in OLLAMA_MODELS. Free space and rerun.")
    say("Downloading " + name + ". The default starter is about 398 MB. Ctrl+C pauses; rerun to resume.")
    ok, last = False, None
    with build_opener(ProxyHandler({})).open(request(base, "/api/pull", {"model": name, "stream": True}), timeout=300) as r:
        for line in r:
            if not line.strip():
                continue
            b = json.loads(line)
            if b.get("error"):
                raise RuntimeError("Ollama download failed: " + str(b["error"]))
            status = b.get("status", "Downloading")
            if b.get("total"):
                status += " {}%".format(int(100 * b.get("completed", 0) / b["total"]))
            if status != last:
                say(status)
                last = status
            ok = ok or b.get("status") == "success"
    if not ok:
        raise RuntimeError("Model download ended before success. Rerun to resume.")
    if not any(m.get("name") == name or m.get("model") == name for m in tags(base)):
        raise RuntimeError("Ollama did not list the downloaded model. Check Ollama and rerun.")


def launch():
    host, port = target()
    # A wildcard is a bind address, not a browser destination.
    addr = "127.0.0.1" if host in ("0.0.0.0", "") else "::1" if host == "::" else host
    if ":" in addr:
        addr = "[" + addr + "]"
    url = "http://" + addr + ":" + str(port)
    p = subprocess.Popen([sys.executable, str(ROOT / "app.py")], cwd=ROOT)
    try:
        end = time.monotonic() + 30
        while time.monotonic() < end:
            if p.poll() is not None:
                raise RuntimeError("Gaia Chat exited during startup; see the error above.")
            try:
                with build_opener(ProxyHandler({})).open(url + "/api/session", timeout=2) as r:
                    if json.load(r).get("configured"):
                        say("Gaia Chat is ready: " + url + "\nSign in with your password and select a model. Stop with Ctrl+C.")
                        return p.wait()
            except (OSError, URLError, ValueError):
                pass
            time.sleep(.25)
        raise RuntimeError("Gaia Chat did not pass its HTTP readiness check within 30 seconds.")
    finally:
        stop(p)


def main():
    ap = argparse.ArgumentParser(description="Install dependencies, configure Gaia Chat, prepare Ollama, and run. Rerunning keeps your data and password.")
    ap.add_argument("--venv", help="Existing or new virtual environment path; otherwise reuse .venv or venv")
    ap.add_argument("--model", help="Install this Ollama model; default keeps local models or installs " + STARTER)
    ap.add_argument("--skip-ollama", action="store_true", help="Skip all Ollama installation/checks/downloads (configure models later)")
    ap.add_argument("--no-start", action="store_true", help="Prepare setup without starting Gaia Chat")
    ap.add_argument("--prepared", action="store_true", help=argparse.SUPPRESS)
    args = ap.parse_args()
    if sys.version_info < (3, 11):
        raise RuntimeError("Python 3.11 or newer is required.")
    if args.model and args.skip_ollama:
        ap.error("--model cannot be combined with --skip-ollama")
    if not (ROOT / "dist/index.html").is_file():
        raise RuntimeError("Built frontend missing. Download the complete repository including dist/, or run npm ci and npm run build.")
    if not args.no_start:
        check_port()
    if not args.prepared:
        return bootstrap(args)
    configure()
    p = None
    try:
        if not args.skip_ollama:
            base = os.environ.get("OLLAMA_URL", "http://127.0.0.1:11434")
            p = ensure_ollama(base)
            prepare_model(base, args.model)
        else:
            say("Ollama setup skipped; use Model library after starting Ollama.")
        if args.no_start:
            say("Setup complete. Run this command again to start Gaia Chat.")
            return 0
        return launch()
    finally:
        stop(p)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        say("\nStopped. Your data is saved; rerun the same command to continue.")
        sys.exit(130)
    except (RuntimeError, OSError, ValueError, URLError, subprocess.CalledProcessError) as e:
        say("Setup stopped: " + str(e))
        sys.exit(1)
