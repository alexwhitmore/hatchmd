# Review: visitor analytics, round 1

An independent review agent read the analytics commit with fresh eyes (the Cursor and Codex CLIs for `scripts/peer-review.py` weren't available). It checked authorization, privacy, growth, counting and the settings UI.

Found sound: `/stats` checks ownership and the caller's plan. Taken-down and private sites, HEAD requests, 404s and redirects aren't counted. A site with its own domain redirects from the slug address, so it isn't counted twice. The day cap holds within a batch.

## Findings

1. **Medium. The salt was in the database, so backups held it.** With a day's salt and the visitor rows from a backup, someone could hash every IPv4 address against common browsers and see who visited.
2. **Medium. Self-referrals on `www` domains.** The referrer lost its `www.` but the site's host didn't, so a site on `www.example.com` listed itself as a referrer.
3. **Medium. Visitor rows had no cap.** A script making up a new browser per request wrote a row per request and inflated visitors.
4. **Medium. Every site was counted,** whatever its owner's plan.
5. **Medium. The stats section blinked** when switching to a range not seen before.
6. **Low. One failed write dropped the whole batch.**
7. **Low. Hits were lost on a crash,** and the shutdown comment sat under the wrong line.
8. **Low. "Visitors" summed daily visitors,** so one person on 30 days counted 30 times.
9. **Low. Days are UTC** with no label.
10. **Low. The chart's days couldn't be read by keyboard.**
11. **Low. The stats cache had no limit** and outlived sign-out.
12. **Low. The first request each UTC day wrote the salt** inside the request.

## Resolution

1. Fixed. The salt lives only in memory and is replaced when the day changes, and the `analytics_salt` table is gone from migration 6. A restart means someone visiting before and after it counts twice that day, which the code comment says. A test checks no salt table exists.
2. Fixed. Both sides lose `www.` and the port. Tested.
3. Fixed. Past 20 browsers from one network on one site in a day, more count as one visitor. Tested.
4. Fixed. Only sites whose owner's plan has analytics are counted. Tested.
5. Fixed. A range not seen before keeps this site's last numbers on screen, faded and `aria-busy`, until its own arrive.
6. Fixed. A failed write keeps the hits for the next one, up to 5,000. Constraint errors (bad data that would fail every time) are dropped. Tested.
7. Fixed. The last hits are written on process exit, crashes included (writes are synchronous). The comment moved.
8. Fixed. The total is labelled "Visits", and the help says a visit is one person on one day.
9. Fixed. The help says days are in UTC.
10. Fixed. The chart is a slider over the days: arrow keys, Home and End step through them, with the day's numbers as its spoken value and the shared focus ring.
11. Fixed. The cache is kept per account and holds the 12 most recent site and range pairs.
12. Fixed by 1: the salt is made in memory, with no write.
