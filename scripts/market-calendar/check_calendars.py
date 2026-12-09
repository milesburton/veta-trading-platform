"""Compare VETA's hand-entered market closures with outside sources.

Reads export-closures.ts output on stdin. Sources:
  - exchange_calendars (open source, every venue), always.
  - Polygon upcoming market status (US only), when POLYGON_KEY is set.
Writes a Markdown report to stdout; exits 1 when anything differs, 2 if the
check itself fails.
"""

import datetime as dt
import json
import os
import sys
import urllib.error
import urllib.request

import exchange_calendars as xcals
import pandas as pd

HORIZON_DAYS = 365
# VETA times closes at the end of continuous trading; sources may include a
# closing auction (Euronext early closes: 14:00 vs 14:05).
EARLY_CLOSE_TOLERANCE_MIN = 5
POLYGON_URL = os.environ.get(
    "POLYGON_UPCOMING_URL", "https://api.polygon.io/v1/marketstatus/upcoming"
)


def expected_from_xcals(mic: str, start: dt.date, end: dt.date) -> dict[str, str | None]:
    """Date -> None for a full closure, or local 'HH:MM' for an early close."""
    cal = xcals.get_calendar(mic, start=pd.Timestamp(start), end=pd.Timestamp(end))
    sessions = cal.sessions_in_range(pd.Timestamp(start), pd.Timestamp(end))
    session_days = {s.date() for s in sessions}
    out: dict[str, str | None] = {}
    for day in pd.bdate_range(start, end):
        if day.date() not in session_days:
            out[day.date().isoformat()] = None
    regular = cal.close_times[-1][1]
    for session in sessions:
        close = cal.session_close(session).tz_convert(cal.tz)
        if close.time() < regular:
            out[session.date().isoformat()] = close.strftime("%H:%M")
    return out


def ours_in_window(closures: list[dict], start: dt.date, end: dt.date) -> dict[str, str | None]:
    return {
        c["date"]: c.get("closesAt")
        for c in closures
        if start.isoformat() <= c["date"] <= end.isoformat()
        and dt.date.fromisoformat(c["date"]).weekday() < 5
    }


def describe(value: str | None) -> str:
    return "closed" if value is None else f"closes {value}"


def minutes(hhmm: str) -> int:
    h, m = hhmm.split(":")
    return int(h) * 60 + int(m)


def same(a: str | None, b: str | None) -> bool:
    if a is None or b is None:
        return a is b
    return abs(minutes(a) - minutes(b)) <= EARLY_CLOSE_TOLERANCE_MIN


def diff(ours: dict, theirs: dict) -> list[str]:
    lines = []
    for day in sorted(set(ours) | set(theirs)):
        if day not in theirs:
            lines.append(f"| {day} | {describe(ours[day])} | open all day |")
        elif day not in ours:
            lines.append(f"| {day} | open all day | {describe(theirs[day])} |")
        elif not same(ours[day], theirs[day]):
            lines.append(f"| {day} | {describe(ours[day])} | {describe(theirs[day])} |")
    return lines


def polygon_us(key: str) -> dict[str, str | None]:
    req = urllib.request.Request(f"{POLYGON_URL}?apiKey={key}")
    with urllib.request.urlopen(req, timeout=20) as res:
        rows = json.load(res)
    out: dict[str, str | None] = {}
    for row in rows:
        if row.get("exchange") != "NYSE":
            continue
        if row.get("status") == "closed":
            out[row["date"]] = None
        elif row.get("status") == "early-close" and row.get("close"):
            close = pd.Timestamp(row["close"]).tz_convert("America/New_York")
            out[row["date"]] = close.strftime("%H:%M")
    return out


def main() -> int:
    ours_by_mic: dict[str, list[dict]] = json.load(sys.stdin)
    today = dt.date.today()
    report: list[str] = []
    checked: list[str] = []
    mismatches = 0

    for mic, closures in ours_by_mic.items():
        covered = max((c["date"] for c in closures), default=today.isoformat())
        end = min(today + dt.timedelta(days=HORIZON_DAYS), dt.date.fromisoformat(covered[:4] + "-12-31"))
        theirs = expected_from_xcals(mic, today, end)
        rows = diff(ours_in_window(closures, today, end), theirs)
        checked.append(f"- {mic} vs exchange_calendars to {end}: {len(theirs)} closures, {len(rows)} differences")
        if rows:
            mismatches += len(rows)
            report += [f"### {mic} vs exchange_calendars ({today} to {end})", "",
                       "| Date | VETA | exchange_calendars |", "| --- | --- | --- |", *rows, ""]

    key = os.environ.get("POLYGON_KEY", "")
    if key:
        try:
            theirs = polygon_us(key)
        except urllib.error.HTTPError as err:
            detail = err.read().decode(errors="replace")[:200]
            theirs = {}
            report += [f"Polygon check failed: HTTP {err.code} {detail}", ""]
        except Exception as err:  # an outage is not a calendar difference
            theirs = {}
            report += [f"Polygon check failed: {err}", ""]
        if theirs:
            end = dt.date.fromisoformat(max(theirs))
            rows = diff(ours_in_window(ours_by_mic["XNYS"], today, end), theirs)
            checked.append(f"- XNYS vs Polygon to {end}: {len(theirs)} closures, {len(rows)} differences")
            if rows:
                mismatches += len(rows)
                report += [f"### XNYS vs Polygon ({today} to {end})", "",
                           "| Date | VETA | Polygon |", "| --- | --- | --- |", *rows, ""]
    else:
        report += ["Polygon check skipped: POLYGON_KEY is not set.", ""]

    print("\n".join(["Checked:", *checked, "", *(report or ["No differences."])]))
    return 1 if mismatches else 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as err:  # exit 2 so the workflow fails instead of filing an issue
        print(f"Check could not run: {err}", file=sys.stderr)
        sys.exit(2)
