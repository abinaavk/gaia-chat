# Delivery verification

Verified on Linux with Python 3.13, Node 24, and Chromium, 29 November 2026.

- **30 Python tests pass.** Includes whole-turn context trimming, oversized-turn rejection, Unicode/image estimation, device-fit scoring, authentication and cookie flags, persistent login limiting, password rotation, same-origin write guards, explicit HTTPS proxy trust, branch preservation, real NDJSON framing, image resizing/storage, additive export/import, malformed/cyclic import rejection, active-chat guards, disk preflight, and TCP cancellation for generation and pulls.
- **12 browser tests pass.** Desktop (1440 × 1000) and phone emulation cover suggestions, settings, keyboard search, themes, streamed Markdown/code/tables/LaTeX, edits and regeneration branches, rename/search/export, model metadata and fit, vision attachments, pause/resume/delete, sign-out, installable manifest/icons, shell caching, private API cache exclusions, and offline feedback.
- **Accessibility scans pass for serious and critical findings** on the tested light/dark workspace and model library views. Focus styles, dialog focus containment, input labels, reduced-motion support, and generation status announcements are included. This is a scoped automated check, not a full accessibility certification.
- **Production build passes.** The initial JavaScript bundle is roughly 413 KB (130 KB gzipped); Markdown, syntax highlighting, and math load separately. Assets and fonts are local. Flask serves `dist/` with no Node runtime.
- **Production npm audit: zero known vulnerabilities** at the time of verification. Python syntax and the requested absence of f-strings were also checked.

The tests use a temporary Waitress instance and a simulated Ollama HTTP server. They exercise the actual Flask proxy and React interface; they do not bypass authentication or substitute production UI behavior. The screenshots show simulated responses and installed-model metadata from that test service.

Ollama is not running in this build environment. Actual model inference quality, speed, GPU detection on NVIDIA/AMD hardware, native phone installation, and Safari behavior remain host-dependent and were not verified here. See the README’s known limits and setup instructions.
