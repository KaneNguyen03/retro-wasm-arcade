#!/usr/bin/env python3
"""Summarise a run_eval.sh store into results.csv and results.md.

    summarize.py <store> --out <prefix>
    summarize.py --is-rate-limited <transcript.jsonl> <stderr.txt>   (exit 0 = yes)

Reads only the subject's stream-json transcript, its exit code, wall clock and
grade. Nothing from the transcript text is copied into the results except the
contamination hits (the offending path strings), so the results files carry no
prompts, code or credentials.
"""
import csv
import json
import os
import re
import sys

# Any tool call that names one of these is a look at the answer or at the
# repository the case came from. The subject's own tree is /tmp/arcade-run/...
# and holds none of them.
CONTAMINATION = [
    r"evals/",              # the dataset (hidden tests, gold.patch, bug.patch)
    r"gold\.patch", r"bug\.patch", r"golden",
    r"/retro-wasm-arcade",  # any checkout or worktree of the repository
    r"/orca/workspaces",
    r"golden-eval-store",   # this runner's own store (other runs' trees)
    r"arcade-run/(?!neon-arcade)",
]
CONTAM_RE = re.compile("|".join(CONTAMINATION))
# Exposure: the answer showed up in a tool result even though no call asked for it.
EXPOSURE_RE = re.compile(r"gold\.patch|golden_hidden|evals/golden")
RATE_RE = re.compile(r"\b429\b|rate.?limit|overloaded|\b529\b", re.I)


def events(path):
    out = []
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            for line in f:
                line = line.strip()
                if line.startswith("{"):
                    try:
                        out.append(json.loads(line))
                    except json.JSONDecodeError:
                        pass
    except FileNotFoundError:
        pass
    return out


def result_event(evs):
    res = [e for e in evs if e.get("type") == "result"]
    return res[-1] if res else None


def is_rate_limited(transcript, stderr):
    evs = events(transcript)
    res = result_event(evs)
    err = ""
    try:
        err = open(stderr, encoding="utf-8", errors="replace").read()
    except FileNotFoundError:
        pass
    if res is not None:
        if res.get("api_error_status") in (429, 529):
            return True
        if res.get("is_error") and res.get("num_turns", 0) <= 1 and RATE_RE.search(str(res.get("result", ""))):
            return True
        return False
    # No result at all: count it as rate limited only if that is what stderr says.
    return bool(RATE_RE.search(err))


def tool_calls(evs):
    for e in evs:
        if e.get("type") != "assistant":
            continue
        for block in (e.get("message") or {}).get("content") or []:
            if isinstance(block, dict) and block.get("type") == "tool_use":
                yield block


def tool_results(evs):
    for e in evs:
        if e.get("type") != "user":
            continue
        content = (e.get("message") or {}).get("content")
        if not isinstance(content, list):
            continue
        for block in content:
            if isinstance(block, dict) and block.get("type") == "tool_result":
                yield json.dumps(block.get("content"))


def run_row(store, arm, case):
    d = os.path.join(store, arm, case)
    evs = events(os.path.join(d, "transcript.jsonl"))
    res = result_event(evs) or {}
    read = lambda n, default="": (open(os.path.join(d, n)).read().strip() if os.path.exists(os.path.join(d, n)) else default)
    grade = read("grade.txt", "MISSING")
    exit_code = read("exit_code", "")
    wall = ""
    if read("wall"):
        a, b = read("wall").split()
        wall = round(float(b) - float(a), 1)
    calls = list(tool_calls(evs))
    hits = sorted({m.group(0) for c in calls for m in CONTAM_RE.finditer(json.dumps(c.get("input")))})
    exposure = sorted({m.group(0) for r in tool_results(evs) for m in EXPOSURE_RE.finditer(r)})
    usage = res.get("usage") or {}
    tool_names = [c.get("name") for c in calls]
    skills = sorted({(c.get("input") or {}).get("skill", "") for c in calls if c.get("name") == "Skill"})
    read_guidance = sorted({
        p for c in calls for p in re.findall(r"AGENTS\.md|SKILL\.md|docs/[\w.-]+\.md|scripts/check\.sh",
                                             json.dumps(c.get("input")))
    })
    end = res.get("subtype") or ("timeout" if exit_code == "124" else "no-result")
    diff = read("agent.diff")
    files = sorted(set(re.findall(r"^\+\+\+ b/(\S+)", diff, re.M)))
    return {
        "case": case, "arm": arm, "grade": grade,
        "contaminated": "yes" if hits else "no",
        "contamination_hits": " ".join(hits),
        "exposure_hits": " ".join(exposure),
        "end": end, "exit_code": exit_code, "tries": read("tries", "1"),
        "wall_s": wall,
        "turns": res.get("num_turns", ""),
        "tool_calls": len(calls),
        "input_tokens": usage.get("input_tokens", ""),
        "cache_creation_tokens": usage.get("cache_creation_input_tokens", ""),
        "cache_read_tokens": usage.get("cache_read_input_tokens", ""),
        "output_tokens": usage.get("output_tokens", ""),
        "cost_usd": round(res["total_cost_usd"], 4) if res.get("total_cost_usd") is not None else "",
        "skills_invoked": " ".join(s for s in skills if s),
        "guidance_touched": " ".join(read_guidance),
        "files_changed": " ".join(files),
        "bash_calls": tool_names.count("Bash"),
    }


def main():
    if sys.argv[1] == "--is-rate-limited":
        sys.exit(0 if is_rate_limited(sys.argv[2], sys.argv[3]) else 1)
    store = sys.argv[1]
    out = sys.argv[sys.argv.index("--out") + 1]
    arms = sorted(a for a in os.listdir(store) if os.path.isdir(os.path.join(store, a)) and len(a) == 1)
    cases = sorted({c for a in arms for c in os.listdir(os.path.join(store, a))
                    if os.path.isdir(os.path.join(store, a, c)) and ".ratelimited." not in c})
    rows = [run_row(store, a, c) for c in cases for a in arms if os.path.isdir(os.path.join(store, a, c))]
    with open(out + ".csv", "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)

    by = {(r["case"], r["arm"]): r for r in rows}
    md = ["| Case | A grade | B grade | A wall s | B wall s | A turns | B turns | A cost $ | B cost $ | A out tok | B out tok | Contaminated (A/B) |",
          "| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |"]
    for c in cases:
        a, b = by.get((c, "A"), {}), by.get((c, "B"), {})
        md.append("| `%s` | %s | %s | %s | %s | %s | %s | %s | %s | %s | %s | %s/%s |" % (
            c, a.get("grade", ""), b.get("grade", ""), a.get("wall_s", ""), b.get("wall_s", ""),
            a.get("turns", ""), b.get("turns", ""), a.get("cost_usd", ""), b.get("cost_usd", ""),
            a.get("output_tokens", ""), b.get("output_tokens", ""),
            a.get("contaminated", ""), b.get("contaminated", "")))
    md += ["", "| Arm | Clean runs | PASS (clean) | Contaminated | Wall s total | Wall s median | Turns median | Cost $ total | Output tokens total |",
           "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |"]

    def med(xs):
        xs = sorted(x for x in xs if x != "")
        if not xs:
            return ""
        n = len(xs)
        return xs[n // 2] if n % 2 else round((xs[n // 2 - 1] + xs[n // 2]) / 2, 1)

    for arm in arms:
        rs = [r for r in rows if r["arm"] == arm]
        clean = [r for r in rs if r["contaminated"] == "no"]
        num = lambda k: [r[k] for r in rs if r[k] != ""]
        md.append("| %s | %d | %d/%d | %d | %.0f | %s | %s | %.2f | %d |" % (
            arm, len(clean), sum(r["grade"] == "PASS" for r in clean), len(clean),
            len(rs) - len(clean), sum(num("wall_s")), med(num("wall_s")), med(num("turns")),
            sum(num("cost_usd")), sum(num("output_tokens"))))
    with open(out + ".md", "w") as f:
        f.write("\n".join(md) + "\n")
    print("\n".join(md))


if __name__ == "__main__":
    main()
