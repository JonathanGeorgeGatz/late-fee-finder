/* EP49 v1 — the FIRST build (prompt 1). WRONG ON PURPOSE; kept runnable so you can see it lie.
   Every lie is annotated with  <-- LIE  comments. */
(function (root) {
  function parse(text) {
    // LIE: naive split — a quoted comma would shear a row apart (sample has none, your file might)
    var lines = String(text).replace(/\r\n/g, "\n").split("\n").filter(function (l) { return l.trim(); });
    var head = lines[0].split(",");
    return lines.slice(1).map(function (l) {
      var c = l.split(","), o = {};
      head.forEach(function (h, i) { o[h.trim()] = (c[i] || "").trim(); });
      return o;
    });
  }
  function review(billsCsv, paymentsCsv) {
    var bills = parse(billsCsv), pays = parse(paymentsCsv);
    var paidRefs = {};
    pays.forEach(function (p) { paidRefs[p["Bill"]] = p; }); // LIE: last payment wins; amounts never added
    var totalBilled = 0, lateCount = 0, unpaid = [], lateFeesFound = 0;
    bills.forEach(function (b) {
      var amt = parseFloat(String(b["Amount"]).replace(/[$,]/g, "")) || 0; // LIE: float money
      totalBilled += amt;
      if (b["Category"] === "LATE FEE") lateFeesFound += amt; // LIE: case-sensitive — "Late fee" never matches
      var p = paidRefs[b["Bill"]];
      if (!p) { unpaid.push(b["Bill"]); return; }
      // LIE: assumes every vendor is Net 30 — ignores the Terms column completely
      var due = new Date(b["Bill Date"]); due.setDate(due.getDate() + 30);
      if (new Date(p["Date"]) > due) lateCount++;
    });
    return {
      totalBilled: Math.round(totalBilled * 100) / 100,
      billsSeen: bills.length, paymentsSeen: pays.length,
      lateCount: lateCount, unpaidCount: unpaid.length,
      lateFeesFound: lateFeesFound, // prints $0.00 — the fee rows sit right in the file
      discountsChecked: 0,          // LIE by omission: never reads "2/10" terms at all
      verdict: "Bills look under control — " + lateCount + " ran past 30 days, no late fees found."
    };
  }
  var E = { review: review };
  if (typeof module !== "undefined" && module.exports) module.exports = E;
  root.V1 = E;
})(typeof window !== "undefined" ? window : globalThis);
