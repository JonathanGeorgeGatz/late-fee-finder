#!/usr/bin/env python3
"""THE LATE FEE FINDER — independent rival implementation, written from SPEC.md.
usage: checker.py bills.csv payments.csv [graceDays slackDays forgiveCents]
prints the cmp JSON (the cross-impl comparison shape)."""
import sys, json, re, csv, io, datetime as dt

CATS = {"supplies":"Supplies","services":"Services","rent":"Rent","utilities":"Utilities",
        "insurance":"Insurance","equipment":"Equipment","late fee":"Late fee","other":"Other"}
AMT = re.compile(r"^\$?\s*(\d{1,3}(?:,\d{3})*|\d+)(?:\.(\d{1,2}))?$")

def amount(s):
    m = AMT.match(s.strip())
    if not m: return None
    cents = int(m.group(1).replace(",", "")) * 100 + int(((m.group(2) or "") + "00")[:2])
    return cents if cents > 0 else None

def date(s):
    s = s.strip()
    if not re.match(r"^\d{4}-\d{2}-\d{2}$", s): return None
    try: d = dt.date.fromisoformat(s)
    except ValueError: return None
    return d.toordinal()

def terms(s):
    t = re.sub(r"\s+", " ", s.strip()).lower()
    if t == "due on receipt": return (0, 0, 0)        # (net, disc, win)
    m = re.match(r"^net (\d{1,3})$", t)
    if m:
        n = int(m.group(1))
        return (n, 0, 0) if 1 <= n <= 120 else None
    m = re.match(r"^(\d)/(\d{1,3}) net (\d{1,3})$", t)
    if m:
        D, K, N = int(m.group(1)), int(m.group(2)), int(m.group(3))
        if 1 <= D <= 9 and K >= 1 and 1 <= N <= 120 and K < N: return (N, D, K)
    return None

def rows_of(text):
    out = []
    phys = text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    for i, raw in enumerate(phys, start=1):
        if raw.strip() == "": continue
        rec = next(csv.reader(io.StringIO(raw)))
        out.append((i, rec))
    return out

def read_table(text, wanted, file, refusals):
    rows = rows_of(text)
    if not rows: return [], 0
    header = [h.strip().lower() for h in rows[0][1]]
    idx = {}
    for name in wanted:
        if name.lower() not in header:
            refusals.append((file, rows[0][0], "header is missing required columns")); return [], 0
        idx[name] = header.index(name.lower())
    kept, total = [], 0
    for lineno, rec in rows[1:]:
        total += 1
        if len(rec) != len(rows[0][1]):
            refusals.append((file, lineno, "field count mismatch")); continue
        kept.append((lineno, [rec[idx[n]] for n in wanted]))
    return kept, total

def pct4(leak, billed):
    if billed == 0: return 0.0
    num = leak * 1000000
    q, r = divmod(num, billed)
    if 2 * r >= billed: q += 1
    return q / 10000.0

def run(bills_text, pay_text, grace, slack, forgive, _shuffled=False):
    refusals = []
    braw, b_total = read_table(bills_text, ["Bill","Vendor","Bill Date","Terms","Amount","Category"], "bills", refusals)
    praw, p_total = read_table(pay_text, ["Payment","Date","Vendor","Amount","Bill"], "payments", refusals)

    valid_b = []
    for lineno, (bid, vendor, bds, ts, amts, cats) in braw:
        bid, vendor = bid.strip(), vendor.strip()
        bd, tm, amt = date(bds), terms(ts), amount(amts)
        cat = CATS.get(cats.strip().lower())
        if not bid: refusals.append(("bills", lineno, "blank bill id")); continue
        if not vendor: refusals.append(("bills", lineno, "blank vendor")); continue
        if bd is None: refusals.append(("bills", lineno, "bad date")); continue
        if tm is None: refusals.append(("bills", lineno, "unreadable terms")); continue
        if amt is None: refusals.append(("bills", lineno, "bad amount")); continue
        if cat is None: refusals.append(("bills", lineno, "unknown category")); continue
        if cat == "Late fee" and tm[1] > 0:
            refusals.append(("bills", lineno, "late fee with discount terms")); continue
        valid_b.append({"id": bid, "vendor": vendor, "bd": bd, "tm": tm, "amt": amt, "cat": cat})
    groups = {}
    for b in valid_b: groups.setdefault(b["id"], []).append(b)
    kept_b, held_b = [], []
    for bid, g in groups.items():
        g.sort(key=lambda b: (b["bd"], b["vendor"], b["amt"],
                              "%d/%d/%d" % (b["tm"][1], b["tm"][2], b["tm"][0]), b["cat"]))
        kept_b.append(g[0]); held_b.extend(g[1:])
    kept_b.sort(key=lambda b: b["id"])

    valid_p = []
    for lineno, (pid, ds, vendor, amts, ref) in praw:
        pid, vendor, ref = pid.strip(), vendor.strip(), ref.strip()
        pd, amt = date(ds), amount(amts)
        if not pid: refusals.append(("payments", lineno, "blank payment id")); continue
        if not vendor: refusals.append(("payments", lineno, "blank vendor")); continue
        if pd is None: refusals.append(("payments", lineno, "bad date")); continue
        if amt is None: refusals.append(("payments", lineno, "bad amount")); continue
        valid_p.append({"id": pid, "pd": pd, "vendor": vendor, "amt": amt, "ref": ref})
    pgroups = {}
    for p in valid_p: pgroups.setdefault(p["id"], []).append(p)
    kept_p, held_p = [], []
    for pid, g in pgroups.items():
        g.sort(key=lambda p: (p["pd"], p["vendor"], p["amt"], p["ref"]))
        kept_p.append(g[0]); held_p.extend(g[1:])
    kept_p.sort(key=lambda p: (p["pd"], p["id"]))

    bindex = {b["id"]: b for b in kept_b}
    parked, applied = [], {}
    for p in kept_p:
        b = bindex.get(p["ref"])
        if not p["ref"] or b is None or b["vendor"] != p["vendor"]:
            parked.append(p); continue
        applied.setdefault(p["ref"], []).append(p)

    as_of = None
    for p in kept_p: as_of = p["pd"] if as_of is None else max(as_of, p["pd"])
    for b in kept_b: as_of = b["bd"] if as_of is None else max(as_of, b["bd"])

    findings = []
    late_fees = discount_left = over_paid = discount_taken = owed = 0
    cnt = dict(latefee=0, discountleft=0, overpaid=0, paidlate=0, short=0,
               unpaidoverdue=0, discounttaken=0, chronicvendors=0)
    late_by_vendor = {}

    for b in kept_b:
        if b["cat"] == "Late fee":
            late_fees += b["amt"]; cnt["latefee"] += 1
            findings.append(["LATE FEE BILLED", b["id"], b["vendor"], b["amt"]])
            continue
        pays = applied.get(b["id"], [])
        final_paid = sum(p["amt"] for p in pays)
        net, D, K = b["tm"]
        due = b["bd"] + net
        discounted = win_end = paid_by_window = 0
        if D > 0:
            discounted = b["amt"] - ((b["amt"] * D + 50) // 100)
            win_end = b["bd"] + K + slack
            paid_by_window = sum(p["amt"] for p in pays if p["pd"] <= win_end)
        target = discounted if (D > 0 and paid_by_window >= discounted) else b["amt"]
        settled, cum = None, 0
        for p in pays:
            cum += p["amt"]
            if cum >= target: settled = p["pd"]; break

        if final_paid > b["amt"]:
            over = final_paid - b["amt"]; over_paid += over; cnt["overpaid"] += 1
            findings.append(["OVERPAID", b["id"], b["vendor"], over]); continue
        if D > 0 and paid_by_window >= b["amt"]:
            left = b["amt"] - discounted; discount_left += left; cnt["discountleft"] += 1
            findings.append(["DISCOUNT LEFT", b["id"], b["vendor"], left]); continue
        if settled is not None and settled > due + grace:
            cnt["paidlate"] += 1
            late_by_vendor[b["vendor"]] = late_by_vendor.get(b["vendor"], 0) + 1
            findings.append(["PAID LATE", b["id"], b["vendor"], 0]); continue
        if settled is None and final_paid > 0 and (target - final_paid) > forgive:
            sh = target - final_paid; owed += sh; cnt["short"] += 1
            findings.append(["SHORT PAID", b["id"], b["vendor"], sh]); continue
        if final_paid == 0 and as_of is not None and as_of > due + grace:
            owed += b["amt"]; cnt["unpaidoverdue"] += 1
            findings.append(["UNPAID OVERDUE", b["id"], b["vendor"], b["amt"]]); continue
        if D > 0 and target == discounted and settled is not None:
            discount_taken += b["amt"] - discounted; cnt["discounttaken"] += 1

    cnt["chronicvendors"] = sum(1 for v, n in late_by_vendor.items() if n >= 3)

    billed = sum(b["amt"] for b in kept_b)
    parked_ids = set(id(p) for p in parked)
    paid_total = sum(p["amt"] for p in kept_p if id(p) not in parked_ids)
    leak = late_fees + discount_left + over_paid
    leak_pct = pct4(leak, billed)
    banner = "GREEN" if leak == 0 else ("RED" if leak_pct > 1.0 else "AMBER")

    ref_b = sum(1 for r in refusals if r[0] == "bills")
    ref_p = sum(1 for r in refusals if r[0] == "payments")
    refusal_ok = (b_total == 0 or ref_b <= b_total * 0.10) and (p_total == 0 or ref_p <= p_total * 0.10)
    ties_ok = sum(f[3] for f in findings if f[0] in ("LATE FEE BILLED", "DISCOUNT LEFT", "OVERPAID")) == leak
    conservation_ok = (len(kept_b) + len(held_b) + ref_b == b_total) and \
                      (len(kept_p) + len(held_p) + ref_p == p_total)
    shuffle_ok = True
    if not _shuffled:
        sb, sp = shuffle_csv(bills_text, 13), shuffle_csv(pay_text, 17)
        s = run(sb, sp, grace, slack, forgive, _shuffled=True)
        shuffle_ok = (s["billed"] == billed and s["leak"] == leak and s["paidTotal"] == paid_total
                      and s["owedVendors"] == owed and s["discountTaken"] == discount_taken
                      and s["counts"]["paidlate"] == cnt["paidlate"]
                      and s["counts"]["short"] == cnt["short"]
                      and s["counts"]["unpaidoverdue"] == cnt["unpaidoverdue"])
    trusted = refusal_ok and ties_ok and conservation_ok and shuffle_ok

    out_findings = sorted([f[:4] for f in findings], key=lambda f: (f[0], f[1]))
    iso = dt.date.fromordinal(as_of).isoformat() if as_of is not None else ""
    return {
        "billed": billed, "paidTotal": paid_total, "leak": leak, "leakPct": leak_pct,
        "lateFees": late_fees, "discountLeft": discount_left, "overpaid": over_paid,
        "discountTaken": discount_taken, "owedVendors": owed,
        "banner": banner if trusted else "WITHHELD", "asOf": iso,
        "counts": {"latefee": cnt["latefee"], "discountleft": cnt["discountleft"],
                   "overpaid": cnt["overpaid"], "paidlate": cnt["paidlate"], "short": cnt["short"],
                   "unpaidoverdue": cnt["unpaidoverdue"], "discounttaken": cnt["discounttaken"],
                   "chronicvendors": cnt["chronicvendors"], "refusedBills": ref_b,
                   "refusedPayments": ref_p, "heldBills": len(held_b), "heldPayments": len(held_p),
                   "parkedPayments": len(parked), "keptBills": len(kept_b), "keptPayments": len(kept_p)},
        "findings": out_findings if trusted else [],
        "audit": {"refusalShareOk": refusal_ok, "tiesOk": ties_ok,
                  "conservationOk": conservation_ok, "shuffleOk": shuffle_ok, "trusted": trusted},
    }

def shuffle_csv(text, seed):
    lines = [l for l in text.replace("\r\n", "\n").replace("\r", "\n").split("\n") if l.strip() != ""]
    if len(lines) < 3: return text
    head, rows = lines[0], lines[1:]
    s = seed & 0xFFFFFFFF
    def rnd():
        nonlocal s
        s = (s * 1664525 + 1013904223) & 0xFFFFFFFF
        return s / 4294967296.0
    for i in range(len(rows) - 1, 0, -1):
        j = int(rnd() * (i + 1))
        rows[i], rows[j] = rows[j], rows[i]
    return "\n".join([head] + rows)

if __name__ == "__main__":
    bills = open(sys.argv[1]).read(); pays = open(sys.argv[2]).read()
    g = int(sys.argv[3]) if len(sys.argv) > 3 else 3
    sl = int(sys.argv[4]) if len(sys.argv) > 4 else 1
    fo = int(sys.argv[5]) if len(sys.argv) > 5 else 500
    print(json.dumps(run(bills, pays, g, sl, fo), sort_keys=True))
