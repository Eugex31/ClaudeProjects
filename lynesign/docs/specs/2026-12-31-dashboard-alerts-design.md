# Admin dashboard and down alerts

Approved 2026-12-31, with working hours first.

## Down
- A Pi on a screen that has been silent for 10 minutes, all of them inside that
  screen's working hours, is down. A screen with no hours is always inside them.
- A Pi unplugged overnight is down only if it is not back 10 minutes after opening.
- In stock and retired Pis are never down.

## Alerts
- One email to each Owner and Manager of the LyneSign team when a Pi goes down,
  and one when it is back. Pis failing together share one email.
- Customers are not emailed.

## Dashboard
- New, first in the Admin menu.
- Counts of Pis online, down and in stock.
- Down now: Pi, organization, location, screen, how long, link to the Pi.
- Outages of the last 7 days.

## Needs
- The background worker running, which sends the alerts and keeps the outages.
- A real mail service in EMAIL_SERVER.

## Decided while building
- The dashboard works out what is down itself, so it is right with no worker.
- Silence is counted only while the worker has been watching. A server that was
  off or asleep does not report the whole fleet down when it returns.
- A Pi shipped after it was assigned counts as down until it is plugged in.
- Not included: report exports, holiday dates.
