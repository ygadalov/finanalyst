"""Independent FARM 3.9 checks on parsed lines, plus exploratory v4 variants."""

import math
from collections import Counter

from statistics import mean

profit = ("EBIT%", "ROS", "ROE")


def clamp(x, a=0, b=1):
    return min(b, max(a, x))


def grade(s):
    return "FEDCBA"[sum(s >= v for v in (25, 40, 55, 70, 85))]


def div(x, y):
    return x / y if x is not None and y else None


def issue(v):
    a = v.get(1600)
    if a is None:
        a = (
            sum(v.get(k) or 0 for k in (1100, 1200))
            if any(v.get(k) is not None for k in (1100, 1200))
            else v.get(1700)
        )
    if not a:
        return "no-assets"
    if not any(v.get(k) for k in (2110, 2300, 2400, 4100, 4200, 4300)):
        return "no-operations"


def model(v, prev, params):
    def avg(k):
        x = v.get(k)
        return (
            mean([x, prev[k]])
            if x is not None and prev.get(k) is not None and issue(prev) != "no-assets"
            else x
        )

    ca, inv, cl, e, l, s, op, intx, np, cf, cx = [
        v.get(k)
        for k in (1200, 1210, 1500, 1300, 1400, 2110, 2200, 2330, 2400, 4100, 4221)
    ]
    debt = l + cl if None not in (l, cl) else None
    eq = avg(1300)
    raw = {
        "QR": div(ca - (inv or 0) if ca is not None else None, cl),
        "D/E": div(debt, e) if (e or 0) > 0 and (debt or 0) >= 0 else None,
        "ICR": div(max(0, op) if op is not None else None, abs(intx or 0)),
        "EBIT%": div(op, s),
        "ROS": div(np, s),
        "ROE": div(np, eq) if (eq or 0) > 0 else None,
        "OCF/D": 0 if (cf or 0) < 0 else div(cf, debt),
        "OCF/CX": 0 if (cf or 0) < 0 else div(cf, abs(cx or 0)),
        "ATR": div(s, avg(1600)),
        "RTR": div(s, avg(1230)),
    }
    n = {}
    cat = Counter()
    live = Counter()
    for k, p in params.items():
        cat[p["cat"]] += p["weight"]
        x = raw[k]
        opt = p["opt"]
        if not s and k in ("ATR", "RTR", "ROS", "EBIT%"):
            continue
        if x is None:
            if k in ("ROE", "D/E"):
                z = 0
            elif (
                k == "OCF/CX"
                or k == "QR"
                and not cl
                or k == "ICR"
                and not intx
                or k == "RTR"
                and avg(1230) == 0
            ):
                z = 1
            else:
                continue
        elif k == "D/E":
            z = (p["max"] - x) / (p["max"] - opt)
        elif "threshold" in p:
            t = p["threshold"]
            z = (
                0.3 * (x - p["min"]) / (t - p["min"])
                if x <= t
                else 0.3 + 0.7 * (x - t) / (opt - t)
            )
        else:
            z = (x - p["min"]) / (opt - p["min"])
        n[k] = clamp(z)
        live[p["cat"]] += p["weight"]
    w = {
        k: params[k]["weight"] * cat[c] / live[c] / sum(cat[j] for j in live)
        for k in n
        for c in [params[k]["cat"]]
    }
    base = sum(w[k] * n[k] * 100 for k in n)
    return raw, n, w, base, min(base, 39) if e is not None and e <= 0 else base


def patterns(raw, n):
    bounds = {k for k in ("ROE", "D/E") if raw[k] is None}

    def low(keys):
        return all(k not in bounds and n.get(k, 1) < 0.5 for k in keys.split())

    flags = [
        low("QR D/E OCF/D"),
        low("EBIT% ROS ATR"),
        low("OCF/D OCF/CX") and (raw["ROS"] or 0) > 0,
        low("OCF/CX D/E ATR"),
        low("QR RTR OCF/D"),
        low("D/E ICR"),
        low("EBIT% ROS ROE") and n.get("OCF/D", 0) >= 0.5,
        low("RTR ROS QR") and n.get("ATR", 0) >= 0.5,
    ]
    critical = bounds or flags[0] or any(n.get(k, 1) < 0.15 for k in profit)
    priority = (
        "critical"
        if critical
        else (
            "high"
            if any(flags) or sum(z < 0.3 for z in n.values()) >= 2
            else "medium" if min(n.values()) < 0.5 else "info"
        )
    )
    return {f"P{i}" for i, x in enumerate(flags, 1) if x}, priority


def audit(d):
    counts = Counter()
    streak = Counter()
    last_inn = None
    previous_base = {}
    before_cap = {}

    def check(a, b):
        if a != b and not (
            isinstance(a, (float, int))
            and isinstance(b, (float, int))
            and math.isclose(a, b, abs_tol=1e-8, rel_tol=1e-10)
        ):
            raise ValueError((inn, y, key, a, b))

    for r in sorted(d["rows"], key=lambda t: (t["inn"], t["y"])):
        inn, y = r["inn"], r["y"]
        key = "period"
        if inn != last_inn:
            prev = {}
            streak.clear()
        v = {
            int(k): a.get(y)
            for form in d["companies"][inn]["data"].values()
            for k, a in form["values"].items()
            if k.isdigit()
        }
        last_inn = inn
        check(issue(v), r["issue"])
        for key, profile in d["profiles"].items():
            entry = r["scores"][key]
            fact = entry["fact"]
            check(fact is None, bool(issue(v)))
            if not fact:
                streak[key] = 0
                continue
            params = profile["indicators"]
            raw, n, w, b, base = model(v, prev, params)
            for k, x in raw.items():
                check(x, r["raw"][k])
            check(set(n), {a["key"] for a in fact["results"]})
            for a in fact["results"]:
                k = a["key"]
                check(n[k], a["norm"])
                check(w[k], a["adjWeight"])
                counts["norms"] += 1
            # v3.9 recalculates the previous base without an opening period.
            prior = model(prev, {}, params) if not issue(prev) else None

            def delta(x, j, previous=prior):
                return clamp(0.3 * (x - previous[j]), -5, 5) if previous else 0

            score = clamp(base + delta(base, 4), 0, 100)
            check(base, fact["baseScore"])
            check(delta(base, 4), fact["delta"])
            check(score, fact["finalScore"])
            check(grade(score), fact["grade"]["grade"])
            check(score, entry["scenario"])
            pats, priority = patterns(raw, n)
            rec = entry["rec"]
            check(pats, {a["id"] for a in rec["activePatterns"]})
            check(priority, rec["overallPriority"])
            counts["scores"] += 1
            if prior:
                alternative = clamp(
                    base + clamp(0.3 * (base - previous_base[key]), -5, 5), 0, 100
                )
                counts["delta alternative"] += int(abs(score - alternative) > 1e-7)
                counts["grade alternative"] += int(grade(alternative) != grade(score))
            previous_base[key] = base
            if prev.get(1300) and prev.get(1600) and v.get(1600):

                def change(k):
                    return (v.get(k) or 0) - (prev.get(k) or 0)

                paid = (v.get(2400) or 0) - change(1370) - change(1360)
                earned = sum(v.get(k) or 0 for k in (4100, 4214, 4221))
                erosion = (
                    paid > max(0, earned, 0.01 * prev[1300])
                    and v[1300] / v[1600] < prev[1300] / prev[1600]
                )
            else:
                erosion = False
            streak[key] = streak[key] + 1 if "P3" in pats else 0

            def experiment(m):
                _, norm, weights, uncapped, _ = m
                pen = (
                    sum(norm.get(k, 0) * weights.get(k, 0) * 50 for k in profit)
                    * (1 - clamp((v.get(4100) or 0) / v[2400]))
                    * min(1, streak[key] / 3)
                    if streak[key]
                    else 0
                )
                return pen, 39 if v[1300] <= 0 else 70 if erosion else 100

            pen, cap = experiment((raw, n, w, b, base))
            counts["pen " + key] += int(pen > 0)
            if key != "universal":
                continue
            counts["P9"] += int(erosion)
            counts["P3"] += int("P3" in pats)
            alt = {**params, "D/E": dict(params["D/E"], opt=1.5, max=3)}
            m = model(v, prev, alt)
            old = model(prev, {}, alt) if prior else None
            capped = min(b, cap)
            historical = min(prior[3], before_cap[key]) if prior else capped
            before_cap[key] = cap
            for name, x in [
                ("D5", capped + clamp(0.3 * (capped - historical), -5, 5) - pen),
                ("M1", min(cap, b + delta(b, 3) - pen)),
                ("M4", m[4] + delta(m[4], 4, old)),
                ("both", min(cap, m[3] + delta(m[3], 3, old) - experiment(m)[0])),
            ]:
                x = clamp(x, 0, 100)
                counts[name + " score"] += int(abs(x - score) > 1e-7)
                counts[name + " grade"] += int(grade(x) != grade(score))
                if name == "M1" and grade(x) != grade(score):
                    print(inn, y, round(score, 3), round(x, 3))
            for k, x in raw.items():
                if x is None:
                    continue
                p = params[k]
                opt = p["opt"]
                t = p.get("threshold")
                lo = (
                    (opt + p["max"]) / 2
                    if k == "D/E"
                    else t + 2 * (opt - t) / 7 if t else (p["min"] + opt) / 2
                )

                def color(a, h):
                    if k == "D/E":
                        return 2 if x <= h else int(x <= 1.5 * h)
                    return 2 if a <= x <= 1.5 * h else int(x >= a * 0.5)

                counts["cells"] += 1
                counts["T4"] += int(
                    color(*d["good"][k]) != color(0, lo)
                    if k == "D/E"
                    else color(*d["good"][k]) != color(lo, opt)
                )
        prev = v
    print(dict(counts))
