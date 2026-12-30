#!/usr/bin/env python3
"""Index the task files of every submission repo, for the trajectory viewer.

Submissions that publish their artifacts in a GitHub repo (`repo` in
leaderboards.json, from the entry's pointer.yaml) name their files in many ways:
mini-SWE-agent writes <id>/<id>.traj.json, SWE-agent <id>/<id>.traj, OpenHands
<id>/<id>.json, others plain-text logs, and a few still use the older
logs/<id>/ + trajs/<id>/ layout. Rather than have the browser guess, this lists
each repo's tree once and records, per run:

    layout      "task"  (<id>/... at the repo root) or "split" (logs/<id>/, trajs/<id>/)
    traj        path templates of the trajectory file(s), most common first, relative
                to the repo root, with {id} for the instance id; empty = eval logs only
    format      the format of the first one, from one sample file: "mini-swe-agent",
                "swe-agent" or "chat" (a {role, content} message list). Anything else
                is null and the viewer shows the file as raw text.
    report      path template of report.json; patch: of patch.diff
    tasks       number of task folders
    bundles     run-level trajectory files under _extra/trajs/ (e.g. trajs.zip), if any

Only formats seen in 10+ runs get a reader; see js/traceFormats.js.

Writes data/trace_index.json, which build.py embeds in the viewer pages.

    uv run python data/build_trace_index.py            # all runs with a repo
    uv run python data/build_trace_index.py --refresh  # ignore the tree cache

Needs `gh` logged in (or GITHUB_TOKEN set): unauthenticated API calls are limited
to 60 an hour. Trees are cached in data/.tree_cache/ (git-ignored).
"""
from __future__ import annotations

import argparse
import collections
import json
import os
import re
import subprocess
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent
CACHE = ROOT / ".tree_cache"
OUT = ROOT / "trace_index.json"

INSTANCE_ID = re.compile(r"^[A-Za-z0-9_.-]+__[A-Za-z0-9_.-]+-\d+$")

# Evaluation artifacts, not the agent's trajectory.
EVAL_NAMES = {
    "patch.diff", "report.json", "test_output.txt", "run_instance.log", "eval.sh",
    "image_build_dir", "instance.log", "test_output.log", "eval.log", "patch.txt",
    "job-output.json", "metadata.json", "config.yaml", "config.json", "info.json",
}
EVAL_HINT = re.compile(r"(^|[._/-])(eval|report|test_output|run_instance|patch|build_image|prediction|pred)s?([._/-]|$)", re.I)
TRAJ_HINT = re.compile(r"(traj|trajectory|trace|rollout|history|chat|conversation|transcript|messages|log|attempt|search|agent)", re.I)
TRAJ_EXT = (".traj.json", ".traj", ".json", ".jsonl", ".log", ".txt", ".md", ".yaml", ".yml")


def gh_token() -> str | None:
    if os.environ.get("GITHUB_TOKEN"):
        return os.environ["GITHUB_TOKEN"]
    try:
        return subprocess.run(["gh", "auth", "token"], capture_output=True, text=True, check=True).stdout.strip()
    except Exception:
        return None


TOKEN = gh_token()


def api(path: str):
    req = urllib.request.Request(f"https://api.github.com/{path}", headers={
        "Accept": "application/vnd.github+json", "User-Agent": "swebench-trace-index",
        **({"Authorization": f"Bearer {TOKEN}"} if TOKEN else {}),
    })
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.load(r)


def tree(owner: str, name: str, ref: str, refresh: bool) -> list[str]:
    cache = CACHE / f"{owner}__{name}__{ref}.json"
    if cache.exists() and not refresh:
        return json.loads(cache.read_text())
    data = api(f"repos/{owner}/{name}/git/trees/{ref}?recursive=1")
    if not data.get("truncated"):
        paths = [t["path"] for t in data["tree"] if t["type"] == "blob"]
    else:  # too big for one call: list the root, then each folder
        root = api(f"repos/{owner}/{name}/git/trees/{ref}")
        paths = []
        for t in root["tree"]:
            if t["type"] == "blob":
                paths.append(t["path"])
            elif t["type"] == "tree":
                sub = api(f"repos/{owner}/{name}/git/trees/{t['sha']}?recursive=1")
                paths += [f"{t['path']}/{s['path']}" for s in sub["tree"] if s["type"] == "blob"]
    CACHE.mkdir(exist_ok=True)
    cache.write_text(json.dumps(paths))
    return paths


def templates(paths: list[str]) -> tuple[str, collections.Counter, int]:
    """(layout, Counter of path templates, number of tasks)."""
    task_paths = collections.defaultdict(list)
    layout = "task"
    for p in paths:
        parts = p.split("/")
        if len(parts) > 1 and INSTANCE_ID.match(parts[0]):
            task_paths[parts[0]].append(p)
    if not task_paths:  # older layout: logs/<id>/..., trajs/<id>/... or trajs/<id>.ext
        for p in paths:
            parts = p.split("/")
            if len(parts) > 1 and parts[0] in ("logs", "trajs"):
                iid = parts[1] if INSTANCE_ID.match(parts[1]) else None
                if iid is None:
                    m = re.match(r"^([A-Za-z0-9_.-]+?__[A-Za-z0-9_.-]+?-\d+)(?=[._]|$)", parts[1])
                    iid = m.group(1) if m else None
                if iid:
                    task_paths[iid].append(p)
        layout = "split"
    counts = collections.Counter()
    for iid, ps in task_paths.items():
        seen = set()
        for p in ps:
            t = p.replace(iid, "{id}")
            if t not in seen:
                seen.add(t)
                counts[t] += 1
    return layout, counts, len(task_paths)


def is_traj(template: str) -> bool:
    name = template.rsplit("/", 1)[-1]
    if name in EVAL_NAMES or name.startswith(".") or name.endswith((".diff", ".patch", ".pred", ".gz")):
        return False
    rel = template.split("/", 1)[1] if template.startswith("{id}/") else template
    if template.startswith("logs/"):
        return False
    if EVAL_HINT.search(name) and not re.search(r"traj|agent", name, re.I):
        return False
    if name.endswith(TRAJ_EXT) or "{id}" in name or TRAJ_HINT.search(rel):
        return True
    return False


def rank(template: str, count: int, top: int) -> tuple:
    """Common files first (present in at least half as many tasks as the most common
    one), then by how trajectory-like the name is."""
    name = template.rsplit("/", 1)[-1].lower()
    junk = re.search(r"(config|debug|issue|prompt|setup|summary|stats|usage|result)", name)
    pri = (0 if name.endswith(".traj.json") else 1 if name.endswith(".traj") else
           2 if ("traj" in name or "trajectory" in name) else
           6 if junk else
           3 if name.endswith((".json", ".jsonl")) else
           4 if name.endswith((".log", ".txt", ".md")) else 5)
    return (count * 2 < top, pri, -count, template.count("/"), template)


def is_chat(a) -> bool:
    return isinstance(a, list) and len(a) >= 2 and sum(isinstance(m, dict) and "role" in m for m in a) >= 0.6 * len(a)


def detect_format(data: bytes) -> str | None:
    """"mini-swe-agent", "swe-agent", "chat", or None (shown as raw text)."""
    try:
        j = json.loads(data)
    except (ValueError, UnicodeDecodeError):
        return None
    if isinstance(j, dict) and isinstance(j.get("messages"), list) and (
            (j.get("info") or {}).get("mini_version") or str(j.get("trajectory_format", "")).startswith("mini")):
        return "mini-swe-agent"
    steps = j.get("trajectory") if isinstance(j, dict) else None
    if isinstance(steps, list) and steps and isinstance(steps[0], dict) and "action" in steps[0]:
        return "swe-agent"
    msgs = j if is_chat(j) else (j.get("messages") if isinstance(j, dict) else None)
    if is_chat(msgs) and not any(isinstance(m, dict) and "blocks" in m for m in msgs[:5]):
        return "chat"
    return None


FORMAT_CACHE_PATH = CACHE / "formats.json"
FORMAT_CACHE: dict[str, str | None] = json.loads(FORMAT_CACHE_PATH.read_text()) if FORMAT_CACHE_PATH.exists() else {}


def sample_format(owner: str, name: str, ref: str, paths: list[str], template: str, refresh: bool) -> str | None:
    key = f"{owner}/{name}@{ref}:{template}"
    if key in FORMAT_CACHE and not refresh:
        return FORMAT_CACHE[key]
    rx = re.compile("^" + re.escape(template).replace(re.escape("{id}"), r"[A-Za-z0-9_.-]+__[A-Za-z0-9_.-]+-\d+") + "$")
    path = next((p for p in paths if rx.match(p)), None)
    fmt = None
    if path:
        url = f"https://raw.githubusercontent.com/{owner}/{name}/{ref}/{path}"
        with urllib.request.urlopen(url, timeout=120) as r:
            fmt = detect_format(r.read())
    FORMAT_CACHE[key] = fmt
    return fmt


def index_run(run: dict, refresh: bool) -> dict | None:
    m = re.search(r"github\.com/([^/]+)/([^/#?]+)", run.get("repo") or "")
    if not m:
        return None
    owner, name = m.group(1), m.group(2).removesuffix(".git")
    ref = run.get("repo_commit") or "main"
    try:
        paths = tree(owner, name, ref, refresh)
    except Exception as e:  # keep going; the viewer says the files couldn't be listed
        print(f"  {owner}/{name}: {e}", file=sys.stderr)
        return None
    layout, counts, n = templates(paths)
    cands = [t for t in counts if is_traj(t)]
    top = max((counts[t] for t in cands), default=0)
    trajs = sorted(cands, key=lambda t: rank(t, counts[t], top))[:8]

    def first(suffix: str) -> str | None:
        hits = sorted((t for t in counts if t.endswith(suffix)), key=lambda t: (-counts[t], t))
        return hits[0] if hits else None

    out = {"layout": layout, "tasks": n, "traj": trajs,
           "format": sample_format(owner, name, ref, paths, trajs[0], refresh) if trajs else None,
           "report": first("/report.json"), "patch": first("/patch.diff")}
    bundles = [p for p in paths if p.startswith("_extra/trajs/")][:5]
    if bundles:
        out["bundles"] = bundles
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--refresh", action="store_true", help="refetch trees instead of using the cache")
    ap.add_argument("--leaderboards", type=Path, default=ROOT / "leaderboards.json")
    args = ap.parse_args()

    data = json.loads(args.leaderboards.read_text())
    boards = data["leaderboards"] if isinstance(data, dict) else data
    runs = [(lb["name"].lower(), item) for lb in boards for item in lb["results"] if item.get("repo")]
    print(f"indexing {len(runs)} runs")
    index: dict[str, dict] = {}
    with ThreadPoolExecutor(8) as ex:
        for (board, item), rec in zip(runs, ex.map(lambda r: index_run(r[1], args.refresh), runs)):
            if rec:
                index.setdefault(board, {})[item["folder"]] = rec
    OUT.write_text(json.dumps(index, indent=1, sort_keys=True) + "\n")
    CACHE.mkdir(exist_ok=True)
    FORMAT_CACHE_PATH.write_text(json.dumps(FORMAT_CACHE, indent=1, sort_keys=True))
    n = sum(len(v) for v in index.values())
    fmts = collections.Counter(r["format"] or ("raw" if r["traj"] else "eval logs only") for v in index.values() for r in v.values())
    print(f"wrote {OUT.relative_to(ROOT.parent)}: {n} runs; " + ", ".join(f"{k} {c}" for k, c in fmts.most_common()))


if __name__ == "__main__":
    main()
