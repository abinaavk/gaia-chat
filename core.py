"""Pure policies, kept apart from HTTP so capacity decisions can be tested."""
import math


def tokens(s):
    # Four characters is only a preflight estimate; Ollama reports the real count.
    # UTF-8 bytes are deliberately conservative for non-Latin text.
    return max(1, math.ceil(len(s.encode("utf-8")) / 4))


def cost(m):
    return int(m.get("tokens") or tokens(m.get("content", ""))) + 8 + 1024 * len(m.get("images", []))


def trim(ms, sys, win, reserve=None):
    """Keep a suffix of whole turns, never discard the system or latest user."""
    res = reserve if reserve is not None else min(2048, max(256, win // 4))
    cap = win - res - (tokens(sys) + 8 if sys else 0)
    groups = []
    for m in ms:
        if m["role"] == "user" or not groups:
            groups.append([])
        groups[-1].append(m)
    if not groups:
        return [], [], 0
    if sum(cost(m) for m in groups[-1]) > cap:
        raise ValueError("Your latest turn and system prompt exceed the context budget. Shorten them or increase the context window.")
    keep = []
    used = 0
    for g in reversed(groups):
        n = sum(cost(m) for m in g)
        if used + n > cap:
            break
        keep = g + keep
        used += n
    ids = {m["id"] for m in keep}
    return keep, [m["id"] for m in ms if m["id"] not in ids], used + (tokens(sys) + 8 if sys else 0)


def fit(m, dev):
    """Weights plus a modest runtime allowance; free capacity matters, not total."""
    ram = float(dev.get("ram_free_gb", 0))
    vr = float(dev.get("vram_free_gb", 0))
    need = float(m.get("min_ram_gb", m.get("size_gb", 0) * 1.4 + 1))
    gpu = float(m.get("min_vram_gb", need))
    if ram < need:
        return {"label": "Too large", "rank": 2, "reason": "Needs ~{:.1f} GB RAM; {:.1f} GB is free.".format(need, ram)}
    if vr >= gpu and gpu > 0:
        return {"label": "Runs great", "rank": 0, "reason": "Fits in GPU memory ({:.1f} GB free).".format(vr)}
    # Small models are quite usable on a modern CPU; large ones benefit from GPU.
    if float(m.get("params_b", 0)) <= 4 and int(dev.get("cores", 1)) >= 4:
        return {"label": "Runs great", "rank": 0, "reason": "Fits comfortably in RAM for CPU inference."}
    return {"label": "Runs slowly", "rank": 1, "reason": "Fits in RAM; CPU inference or GPU offloading may be slow."}
