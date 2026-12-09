// Prints VETA's hand-entered closures as JSON for check_calendars.py.
import {
  EURONEXT_CLOSURES,
  LONDON_CLOSURES,
  TOKYO_CLOSURES,
  US_EQUITY_CLOSURES,
  XETRA_CLOSURES,
} from "../../backend/src/lib/market-closures.ts";

process.stdout.write(
  JSON.stringify({
    XNYS: US_EQUITY_CLOSURES,
    XLON: LONDON_CLOSURES,
    XPAR: EURONEXT_CLOSURES,
    XETR: XETRA_CLOSURES,
    XTKS: TOKYO_CLOSURES,
  })
);
