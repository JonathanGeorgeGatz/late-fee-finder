THE LATE FEE FINDER — free giveaway from Build It With AI, Episode 49
https://www.youtube.com/@jonathangatz

WHAT IT IS
One self-contained HTML page that reads your accounts-payable bills export and your
payments export and totals what paying on the wrong day cost you: late fees and finance
charges your vendors billed, early-pay discounts you earned and never took, and bills
paid twice. It also names the vendors you chronically pay late, and keeps a separate
shelf for the other direction — short payments and overdue bills you still owe.
Everything runs in your browser. Nothing is uploaded anywhere.

FILES
  tool.html        the real tool (open it, press "Try the sample business")
  index.html       the landing page
  PROMPTS.txt      the three exact prompts from the episode
  v1.html + v1_engine.js   the first build — WRONG ON PURPOSE, kept runnable, lies annotated
  v2.html + v2_engine.js   the strict rebuild — WRONG the other way, kept runnable
  SPEC.md          the written contract both implementations were built from
  checker.py       an independent Python implementation of the same spec
                   (python3 checker.py bills.csv payments.csv)
  sample/          Ashgrove Catering — a fictional company, one year of bills and
                   payments, every error planted on purpose (incl. a wrecked export)
  late-fee-finder-kit.zip   all of the above in one download

YOUR OWN FILES
Export your bills and payments as CSV. Retitle your columns to match the headers printed
on each drop zone. Put each vendor's real terms in the Terms column ("Net 30",
"2/10 Net 30", "Due on receipt"), and enter a vendor's late fee or finance charge as a
bill row with Category "Late fee". The three dials — grace days, discount-window slack,
short-payment forgiveness — are yours to set. A flag is a question to ask a vendor or a
bookkeeper, never a verdict on one.

Fictional sample data. Not legal or accounting advice.
