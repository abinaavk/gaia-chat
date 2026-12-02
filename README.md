# Gaia Chat

A quiet, private home for local AI. Gaia pairs a warm React interface with a Flask + SQLite backend and Ollama. Assistant messages use a serif; navigation uses your system sans serif. No hosted inference, external fonts, analytics, or API keys.

[Setup](#quick-start) · [Everyday use](#everyday-use) · [Configuration](#configuration) · [Troubleshooting](#troubleshooting) · [Known limits](#known-limits)

![Gaia Chat conversation on desktop](screenshots/desktop-conversation.png)

The screenshot uses simulated model responses from the browser test harness. See [QA.md](QA.md) for the scope of verification.

## Quick start

Install [Python 3.11+](https://www.python.org/downloads/), get this repository, and run **one setup command**:

```sh
git clone https://github.com/abinaavk/gaia-chat.git
cd gaia-chat
python3 install.py
```

On Windows use `py -3 install.py`. A GitHub ZIP download works too: extract it, open a terminal in that folder, and run the same command. Node and Gunicorn are unnecessary; the built frontend is included.

The command creates a virtual environment (or reuses `.venv` / `venv`), installs Python requirements, asks for a password only on first setup, prepares Ollama and a local model, and starts Gaia through production Waitress. It prints **Gaia is ready: http://127.0.0.1:8080** only after an HTTP readiness check. Sign in and choose an installed model to chat. Stop with Ctrl+C; run the same command again to restart. Your password and conversations are preserved.

- **Linux:** if Ollama is missing, setup runs its [official installer](https://docs.ollama.com/linux), which may request sudo. If Python cannot create a virtual environment, install your distribution's `python3-venv` package first.
- **macOS / Windows:** install [Ollama](https://ollama.com/download) once before running setup. The command reuses the running app, or starts `ollama serve` when its CLI is available.
- **Models:** keeps existing local models; on an empty installation it downloads [Qwen 2.5 0.5B](https://ollama.com/library/qwen2.5:0.5b), about 398 MB. It is a modest text-only starter suitable for smaller devices; choose a larger model later if your device fits. Initial dependency, Ollama, and model downloads require internet access. Conversations use your local model.
- **Password:** at least 12 characters, entered twice in the terminal with input hidden. No default password is created.

Already running a service or using a custom data directory? Follow [the installation guide](INSTALL.md#existing-installations-and-chatservice) first so setup uses the existing environment and `GAIA_DATA`. Do not launch a second instance on its port.

Useful options (full details in [INSTALL.md](INSTALL.md)):

```sh
python3 install.py --model llama3.2:3b
python3 install.py --skip-ollama
python3 install.py --no-start
```

`--skip-ollama` starts Gaia without setting up models; chatting requires starting Ollama and installing a model later. `--no-start` prepares setup and exits. Reruns resume interrupted model downloads through Ollama's cache. A locally started Ollama child stops with this command; an existing Ollama app or system service stays running.

Manual setup, background services, SSH access, updates, and recovery: **[Installation guide](INSTALL.md)**.

## Server startup and existing Gunicorn services

The standard launcher is `python app.py` from the activated environment. It
starts production Waitress with one process and 12 threads; no Gunicorn is
needed. Stop any existing service occupying port 8080 before trying it.

If you already use Gunicorn on Linux, Gaia exports an application factory,
`create_app`, rather than a module-level `app` object. From the repository root,
with the same virtual environment and `GAIA_DATA` used for password setup:

```sh
python -m gunicorn --bind 127.0.0.1:8080 --workers 1 --worker-class gthread --threads 12 --timeout 300 --no-control-socket 'app:create_app()'
```

Gunicorn is optional and is not in Gaia's requirements. Install it separately
if needed: `python -m pip install 'gunicorn>=25.1,<28'`. The command above was
verified with Gunicorn 27.0.1. Keep the quotes around `app:create_app()` in a shell.
Run exactly **one worker**: generation jobs and their cancellation sockets live
in memory, so multiple processes can send event/Stop requests to a worker that
does not own the job. Threads allow streaming and cancellation concurrently.

Gunicorn's [control socket settings](https://gunicorn.org/reference/settings/#control_socket_disable)
document `--no-control-socket` (25.1+). This avoids its default write to
`~/.gunicorn`, which fails when a service makes the home directory read-only.
It does not change Gaia's data directory permissions. `--worker-tmp-dir` only
controls Gunicorn's worker temporary files; it does not relocate that socket.

For an existing systemd service, change its `ExecStart` to the corrected command
using the absolute path to `.venv/bin/python`, and set `WorkingDirectory` to
the absolute repository directory. Alternatively, use that Python executable
with the absolute path to `app.py` for Waitress. After editing, run
`sudo systemctl daemon-reload` and restart your existing unit. Keep the existing
`GAIA_DATA` path so your password and conversations are preserved; do not run a
second copy of Gaia alongside the service.

If the service restricts filesystem writes, explicitly allow its persistent
`GAIA_DATA` directory through that service's sandbox configuration. The service
user needs write access to the directory itself for SQLite's WAL/SHM files,
images, and the session key. Keep the rest of the home directory protected.
Do not switch to a temporary data directory or reset your password to solve a
server import error.

## First conversation

1. Sign in with the password you set in the terminal.
2. Select `qwen2.5:0.5b` (or your existing local model) in the composer's model picker. If no model is listed, **Find a model** opens Discover directly. Search by name or capability, choose a model that fits your device, and install it. In Installed, press **Chat** to start a new conversation with that model.
3. Try a prompt such as “Explain how solar panels work in three short paragraphs.” Responses stream into the conversation; use **Stop** to end generation.
4. Use the sidebar to revisit the chat. To attach an image, first install and select a vision model; the composer shows a hint when the selected model does not support images.

## Everyday use

- Start, rename, search, or delete conversations from the sidebar. Search includes message text. Chats are grouped by date.
- Unsent text, image previews, and edits stay with their conversation while you switch chats. **New conversation** returns to your unsent new-chat draft; **Chat** in the model library starts there with the selected model. Drafts live only in page memory: reloading, closing the tab, signing out, or an expired session clears them. They are not written to localStorage, sessionStorage, or the service-worker cache. Send anything you need to keep before reloading.
- Enter sends; Shift+Enter adds a line. Ctrl/Cmd+K opens search. Ctrl/Cmd+Shift+O starts a fresh conversation.
- The composer’s model picker lists only models installed in Ollama. Models can be switched per chat. If the current history contains images, continuing it requires a vision model.
- Use the sliders icon for a per-chat system prompt, temperature, and context window. The small context ring shows the last reported prompt plus generated tokens and an estimate for your draft. Its tooltip distinguishes the real Ollama count from the next-request estimate.
- Scroll up to read earlier messages without following new tokens; **Jump to latest** returns to the bottom. If Ollama is offline, start it on the server and use **Retry** beside the composer.
- Responses keep generating on the server if you close the tab, reload, lose your connection, or sign out. Reopen the site to reconnect to an active response; open its conversation to read a completed answer. The current conversation URL can also be bookmarked. **Stop** is the explicit action that cancels generation: it closes the server’s upstream Ollama socket and saves the partial answer. Regenerate creates another answer branch. Editing a user message creates a new branch without deleting the original. A branch selector appears below the messages when alternatives exist.
- Attach PNG, JPEG, or WebP files with the paperclip, by dropping them on the composer, or by pasting. Gaia checks `/api/show` capabilities before enabling images. Up to four images are resized to a maximum edge of 1568 pixels, revalidated on the server, and stored as JPEG files.
- Markdown supports highlighted code and Copy buttons, tables, and inline/block LaTeX. Raw HTML is not enabled.
- Search Installed and Discover by name, task, or capability. **Clear search** / **Reset filters** recover from empty results. Open Model library for installed size, quantization, parameter count, last use, and deletion. Discover ranks an editable catalog by device fit and hides oversized models until requested. An installed model’s **Chat** button opens a new conversation using it and preserves any draft in the previous chat. Download progress is per layer. Pause disconnects the pull; Resume asks Ollama to continue using cached layers. A disconnected chat reader reconnects automatically to the same response, without starting another inference. Downloads still pause on disconnect; use Resume to continue them. Cancel stops the transfer and closes its card; cached partial blobs remain under Ollama’s control.
- A green status panel confirms the response is running on your server; a reconnecting panel explains a lost browser connection. Completed and failed responses have distinct text and icons. A failure card stays with the answer, including partial text, the Ollama explanation or transport failure category, and **Try this response again**. For example, a model memory error suggests choosing a smaller model; a timeout or disconnected Ollama includes recovery guidance. Failure details survive reloads and JSON export/import.
- The workspace menu provides light/dark/system themes, JSON export/import, sign-out, and installation when the browser offers it. Import is additive, remaps IDs, and preserves message branches and attachments. Credentials are never included in exports.

## Context policy

`core.py` estimates text from UTF-8 bytes and counts a conservative image allowance. Actual `prompt_eval_count` and `eval_count` from Ollama are saved when available. The model’s output allowance is reserved before sending; the remaining budget includes the system prompt and a suffix of complete user/assistant turns. The oldest whole turns are removed from the model request first. Every message remains in SQLite, and excluded messages are marked **Outside current context** in the UI. If even the system prompt and latest turn do not fit, Gaia asks you to shorten the input or raise the window instead of silently discarding them.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `GAIA_HOST` | `127.0.0.1` | Waitress bind address |
| `GAIA_PORT` | `8080` | Web port |
| `GAIA_DATA` | `./data` next to `app.py` | SQLite database, images, and session signing key |
| `GAIA_SECURE_COOKIE` | unset | Set `1` when serving through HTTPS |
| `GAIA_TRUST_PROXY` | unset | Set `1` behind one trusted reverse proxy to honor its forwarded scheme |
| `OLLAMA_URL` | `http://127.0.0.1:11434` | Server-side Ollama address |
| `OLLAMA_MODELS` | `~/.ollama` for disk probing | Set to the actual local Ollama model volume for accurate disk-space preflight |

Run one Waitress process. Jobs and cancellation sockets live in that process, while messages, settings, login attempts, and model use are durable in SQLite. Changing the password rotates an authentication version, invalidating existing sessions. Protect the `data/` directory and your exports; local files are not encrypted by Gaia. Back up `data/` with the app stopped, or use JSON export for a portable copy.

Ollama should continue listening on **127.0.0.1:11434**. Do not publish that port. For access from a phone, use a private HTTPS reverse proxy to Gaia’s web port, set `GAIA_SECURE_COOKIE=1` and `GAIA_TRUST_PROXY=1`, and forward the original Host header. Leave Ollama private. The default localhost binding intentionally requires an explicit configuration change for LAN access.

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

Writes require the same-origin `X-Request: Gaia` header. No cross-origin API access is enabled. Sign-in is limited to five attempts per remote address per 15 minutes, persisted across restarts. Behind a reverse proxy this is deliberately a shared limit unless the app receives distinct client addresses; Gaia does not blindly trust forwarded IP headers.

## PWA

The browser can install Gaia when served on localhost or HTTPS. On iOS, use Share → Add to Home Screen. The service worker caches only the application shell and static assets. Authenticated APIs, private images, and chat data are never cached by the service worker. The shell may open offline; chatting and reading your stored conversations require a connection to your Gaia server.

## Model catalog and device fit

Edit `catalog.json` to add catalog entries. Each entry includes its Ollama tag, display name, approximate download size, parameters, tags, and minimum free RAM/VRAM. These are conservative estimates for common quantizations, not hardware benchmarks. Set `OLLAMA_MODELS` to the actual disk path for accurate disk checks. Gaia reads available RAM and physical CPU cores through psutil, then tries `nvidia-smi` or `rocm-smi` for the first detected GPU. It reserves download size + 15% + 1 GB before pulling.

## Development and verification

```sh
pip install -r requirements.txt
python -m pytest -q
npm ci
npm run build
npx playwright install --with-deps chromium
npm run test:unit
npm run test:ui
```

The Python tests include context trimming, device-fit scoring, authentication, CSRF checks, persisted rate limiting, password rotation, actual NDJSON forwarding, upstream TCP cancellation before the first token, branches, image validation/resizing, import/export, and model operations. The browser suite starts its own temporary Waitress app and a simulated Ollama HTTP service; no model weights or production credentials are needed. It checks desktop and phone layouts, themes, chat controls, Markdown/LaTeX, settings, branches, search, export, library metadata, attachments, download pause/resume, model deletion, PWA cache privacy, and Stop. It also scans light/dark workspace and library screens for serious or critical accessibility violations. `tests/serve_ui.py` is a test harness only; `app.py` always uses real Ollama.

For frontend development, run `python app.py` and `npm run dev` in separate terminals. Vite proxies `/api` to Flask. Use the same hostname for both (127.0.0.1).

## Updating and backups

Before updating, stop Gaia and copy the entire `data/` directory to a safe location, or export conversations from the workspace menu. The directory includes the database, image files, password hash, and session key; JSON exports include conversations and attachments but do not include credentials or appearance settings.

For a Git checkout with no local source edits:

```sh
git pull --ff-only
python3 install.py
```

On Windows, use `py -3 install.py`. For a background service, see [the update instructions](INSTALL.md#updates-and-backups). The committed `dist/` supplies the matching frontend. If you change frontend source, run `npm ci` and `npm run build` before starting Gaia. Keep your data backup when updating. This update adds failure-detail columns automatically while preserving existing chats and credentials; migrations across future releases are not guaranteed.

## Troubleshooting

| Symptom | What to do |
| --- | --- |
| `python` or `python3` is not found | Install Python 3.11 or newer, reopen the terminal, then use `python3` on macOS/Linux or `py -3` on Windows to create the environment. Activate it before running Gaia. |
| `Failed to find attribute 'app' in 'app'` | Replace `app:app` with `'app:create_app()'`, or use `python app.py` for Waitress. See [server startup](#server-startup-and-existing-gunicorn-services). |
| Gunicorn reports a read-only `~/.gunicorn` directory | Add `--no-control-socket` with Gunicorn 25.1+, or use `python app.py`. Gaia's persistent `GAIA_DATA` directory must still be writable. |
| Streaming or Stop intermittently returns job not found | Use one server process. With Gunicorn, use `--workers 1 --worker-class gthread --threads 12`; jobs belong to the process that created them. |
| Python reports a missing package | Rerun `python3 install.py`; it uses the environment Python explicitly and installs requirements. Use `--venv venv` for an existing service environment. |
| No models appear, or Ollama cannot be reached | Rerun `python3 install.py` to check Ollama and install a small starter if needed, or use Model library. Windows/macOS need a one-time Ollama installation. Gaia's default server address is `http://127.0.0.1:11434`. |
| `ollama serve` says the address is in use | Ollama may already be running. Check `ollama list` before starting a second server. |
| Gaia says its frontend is missing | Restore the repository's `dist/` directory, or use Node 20.19+ to run `npm ci` followed by `npm run build`. |
| Port 8080 is in use | Stop the other service, or set `GAIA_PORT` to an unused port before starting Gaia. On macOS/Linux: `GAIA_PORT=8081 python app.py`. On Windows Command Prompt: `set GAIA_PORT=8081`, then `python app.py`. |
| Forgot the password | Stop Gaia, activate the environment, and run `python auth.py set-password` with the same `GAIA_DATA` setting. Start Gaia again; existing sessions are invalidated. |
| Sign-in is rate limited | Wait 15 minutes before trying again. Attempts persist across app restarts. |
| Responses are slow or memory runs out | Choose a smaller model, close other memory-heavy apps, or lower the per-chat context window. Fit ratings are estimates. |
| Images cannot be attached | Select an installed vision-capable model. Text-only models cannot accept image attachments. |
| A long conversation exceeds its context | Lower the amount of input or choose a model/window that fits your device. Older turns can be excluded from the model request while remaining saved in the chat. |
| A phone cannot open the app | `127.0.0.1` refers to the phone itself. Configure private HTTPS access to the Gaia server as described above; keep Ollama's port private. |

## Known limits

- Hardware fit, token preflight, download sizes, and image token cost are estimates. They vary with model templates, context size, quantization, other processes, and Ollama versions. Actual inference and GPU performance need verification on the target device.
- Single-user, single-process deployment. Closing the site does not stop inference, but the Gaia server and Ollama must remain running. Server restarts, host shutdown/sleep, model failures, or the 120-second upstream inactivity timeout can interrupt a response. Jobs do not resume after a server restart: saved partial text remains and the response reports that the server restarted. Text checkpoints are written when tokens arrive, at most once a second, plus at stop/completion/failure. The newest uncheckpointed text can be lost in a crash. Automatic titles are best effort and may appear when the conversation list is next refreshed.
- Old context is trimmed without automatic summarization. Reasoning models show an activity indicator; their private thinking output is not stored or displayed. No tool execution, web browsing, or document/RAG attachments.
- Pulls resume via Ollama’s cached layers, rather than a native pause operation. Closing the model page pauses its active transfer. Cancellation does not purge Ollama’s partial download cache.
- Imports are limited to 32 MB per file (exports include image base64). JSON export/import preserves conversations and attachments; appearance preferences and credentials are intentionally local.
- Native app installation, GPU commands, and real model generation depend on the host/browser. Chromium device emulation is not a substitute for testing Safari or an actual phone.

Ollama protocol reference: [official API documentation](https://docs.ollama.com/api). Gaia uses the documented chat, tags, show, pull, and delete endpoints.

Font license notices are in `THIRD_PARTY_NOTICES.md` and `licenses/`. Screenshots in the release were captured from the browser QA harness using simulated model responses.
