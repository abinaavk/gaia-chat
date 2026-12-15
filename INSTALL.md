# Install and run Gaia Chat

## One command after downloading

Use Python 3.11 or newer. On macOS/Windows, first install [Ollama](https://ollama.com/download). On Linux, the setup command can install Ollama using its [official Linux installer](https://docs.ollama.com/linux); this can request sudo and installs a system service where supported. Run Gaia Chat as your ordinary user, from a writable checkout.

```sh
git clone https://github.com/abinaavk/gaia-chat.git
cd gaia-chat
python3 install.py
```

Windows: use `py -3 install.py`. Git is optional if you download and extract the GitHub ZIP instead. The command works from any current directory when you give the full path to `install.py`; it always uses the checkout containing that script.

Setup performs these steps:

1. Checks Python, bundled frontend, and the configured Gaia Chat port. An occupied port stops setup before it changes credentials or installs dependencies.
2. Reuses `.venv` or `venv`, or creates `.venv`, then installs `requirements.txt` with that environment's Python. If pip is absent, it tries `ensurepip`, then [PyPA's official bootstrap](https://pip.pypa.io/en/stable/installation/#get-pip-py) inside the virtual environment. No shell activation, global pip install, Node, or Gunicorn is needed.
3. Creates Gaia Chat's data directory and schema. It asks for a password twice, with input hidden, only if that data directory has no configured password. Use at least 12 characters. An existing password, session key, and conversations are retained.
4. Checks the configured Ollama server. If the default local server is offline, it starts `ollama serve`; on Linux it first installs Ollama if missing. Existing running apps/services are reused. An unavailable custom `OLLAMA_URL` needs its own server started; setup does not change it.
5. Keeps installed local models. If there are none, downloads [Qwen 2.5 0.5B](https://ollama.com/library/qwen2.5:0.5b), roughly 398 MB. The catalog's free RAM estimate is checked before download. If `OLLAMA_MODELS` points to an existing local directory, its free space is checked too; the daemon handles disk errors on other storage paths. Download progress appears in the terminal.
6. Launches production Waitress and checks `/api/session` for up to 30 seconds. Only a configured HTTP response produces **Gaia Chat is ready**. Startup errors remain visible in the terminal.

Open **http://127.0.0.1:8080**, sign in, choose your installed model, and send a message. Ctrl+C stops Gaia Chat and any temporary Ollama child started by this command. Existing Ollama system services or desktop apps stay running. Start Gaia Chat again with the same command; installation checks repeat, while the password and installed model are reused. Closing this terminal stops the foreground session; use a service for unattended operation.

Internet is needed for initial package, Ollama, and model downloads. Models can require several GB of memory and storage beyond the starter download. The starter is text-only and less capable than larger models; Model library offers alternatives with estimated device fit. There is no default password or automated password reset.

## Setup options

| Command | Effect |
| --- | --- |
| `python3 install.py` | Install/check everything and run Gaia Chat |
| `python3 install.py --venv venv` | Use an existing `venv` explicitly (also accepts an absolute path) |
| `python3 install.py --model llama3.2:3b` | Ensure this model is installed even when other models exist |
| `python3 install.py --skip-ollama` | Skip Ollama installation, startup, and downloads; start Gaia Chat for later model setup |
| `python3 install.py --no-start` | Complete setup without starting Gaia Chat; any temporary Ollama child is stopped afterward |
| `python3 install.py --help` | Show options |

Options can be combined except `--model` with `--skip-ollama`. Custom models outside `catalog.json` have no installer capacity estimate; check their requirements yourself. `GAIA_HOST`, `GAIA_PORT`, `GAIA_DATA`, `OLLAMA_URL`, and `OLLAMA_MODELS` retain the [README configuration](README.md#configuration) meanings. Set environment variables before invoking setup; it does not read or source `.env` / `.ats.env` files.

First password setup requires an interactive terminal. Setup intentionally has no password command-line flag or environment variable. For an automated deployment, first configure the password interactively using the same `GAIA_DATA`, then use `--no-start` or a service. An interrupted download resumes using Ollama's cached layers when you rerun the command. A failed download returns a nonzero exit status instead of claiming setup succeeded.

## Existing installations and chat.service

Keep your current data directory and password. Before changing a running install, stop the service and back up its data. Read the existing unit to find its Python path and `GAIA_DATA`; do not paste environment files into a public issue. Setup inherits the current terminal environment, **not** systemd's environment files. If a service has a custom `GAIA_DATA`, export that exact value first. The default is `data/` beside `app.py`; choosing another directory creates a separate installation.

For the existing `/opt/api/chat` checkout and `venv` environment:

```sh
cd /opt/api/chat
python3 install.py --venv venv --no-start
```

Run this only after setting the same `GAIA_DATA` as the service. `--no-start` prepares dependencies, password if missing, and models without competing with the service's web port. It does not rewrite, stop, or restart `chat.service`. An existing Ollama daemon must stay available for the background Gaia Chat service.

The simplest service command uses the built-in Waitress server:

```ini
[Service]
WorkingDirectory=/opt/api/chat
ExecStart=
ExecStart=/opt/api/chat/venv/bin/python /opt/api/chat/app.py
```

Save this as `/etc/systemd/system/chat.service.d/gaia.conf`. Create its directory with `sudo mkdir -p /etc/systemd/system/chat.service.d`, then open the file with `sudoedit /etc/systemd/system/chat.service.d/gaia.conf`. Replace the previous contents of this Gaia Chat-specific drop-in. Keep the unit's existing `User`, `Group`, environment files, and writable data paths. The service user must be able to write the actual `GAIA_DATA` directory, including SQLite sidecar files and images. Gaia Chat does not require root. ATS's own files and privilege checks belong to ATS and should remain intact.

After saving the drop-in:

```sh
sudo systemctl daemon-reload
sudo systemctl reset-failed chat.service
sudo systemctl restart chat.service
```

Verify readiness with a retry, since an immediate systemd `active` state can precede the HTTP listener:

```sh
curl -fsS --noproxy '*' --retry 10 --retry-connrefused --retry-delay 1 --retry-max-time 30 --connect-timeout 2 --max-time 5 -o /dev/null -w 'HTTP %{http_code}\n' http://127.0.0.1:8080/api/session
```

Expect `HTTP 200`. Then verify login with the existing password and a real model conversation. If HTTP fails, inspect `sudo journalctl -u chat.service -b -n 80 --no-pager` and your configured error log. Check the effective command with `systemctl show chat.service --no-pager -p ExecStart -p DropInPaths`. An ATS deployment can regenerate its main unit; keep Gaia Chat's command in a drop-in and recheck after redeployment.

You can retain Gunicorn instead; see [the single-worker factory command](#server-startup-and-existing-gunicorn-services). Do not use `app:app`, multiple workers, or the default Gunicorn control socket on a read-only home. Never point the service at `~/ats/app.py`: Gaia Chat's `app.py`, `auth.py`, and `core.py` must resolve from the Gaia Chat checkout.

## Access from another computer

Gaia Chat and Ollama bind to localhost by default. On the computer with your browser, use an SSH tunnel to the server:

```sh
ssh -N -L 18080:127.0.0.1:8080 abi@abi-pi
```

Open **http://127.0.0.1:18080** on that computer. SSH access must already work. For phones, use the [private HTTPS reverse proxy](#nginx-https-proxy). Keep Ollama's port 11434 private.

## Updates and backups

Stop Gaia Chat and back up the entire current `GAIA_DATA` directory, including images, database, password hash, and session key. JSON export is useful for portable conversations but excludes credentials and appearance settings.

For a foreground install without local source edits:

```sh
git pull --ff-only
python3 install.py
```

For an existing service, retain its environment/data settings and use its Python environment:

```sh
cd /opt/api/chat
git pull --ff-only
python3 install.py --venv venv --no-start
sudo systemctl restart chat.service
```

Stop the service and export its exact `GAIA_DATA` before that block. Verify HTTP readiness, login, and a short conversation afterward. The committed frontend matches the source; Node is needed only if you change frontend files and rebuild. Schema compatibility across future releases is not guaranteed; keep the backup.

## Recovery and manual setup

- **Python missing:** install Python 3.11+ and reopen your terminal. On Windows use `py -3`.
- **Missing ensurepip / venv:** missing `ensurepip` is handled automatically with PyPA's pip bootstrap (internet required). If the `venv` module itself is absent, on Debian/Ubuntu install `python3-venv`, then rerun setup. Use a Python distribution with venv support on other systems.
- **Dependency installation fails:** fix the displayed network, disk, or permission error, then rerun. Do not use global `sudo pip`.
- **Ollama fails to start:** inspect `ollama-setup.log` in the checkout. Start the app/service manually, verify `ollama list`, then rerun. `--skip-ollama` allows starting Gaia Chat while you resolve the daemon.
- **Port already used:** stop the existing Gaia Chat service before a foreground launch, or use a different `GAIA_PORT`. Setup never kills an existing service.
- **No hidden password prompt:** run first setup in an interactive terminal. A service with an existing password should use its original data path.
- **Download or RAM failure:** rerun after resolving the error, or use `--skip-ollama` and choose a model from the library later. Cached partial weights remain managed by Ollama.
- **Forgot password:** stop Gaia Chat, keep its `GAIA_DATA`, and use the environment's Python to run `auth.py set-password`. Resetting invalidates old sessions.

For manual setup, start Ollama and install a model, then run these from the Gaia Chat checkout:

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python auth.py set-password
.venv/bin/python app.py
```

Windows: use `py -3 -m venv .venv` and `.venv\Scripts\python.exe` for the remaining commands. Set a password only on a fresh install or when intentionally resetting it. Existing environments can run `app.py` directly after setup, including for offline restarts; `install.py` checks requirements through pip on each invocation.


## Responses while the site is closed

Generation runs inside the Gaia Chat server. Closing a tab or the installed PWA,
reloading, signing out, and browser connection failures leave a chat response
running. Return to Gaia Chat to discover and reconnect to a running response, or open
the saved conversation to read a completed one. Use **Stop** to cancel it.
Failure cards retain the reason and any saved partial text, with a retry action.

Keep Gaia Chat and Ollama running on the host. If you started `python3 install.py`
in a terminal, closing that server terminal or pressing Ctrl+C can stop Gaia Chat;
closing the browser is different. Use your existing `chat.service` for background
hosting. This update does not rewrite that service, its environment, or `GAIA_DATA`.
A server restart interrupts active jobs; they report the restart when you return.
Wait for active responses to finish, or press **Stop**, before restarting to update.
The SQLite migration adds failure-detail columns automatically; back up first as
explained above. No password reset or frontend build is needed to use the release.


## Server startup and existing Gunicorn services

The standard launcher is `python app.py` from the activated environment. It
starts production Waitress with one process and 12 threads; no Gunicorn is
needed. Stop any existing service occupying port 8080 before trying it.

If you already use Gunicorn on Linux, Gaia Chat exports an application factory,
`create_app`, rather than a module-level `app` object. From the repository root,
with the same virtual environment and `GAIA_DATA` used for password setup:

```sh
python -m gunicorn --bind 127.0.0.1:8080 --workers 1 --worker-class gthread --threads 12 --timeout 300 --no-control-socket 'app:create_app()'
```

Gunicorn is optional and is not in Gaia Chat's requirements. Install it separately
if needed: `python -m pip install 'gunicorn>=25.1,<28'`. The command above was
verified with Gunicorn 27.0.1. Keep the quotes around `app:create_app()` in a shell.
Run exactly **one worker**: generation jobs and their cancellation sockets live
in memory, so multiple processes can send event/Stop requests to a worker that
does not own the job. Threads allow streaming and cancellation concurrently.

Gunicorn's [control socket settings](https://gunicorn.org/reference/settings/#control_socket_disable)
document `--no-control-socket` (25.1+). This avoids its default write to
`~/.gunicorn`, which fails when a service makes the home directory read-only.
It does not change Gaia Chat's data directory permissions. `--worker-tmp-dir` only
controls Gunicorn's worker temporary files; it does not relocate that socket.

For an existing systemd service, change its `ExecStart` to the corrected command
using the absolute path to `.venv/bin/python`, and set `WorkingDirectory` to
the absolute repository directory. Alternatively, use that Python executable
with the absolute path to `app.py` for Waitress. After editing, run
`sudo systemctl daemon-reload` and restart your existing unit. Keep the existing
`GAIA_DATA` path so your password and conversations are preserved; do not run a
second copy of Gaia Chat alongside the service.

If the service restricts filesystem writes, explicitly allow its persistent
`GAIA_DATA` directory through that service's sandbox configuration. The service
user needs write access to the directory itself for SQLite's WAL/SHM files,
images, and the session key. Keep the rest of the home directory protected.
Do not switch to a temporary data directory or reset your password to solve a
server import error.

## Nginx HTTPS proxy

Keep Ollama on localhost. Set `GAIA_SECURE_COOKIE=1` and `GAIA_TRUST_PROXY=1` when using one trusted HTTPS reverse proxy.

Example Nginx location (inside your existing HTTPS server):

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;
    proxy_read_timeout 300s;
    client_max_body_size 32m;
}
```
