# THE LATE FEE FINDER — engine specification (EP49, frozen 2026-12-04)

Audits the accounts-payable bills export against the payments export and answers one
question: what did PAYING ON THE WRONG DAY cost this business — late fees billed by
vendors, early-pay discounts earned but not taken, and bills paid twice. All money in
INTEGER CENTS. All comparisons exact unless a dial says otherwise. The engine is a pure
function: `audit(billsCsv, paymentsCsv, dials) → report`.

## Input files

### 1. bills.csv — header exactly these 6 names (any order, case-insensitive, trimmed)
`Bill, Vendor, Bill Date, Terms, Amount, Category`
- **Bill**: unique id for the bill (e.g. B-0001). A repeated Bill id → the row sorting
  first by (Bill Date, Vendor, Amount, Terms, Category) is kept and the rest are **HELD**
  (shown, excluded from every total and finding). CANONICAL ORDER: wherever this spec says
  bills are processed "in order", it means ordered by Bill id (ascending plain string
  sort), never by storage position.
- **Vendor**: non-empty after trim → else refusal.
- **Bill Date**: strict `YYYY-MM-DD`, a real calendar date → else refusal.
- **Terms**: exactly one of these shapes after trimming and collapsing inner whitespace,
  case-insensitive → else refusal:
  - `Due on receipt` — due date = bill date; no discount.
  - `Net N` with integer N, 1 ≤ N ≤ 120 — due date = bill date + N days; no discount.
  - `D/K Net N` with integers D (1 ≤ D ≤ 9), K (1 ≤ K < N), N (as above) — e.g.
    `2/10 Net 30`: a D% discount if settled within K days of the bill date; otherwise the
    full amount is due by bill date + N days.
- **Amount**: optional `$`, optional thousands commas, 0–2 decimals, strictly > 0 → else
  refusal. Parse to cents.
- **Category**: one of (case-insensitive) `Supplies, Services, Rent, Utilities, Insurance,
  Equipment, Late fee, Other` → else refusal. A `Late fee` row is a vendor's late fee or
  finance charge: it joins the billed total and is payable, but it is NEVER judged for
  timing, NEVER discount-eligible, and its FULL amount is a **LATE FEE BILLED** finding
  (leak) the moment it is kept — paid or not. A `Late fee` row whose Terms carry a
  discount shape is a refusal (`late fee with discount terms`).

### 2. payments.csv — header `Payment, Date, Vendor, Amount, Bill`
- **Payment**: unique id. Repeated id → the row sorting first by (Date, Vendor, Amount,
  Bill) is kept, the rest **HELD**.
- **Date** / **Vendor** / **Amount**: same rules as above (Amount > 0).
- **Bill**: the bill id this payment settles. Blank, an id matching no KEPT bill, or an id
  whose kept bill names a DIFFERENT vendor (exact trimmed string match) → the payment is
  **PARKED** (listed, never accused, excluded from every paid total).

General CSV: RFC-ish quoted CSV, `\r\n` or `\n`. A row whose parsed field count differs
from the header's → refusal. Refusals carry file + 1-based line number + reason. Refused
rows join no total. Blank lines are skipped silently.

## Dials
- `graceDays` ∈ {0, 3, 5}, default 3 — days past the due date before a settled bill is
  called LATE.
- `slackDays` ∈ {0, 1, 2}, default 1 — days past the discount window within which a
  settlement still counts as inside the window (checks clear late; vendors honor postmarks).
- `forgiveCents` ∈ {0, 500, 1500}, default 500 — an underpayment ≤ this is forgiven.

## Settlement — computed per KEPT bill before any finding
Payments applying to a bill = kept, non-parked payments naming its id, processed in
canonical payment order (Date ascending, then Payment id ascending). Let `paid(d)` = the
cumulative cents applied through day d, and `finalPaid` = the total applied.
- `discounted` (discount-term bills only) = amount − floor(amount × D / 100 + 0.5)
  (half-up on the discount, subtracted from the full amount).
- `windowEnd` = bill date + K + slackDays (discount-term bills only).
- `dueDate` = bill date + N (or the bill date itself for Due on receipt).
- `target`: for a discount-term bill, `discounted` if paid(windowEnd) ≥ discounted,
  else `amount`. For every other bill, `amount`.
- `settledDate` = the earliest day on which paid(day) ≥ target (undefined if never).

## Findings — each KEPT non-`Late fee` bill gets AT MOST ONE flag, tested in this order:
1. **OVERPAID**: finalPaid > amount. Money = finalPaid − amount. Leak. (Paying the full
   amount on a discount bill is NOT an overpayment; see rule 2.)
2. **DISCOUNT LEFT ON THE TABLE**: a discount-term bill with paid(windowEnd) ≥ amount —
   the full price was in the vendor's hands inside the window, so the discount was earned
   and simply not taken. Money = amount − discounted. Leak.
3. **PAID LATE**: settledDate exists and settledDate > dueDate + graceDays. Money = 0 —
   it is EVIDENCE (the dollars of lateness are the vendor's `Late fee` rows); listed with
   daysLate = settledDate − dueDate.
4. **SHORT PAID**: settledDate undefined and 0 < finalPaid < target and
   (target − finalPaid) > forgiveCents. Money = target − finalPaid, on the **owed-to-vendors
   shelf**, never in the leak. (≤ forgiveCents → forgiven, unflagged.)
5. **UNPAID & OVERDUE**: finalPaid = 0 (or ≤ forgiveCents short of target with no
   payments, which cannot happen since finalPaid = 0) and asOf > dueDate + graceDays.
   Money = amount on the owed-to-vendors shelf, never in the leak; listed with
   daysOverdue = asOf − dueDate. (Unpaid but not yet overdue → no flag.)

Additional findings outside the per-bill ladder:
- **LATE FEE BILLED**: every kept `Late fee` bill row, money = its full amount. Leak.
- **DISCOUNT TAKEN** (good news, not a finding in the leak): a discount-term bill settled
  at `discounted` (target = discounted). Savings = amount − discounted, reported as
  `discountTaken`.
- A vendor with ≥ 3 bills flagged PAID LATE (at the current grace) is a **CHRONIC-LATE
  vendor** (listed with its late count and its late-fee total).

`asOf` = the latest Date across all kept payments and all kept bill dates (the export's
own horizon — the engine never reads the wall clock).

## Totals, banner, self-audit
- `billed` = Σ kept bill amounts (including `Late fee` rows).
- `paidTotal` = Σ kept, non-parked payment amounts.
- `lateFees` = Σ LATE FEE BILLED money. `discountLeft` = Σ DISCOUNT LEFT money.
  `overpaid` = Σ OVERPAID money. `discountTaken` = Σ DISCOUNT TAKEN savings.
- `leak` = lateFees + discountLeft + overpaid.
- `owedVendors` = Σ SHORT PAID + UNPAID & OVERDUE money.
- `leakPct` = leak / billed (0 when billed = 0), 4 dp half-up.
- **Banner**: leakPct > 1.0% → RED `STOP BUYING LATE FEES`; 0 < leak ≤ 1.0% → AMBER;
  leak = 0 → GREEN.
- **Self-audit** (all must pass or the verdict becomes `DO NOT TRUST THIS AUDIT` and every
  finding is WITHHELD): (a) per file, refusals ≤ 10% of its data rows; (b) leak recomputed
  from the findings list equals the headline leak to the cent; (c) kept + refused + held =
  rows in, per file; (d) the whole audit re-run with each file's data rows order-shuffled
  (deterministic shuffle) reproduces every headline number — settlement is defined on
  canonical orders (bills by Bill id; payments by Date then Payment id), so storage order
  must never matter.

## Output (the shape both implementations must agree on, compared as JSON)
`{ billed, paidTotal, leak, leakPct, lateFees, discountLeft, overpaid, discountTaken,
   owedVendors, banner, asOf,
   counts: { latefee, discountleft, overpaid, paidlate, short, unpaidoverdue,
   discounttaken, chronicvendors, refusedBills, refusedPayments, heldBills, heldPayments,
   parkedPayments, keptBills, keptPayments },
   findings: sorted list [type, id, vendor, cents] (sort: type, then id — types:
   LATE FEE BILLED, DISCOUNT LEFT, OVERPAID, PAID LATE, SHORT PAID, UNPAID OVERDUE),
   audit: { refusalShareOk, tiesOk, conservationOk, shuffleOk, trusted } }`
