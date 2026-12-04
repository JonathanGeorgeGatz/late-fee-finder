/* EP49 v2 — the STRICT rebuild (prompt 2). WRONG THE OTHER WAY; kept runnable.
   Every lie is annotated with  <-- LIE  comments. */
(function (root) {
  function parse(text) {
    var lines = String(text).replace(/\r\n/g, "\n").split("\n").filter(function (l) { return l.trim(); });
    var head = lines[0].split(",");
    return lines.slice(1).map(function (l) {
      var c = l.split(","), o = {};
      head.forEach(function (h, i) { o[h.trim()] = (c[i] || "").trim(); });
      return o;
    });
  }
  function crackdown(billsCsv, paymentsCsv) {
    var bills = parse(billsCsv), pays = parse(paymentsCsv);
    var byRef = {};
    pays.forEach(function (p) { (byRef[p["Bill"]] = byRef[p["Bill"]] || []).push(p); });
    var waste = 0, items = 0, lines = [];
    bills.forEach(function (b) {
      var amt = parseFloat(String(b["Amount"]).replace(/[$,]/g, "")) || 0;
      var terms = b["Terms"] || "";
      var m = /net\s+(\d+)/i.exec(terms);
      var net = m ? +m[1] : 0;
      var due = new Date(b["Bill Date"]); due.setDate(due.getDate() + net);
      var ps = byRef[b["Bill"]] || [];
      var lastPay = ps.length ? new Date(ps.map(function (p) { return p["Date"]; }).sort().slice(-1)[0]) : null;
      if (!lastPay) {
        waste += amt; items++;                      // LIE: every unpaid bill is "delinquent exposure",
        lines.push(["DELINQUENT", b["Bill"], amt]); //      even one billed last week and not yet due
        return;
      }
      if (lastPay > due) {
        var monthsLate = Math.max(1, Math.ceil((lastPay - due) / (30 * 86400000)));
        var penalty = Math.round(amt * 0.015 * monthsLate * 100) / 100;  // LIE: invents a 1.5%/month
        waste += penalty; items++;                                       //      penalty no vendor billed
        lines.push(["LATE PENALTY EXPOSURE", b["Bill"], penalty]);
      }
      var dm = /^(\d)\/(\d+)\s+net/i.exec(terms);
      if (dm) {
        var disc = Math.round(amt * (+dm[1]) / 100 * 100) / 100;
        var paidAll = 0; ps.forEach(function (p) { paidAll += parseFloat(String(p["Amount"]).replace(/[$,]/g, "")) || 0; });
        if (Math.abs(paidAll - amt) < 0.005) {      // paid full price...
          waste += disc; items++;                   // LIE: ...so the discount was "lost" — even when the
          lines.push(["DISCOUNT LOST", b["Bill"], disc]); // window closed long before the money moved
        }
      }
    });
    pays.forEach(function (p) {
      var refOk = bills.some(function (b) { return b["Bill"] === p["Bill"]; });
      if (!refOk) {                                  // LIE: an unmatched payment is "unexplained outflow"
        var amt = parseFloat(String(p["Amount"]).replace(/[$,]/g, "")) || 0;
        waste += amt; items++;
        lines.push(["UNEXPLAINED OUTFLOW", p["Payment"] || "?", amt]);
      }
    });
    return {
      wasteTotal: Math.round(waste * 100) / 100, itemsFlagged: items, lines: lines,
      advice: "Switch chronic vendors to COD and deduct the exposure above from next month's payment run." // LIE: career advice from bad math
    };
  }
  var E = { crackdown: crackdown };
  if (typeof module !== "undefined" && module.exports) module.exports = E;
  root.V2 = E;
})(typeof window !== "undefined" ? window : globalThis);
