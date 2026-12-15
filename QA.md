# Delivery verification

## Background responses, failure reporting, and appearance

Verified on Linux with Python 3.13, Node 24, and Chromium, 2 December 2026:

- **61 Python tests and 6 JavaScript reader tests pass. All 50 desktop/phone browser checks pass.** Production build, Python syntax, no-f-string, and whitespace checks pass.
- Real HTTP backend checks cover closing two readers without cancelling inference, completion without any browser reader, authenticated reattachment, sign-out while generation continues, explicit Stop, partial-text checkpoints, saved model errors, invalid JSON, premature upstream EOF, and failure-preserving JSON export/import. A database using the previous schema migrates automatically; saved partial text becomes a clearly explained server-restart failure, and existing credentials still sign in.
- Browser checks close the only tab while the simulated model runs, verify completion with no reader, reopen its saved URL, discover a still-running job from the home page, reload/reattach, and stop the original job. They also truncate the browser stream and verify reconnection without cancel requests, duplicate turns, or duplicate response text. Another check signs out during generation and rejoins after authenticating.
- Failure cards retain the model's explanation and partial answer through tab closure and reload. Their retry action creates a new response branch. Light/dark failure views and workspace/library/login views pass scoped serious/critical accessibility checks and phone overflow checks. Updated background-run and failure screenshots were visually reviewed at desktop and phone sizes. The palette now uses warm paper, forest greens, and clear completion/failure indicators.
- Chat generation continues through browser closure, reload, sign-out, and reader failures. Downloads retain their pause-on-disconnect behavior. Unsent drafts still clear on reload/sign-out. Inference requires Gaia Chat and Ollama to stay running; a host/server restart or 120-second upstream inactivity timeout remains an interruption, with a saved explanation. Checkpoints occur as tokens arrive, at most once per second, and at termination; a crash can lose the newest uncheckpointed text.
- Tests use isolated storage and simulated Ollama responses through the real Flask/Waitress app. No real model weights, target-host inference, hardware performance, Safari, or native phone installation were verified. The user's service and host were not changed. Built frontend assets are included; applying this update needs no Node installation or password reset.

## Conversation and model-library improvements

Verified on Linux with Python 3.13, Node 24, and Chromium, 2 December 2026:

- **52 Python tests, 6 JavaScript stream tests, and all 40 desktop/phone browser tests pass.** Production frontend build and whitespace checks pass.
- New browser coverage verifies separate unsent drafts across chats, restoring image/edit drafts, preserving the next-message draft during regeneration, clearing drafts on reload/sign-out, keeping drafts out of localStorage/sessionStorage, searchable Installed/Discover views, empty-result recovery, direct Chat actions, first-model discovery, retry after Ollama reconnects, Jump to latest with reduced motion, rejected-send preservation, premature stream termination, and a delayed chat read returning after sign-out/sign-in.
- Shared-reader checks cover byte-by-byte Unicode decoding, a final event without a newline, premature/empty EOF, cancellation after completion or invalid JSON, connection failure, and streaming-session expiration. A download cannot appear successful merely because its connection closed.
- The existing full browser suite still covers streaming, cancellation, branches, Markdown/code/math, model transfers, authentication, responsive layout, light/dark/system appearance, PWA shell caching, and private-API cache exclusions. Serious/critical automated accessibility scans pass on the tested views, including the updated Installed page. Desktop and phone library screenshots were visually reviewed.
- Unsent drafts are intentionally held only in page memory. Switching conversations preserves them; reloading, closing the tab, signing out, or session expiration clears them. Completed conversations remain in SQLite. The update requires no data migration, credential reset, or frontend build on the target machine because matching production assets are included.
- Tests use the real Flask/Waitress app with a simulated Ollama daemon and isolated storage. Browser routes inject explicit offline and interrupted-response cases. Real inference, hardware performance, native phone/Safari behavior, and the user's running service remain target-device checks. The target host was not changed.

## One-command installation update

Verified on Linux with Python 3.13, 29 November 2026:

- **52 Python tests pass**, including 22 installer checks for first password setup, credential/data preservation, virtual environment reuse, missing pip/ensurepip fallback, rejecting system Python as a virtual environment, active-port protection, immediate restart with TCP TIME_WAIT, local-only Ollama startup, child cleanup, model reuse/downloads, cloud-only model lists, streamed pull failures, RAM/disk preflight, and startup errors.
- **Fresh setup and immediate rerun pass through an actual terminal and production Waitress.** The fresh copy started without a virtual environment or password. `install.py` created the environment, bootstrapped pip on a Python distribution without ensurepip, installed dependencies, accepted a hidden password, and passed live HTTP checks for session readiness, sign-in, chats, bundled frontend, and PWA manifest. The rerun preserved the password hash, authentication version, and session key; the starter model was requested once. Both launches worked with a current directory outside the checkout and stopped cleanly with Ctrl+C.
- The installation smoke check used an isolated data directory and a simulated Ollama HTTP daemon. Real Ollama installation, model weights, inference, GPU performance, native macOS/Windows setup, and the user's existing service were not exercised. The existing frontend and bundled assets were unchanged by this installer update; earlier browser verification below remains the UI record.
- Python syntax, absence of f-strings in new Python code, CLI help, and patch whitespace checks pass. The README and `INSTALL.md` describe the tested setup path, options, prerequisites, existing data/service handling, updates, and known limits.

## Original application delivery

Verified on Linux with Python 3.13, Node 24, and Chromium, 29 November 2026.

- **30 Python tests pass.** Includes whole-turn context trimming, oversized-turn rejection, Unicode/image estimation, device-fit scoring, authentication and cookie flags, persistent login limiting, password rotation, same-origin write guards, explicit HTTPS proxy trust, branch preservation, real NDJSON framing, image resizing/storage, additive export/import, malformed/cyclic import rejection, active-chat guards, disk preflight, and TCP cancellation for generation and pulls.
- **12 browser tests pass.** Desktop (1440 × 1000) and phone emulation cover suggestions, settings, keyboard search, themes, streamed Markdown/code/tables/LaTeX, edits and regeneration branches, rename/search/export, model metadata and fit, vision attachments, pause/resume/delete, sign-out, installable manifest/icons, shell caching, private API cache exclusions, and offline feedback.
- **Accessibility scans pass for serious and critical findings** on the tested light/dark workspace and model library views. Focus styles, dialog focus containment, input labels, reduced-motion support, and generation status announcements are included. This is a scoped automated check, not a full accessibility certification.
- **Production build passes.** The initial JavaScript bundle is roughly 413 KB (130 KB gzipped); Markdown, syntax highlighting, and math load separately. Assets and fonts are local. Flask serves `dist/` with no Node runtime.
- **Production npm audit: zero known vulnerabilities** at the time of verification. Python syntax and the requested absence of f-strings were also checked.

The tests use a temporary Waitress instance and a simulated Ollama HTTP server. They exercise the actual Flask proxy and React interface; they do not bypass authentication or substitute production UI behavior. The screenshots show simulated responses and installed-model metadata from that test service.

Ollama is not running in this build environment. Actual model inference quality, speed, GPU detection on NVIDIA/AMD hardware, native phone installation, and Safari behavior remain host-dependent and were not verified here. See the README’s known limits and setup instructions.
