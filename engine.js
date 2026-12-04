/* THE LATE FEE FINDER — engine (EP49). Pure function, no DOM, no network.
   window.ENGINE.audit(billsCsv, paymentsCsv, dials) -> report  (also exports for node). */
(function (root) {
  "use strict";

  var CATS = { supplies: "Supplies", services: "Services", rent: "Rent", utilities: "Utilities",
               insurance: "Insurance", equipment: "Equipment", "late fee": "Late fee", other: "Other" };
  var AMT = /^\$?\s*(\d{1,3}(?:,\d{3})*|\d+)(?:\.(\d{1,2}))?$/;

  function parseAmount(s) {
    var m = AMT.exec(String(s).trim());
    if (!m) return null;
    var cents = parseInt(m[1].replace(/,/g, ""), 10) * 100 + parseInt(((m[2] || "") + "00").slice(0, 2), 10);
    return cents > 0 ? cents : null;
  }
  function parseDate(s) {
    s = String(s).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
    var y = +s.slice(0, 4), mo = +s.slice(5, 7), d = +s.slice(8, 10);
    if (mo < 1 || mo > 12) return null;
    var dim = [31, (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1];
    if (d < 1 || d > dim) return null;
    return Math.round(Date.UTC(y, mo - 1, d) / 86400000); // day ordinal
  }
  function dayToIso(n) {
    var dt = new Date(n * 86400000);
    return dt.toISOString().slice(0, 10);
  }
  function parseTerms(s) {
    var t = String(s).trim().replace(/\s+/g, " ").toLowerCase();
    if (t === "due on receipt") return { net: 0, disc: 0, win: 0 };
    var m = /^net (\d{1,3})$/.exec(t);
    if (m) { var n = +m[1]; return (n >= 1 && n <= 120) ? { net: n, disc: 0, win: 0 } : null; }
    m = /^(\d)\/(\d{1,3}) net (\d{1,3})$/.exec(t);
    if (m) {
      var D = +m[1], K = +m[2], N = +m[3];
      if (D >= 1 && D <= 9 && K >= 1 && N >= 1 && N <= 120 && K < N) return { net: N, disc: D, win: K };
    }
    return null;
  }
  // RFC-ish CSV: our files never hold embedded newlines, so parse line by line (physical line numbers).
  function parseCsvLine(line) {
    var out = [], cur = "", inQ = false;
    for (var i = 0; i < line.length; i++) {
      var ch = line[i];
      if (inQ) {
        if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else inQ = false; }
        else cur += ch;
      } else if (ch === '"') inQ = true;
      else if (ch === ",") { out.push(cur); cur = ""; }
      else cur += ch;
    }
    out.push(cur);
    return out;
  }
  function readTable(text, wanted, file, refusals) {
    var lines = String(text).replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
    var rows = [], header = null, headerLen = 0, idx = {}, dataRows = 0;
    for (var i = 0; i < lines.length; i++) {
      if (lines[i].trim() === "") continue;
      var rec = parseCsvLine(lines[i]);
      if (!header) {
        header = rec.map(function (h) { return h.trim().toLowerCase(); });
        headerLen = rec.length;
        for (var w = 0; w < wanted.length; w++) {
          var at = header.indexOf(wanted[w].toLowerCase());
          if (at < 0) { refusals.push([file, i + 1, "header is missing required columns"]); return { rows: [], dataRows: 0 }; }
          idx[wanted[w]] = at;
        }
        continue;
      }
      dataRows++;
      if (rec.length !== headerLen) { refusals.push([file, i + 1, "field count mismatch"]); continue; }
      var picked = {};
      for (var w2 = 0; w2 < wanted.length; w2++) picked[wanted[w2]] = rec[idx[wanted[w2]]];
      rows.push({ line: i + 1, f: picked });
    }
    return { rows: rows, dataRows: dataRows };
  }

  function roundPct4(leak, billed) {
    if (billed === 0) return 0;
    // 4 dp half-up on the percentage value (leak/billed*100)
    var num = leak * 1000000, q = Math.floor(num / billed), r = num - q * billed;
    if (2 * r >= billed) q += 1;
    return q / 10000;
  }

  function audit(billsCsv, paymentsCsv, dials) {
    dials = dials || {};
    var grace = "graceDays" in dials ? dials.graceDays : 3;
    var slack = "slackDays" in dials ? dials.slackDays : 1;
    var forgive = "forgiveCents" in dials ? dials.forgiveCents : 500;

    var refusals = [];
    var bt = readTable(billsCsv, ["Bill", "Vendor", "Bill Date", "Terms", "Amount", "Category"], "bills", refusals);
    var pt = readTable(paymentsCsv, ["Payment", "Date", "Vendor", "Amount", "Bill"], "payments", refusals);

    // ---- bills: validate ----
    var validB = [];
    bt.rows.forEach(function (r) {
      var f = r.f;
      var id = f["Bill"].trim(), vendor = f["Vendor"].trim();
      var bd = parseDate(f["Bill Date"]), terms = parseTerms(f["Terms"]);
      var amt = parseAmount(f["Amount"]);
      var catKey = f["Category"].trim().toLowerCase();
      var cat = CATS.hasOwnProperty(catKey) ? CATS[catKey] : null;
      if (!id) return refusals.push(["bills", r.line, "blank bill id"]);
      if (!vendor) return refusals.push(["bills", r.line, "blank vendor"]);
      if (bd === null) return refusals.push(["bills", r.line, "bad date"]);
      if (!terms) return refusals.push(["bills", r.line, "unreadable terms"]);
      if (amt === null) return refusals.push(["bills", r.line, "bad amount"]);
      if (!cat) return refusals.push(["bills", r.line, "unknown category"]);
      if (cat === "Late fee" && terms.disc > 0) return refusals.push(["bills", r.line, "late fee with discount terms"]);
      validB.push({ id: id, vendor: vendor, bd: bd, terms: terms, amt: amt, cat: cat, line: r.line });
    });
    // held: repeated Bill id -> keep row sorting first by (Bill Date, Vendor, Amount, Terms(raw normalized), Category)
    var byId = {};
    validB.forEach(function (b) { (byId[b.id] = byId[b.id] || []).push(b); });
    var keptBills = [], heldBills = [];
    Object.keys(byId).forEach(function (id) {
      var g = byId[id];
      g.sort(function (a, b2) {
        if (a.bd !== b2.bd) return a.bd - b2.bd;
        if (a.vendor !== b2.vendor) return a.vendor < b2.vendor ? -1 : 1;
        if (a.amt !== b2.amt) return a.amt - b2.amt;
        var ta = a.terms.disc + "/" + a.terms.win + "/" + a.terms.net, tb = b2.terms.disc + "/" + b2.terms.win + "/" + b2.terms.net;
        if (ta !== tb) return ta < tb ? -1 : 1;
        if (a.cat !== b2.cat) return a.cat < b2.cat ? -1 : 1;
        return 0;
      });
      keptBills.push(g[0]);
      for (var i = 1; i < g.length; i++) heldBills.push(g[i]);
    });
    keptBills.sort(function (a, b2) { return a.id < b2.id ? -1 : a.id > b2.id ? 1 : 0; }); // canonical

    // ---- payments: validate ----
    var validP = [];
    pt.rows.forEach(function (r) {
      var f = r.f;
      var id = f["Payment"].trim(), vendor = f["Vendor"].trim(), ref = f["Bill"].trim();
      var pd = parseDate(f["Date"]), amt = parseAmount(f["Amount"]);
      if (!id) return refusals.push(["payments", r.line, "blank payment id"]);
      if (!vendor) return refusals.push(["payments", r.line, "blank vendor"]);
      if (pd === null) return refusals.push(["payments", r.line, "bad date"]);
      if (amt === null) return refusals.push(["payments", r.line, "bad amount"]);
      validP.push({ id: id, pd: pd, vendor: vendor, amt: amt, ref: ref, line: r.line });
    });
    var pById = {};
    validP.forEach(function (p) { (pById[p.id] = pById[p.id] || []).push(p); });
    var keptPays = [], heldPays = [];
    Object.keys(pById).forEach(function (id) {
      var g = pById[id];
      g.sort(function (a, b2) {
        if (a.pd !== b2.pd) return a.pd - b2.pd;
        if (a.vendor !== b2.vendor) return a.vendor < b2.vendor ? -1 : 1;
        if (a.amt !== b2.amt) return a.amt - b2.amt;
        if (a.ref !== b2.ref) return a.ref < b2.ref ? -1 : 1;
        return 0;
      });
      keptPays.push(g[0]);
      for (var i = 1; i < g.length; i++) heldPays.push(g[i]);
    });
    keptPays.sort(function (a, b2) {
      if (a.pd !== b2.pd) return a.pd - b2.pd;
      return a.id < b2.id ? -1 : a.id > b2.id ? 1 : 0;
    }); // canonical payment order

    var billIndex = {};
    keptBills.forEach(function (b) { billIndex[b.id] = b; });
    var parked = [], applied = {};
    keptPays.forEach(function (p) {
      var b = billIndex[p.ref];
      if (!p.ref || !b || b.vendor !== p.vendor) { parked.push(p); return; }
      (applied[p.ref] = applied[p.ref] || []).push(p);
    });

    // asOf = latest kept payment date or kept bill date
    var asOf = null;
    keptPays.forEach(function (p) { if (asOf === null || p.pd > asOf) asOf = p.pd; });
    keptBills.forEach(function (b) { if (asOf === null || b.bd > asOf) asOf = b.bd; });

    // ---- per-bill judgment ----
    var findings = [];          // [type, id, vendor, cents, extra]
    var lateFees = 0, discountLeft = 0, overpaid = 0, discountTaken = 0, owedVendors = 0;
    var cnt = { latefee: 0, discountleft: 0, overpaid: 0, paidlate: 0, short: 0, unpaidoverdue: 0,
                discounttaken: 0, chronicvendors: 0 };
    var lateByVendor = {}, feeByVendor = {};
    var takenList = [];

    keptBills.forEach(function (b) {
      if (b.cat === "Late fee") {
        lateFees += b.amt; cnt.latefee++;
        feeByVendor[b.vendor] = (feeByVendor[b.vendor] || 0) + b.amt;
        findings.push(["LATE FEE BILLED", b.id, b.vendor, b.amt, {}]);
        return;
      }
      var pays = applied[b.id] || [];
      var finalPaid = 0;
      pays.forEach(function (p) { finalPaid += p.amt; });
      var dueDate = b.bd + b.terms.net;
      var discounted = 0, windowEnd = 0, paidByWindow = 0;
      if (b.terms.disc > 0) {
        discounted = b.amt - Math.floor((b.amt * b.terms.disc) / 100 + 0.5);
        windowEnd = b.bd + b.terms.win + slack;
        pays.forEach(function (p) { if (p.pd <= windowEnd) paidByWindow += p.amt; });
      }
      var target = (b.terms.disc > 0 && paidByWindow >= discounted) ? discounted : b.amt;
      var settled = null, cum = 0;
      for (var i = 0; i < pays.length; i++) { cum += pays[i].amt; if (cum >= target) { settled = pays[i].pd; break; } }

      if (finalPaid > b.amt) {
        var over = finalPaid - b.amt;
        overpaid += over; cnt.overpaid++;
        findings.push(["OVERPAID", b.id, b.vendor, over, {}]);
        return;
      }
      if (b.terms.disc > 0 && paidByWindow >= b.amt) {
        var left = b.amt - discounted;
        discountLeft += left; cnt.discountleft++;
        findings.push(["DISCOUNT LEFT", b.id, b.vendor, left, {}]);
        return;
      }
      if (settled !== null && settled > dueDate + grace) {
        cnt.paidlate++;
        lateByVendor[b.vendor] = (lateByVendor[b.vendor] || 0) + 1;
        findings.push(["PAID LATE", b.id, b.vendor, 0, { daysLate: settled - dueDate }]);
        return;
      }
      if (settled === null && finalPaid > 0 && (target - finalPaid) > forgive) {
        var sh = target - finalPaid;
        owedVendors += sh; cnt.short++;
        findings.push(["SHORT PAID", b.id, b.vendor, sh, {}]);
        return;
      }
      if (finalPaid === 0 && asOf > dueDate + grace) {
        owedVendors += b.amt; cnt.unpaidoverdue++;
        findings.push(["UNPAID OVERDUE", b.id, b.vendor, b.amt, { daysOverdue: asOf - dueDate }]);
        return;
      }
      if (b.terms.disc > 0 && target === discounted && settled !== null) {
        var sv = b.amt - discounted;
        discountTaken += sv; cnt.discounttaken++;
        takenList.push([b.id, b.vendor, sv]);
      }
    });

    var chronic = [];
    Object.keys(lateByVendor).forEach(function (v) {
      if (lateByVendor[v] >= 3) chronic.push({ vendor: v, lateCount: lateByVendor[v], feeCents: feeByVendor[v] || 0 });
    });
    chronic.sort(function (a, b2) { return a.vendor < b2.vendor ? -1 : 1; });
    cnt.chronicvendors = chronic.length;

    var billed = 0; keptBills.forEach(function (b) { billed += b.amt; });
    var paidTotal = 0; keptPays.forEach(function (p) { if (parked.indexOf(p) < 0) paidTotal += p.amt; });
    var leak = lateFees + discountLeft + overpaid;
    var leakPct = roundPct4(leak, billed);
    var banner = leak === 0 ? "GREEN" : (leakPct > 1.0 ? "RED" : "AMBER");

    // ---- self-audit ----
    var refB = refusals.filter(function (r) { return r[0] === "bills"; }).length;
    var refP = refusals.filter(function (r) { return r[0] === "payments"; }).length;
    var refusalShareOk = (bt.dataRows === 0 || refB <= bt.dataRows * 0.10) &&
                         (pt.dataRows === 0 || refP <= pt.dataRows * 0.10);
    var tiesSum = 0;
    findings.forEach(function (f) {
      if (f[0] === "LATE FEE BILLED" || f[0] === "DISCOUNT LEFT" || f[0] === "OVERPAID") tiesSum += f[3];
    });
    var tiesOk = tiesSum === leak;
    var conservationOk = (keptBills.length + heldBills.length + refB === bt.dataRows) &&
                         (keptPays.length + heldPays.length + refP === pt.dataRows);
    var shuffleOk = true;
    if (!dials.__noShuffle) {
      var sh = audit(shuffleCsv(billsCsv, 7), shuffleCsv(paymentsCsv, 11),
                     { graceDays: grace, slackDays: slack, forgiveCents: forgive, __noShuffle: true });
      shuffleOk = sh.billed === billed && sh.leak === leak && sh.paidTotal === paidTotal &&
                  sh.owedVendors === owedVendors && sh.discountTaken === discountTaken &&
                  sh.counts.paidlate === cnt.paidlate && sh.counts.short === cnt.short &&
                  sh.counts.unpaidoverdue === cnt.unpaidoverdue;
    }
    var trusted = refusalShareOk && tiesOk && conservationOk && shuffleOk;

    var outFindings = findings.map(function (f) { return [f[0], f[1], f[2], f[3]]; });
    outFindings.sort(function (a, b2) {
      if (a[0] !== b2[0]) return a[0] < b2[0] ? -1 : 1;
      return a[1] < b2[1] ? -1 : a[1] > b2[1] ? 1 : 0;
    });

    return {
      billed: billed, paidTotal: paidTotal, leak: leak, leakPct: leakPct,
      lateFees: lateFees, discountLeft: discountLeft, overpaid: overpaid,
      discountTaken: discountTaken, owedVendors: owedVendors,
      banner: trusted ? banner : "WITHHELD", asOf: asOf === null ? "" : dayToIso(asOf),
      counts: { latefee: cnt.latefee, discountleft: cnt.discountleft, overpaid: cnt.overpaid,
                paidlate: cnt.paidlate, short: cnt.short, unpaidoverdue: cnt.unpaidoverdue,
                discounttaken: cnt.discounttaken, chronicvendors: cnt.chronicvendors,
                refusedBills: refB, refusedPayments: refP, heldBills: heldBills.length,
                heldPayments: heldPays.length, parkedPayments: parked.length,
                keptBills: keptBills.length, keptPayments: keptPays.length },
      findings: trusted ? outFindings : [],
      audit: { refusalShareOk: refusalShareOk, tiesOk: tiesOk, conservationOk: conservationOk,
               shuffleOk: shuffleOk, trusted: trusted },
      _detail: trusted ? { findings: findings, chronic: chronic, taken: takenList,
                           refusals: refusals, parked: parked.map(function (p) { return [p.id, p.ref, p.amt]; }),
                           held: { bills: heldBills.map(function (b) { return b.id; }),
                                   payments: heldPays.map(function (p) { return p.id; }) } }
                         : { findings: [], chronic: [], taken: [], refusals: refusals, parked: [], held: { bills: [], payments: [] } }
    };
  }

  // deterministic CSV shuffle for the self-audit (seeded LCG over data rows)
  function shuffleCsv(text, seed) {
    var lines = String(text).replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n")
      .filter(function (l) { return l.trim() !== ""; });
    if (lines.length < 3) return text;
    var head = lines[0], rows = lines.slice(1);
    var s = seed >>> 0;
    function rnd() { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }
    for (var i = rows.length - 1; i > 0; i--) {
      var j = Math.floor(rnd() * (i + 1));
      var t = rows[i]; rows[i] = rows[j]; rows[j] = t;
    }
    return [head].concat(rows).join("\n");
  }

  var ENGINE = { audit: audit, version: "1.0.0" };
  if (typeof module !== "undefined" && module.exports) module.exports = ENGINE;
  root.ENGINE = ENGINE;
})(typeof window !== "undefined" ? window : globalThis);
