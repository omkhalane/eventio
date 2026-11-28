# Public event snapshots

The scheduled GitHub Actions workflow writes `calendar.json` here from the public event fields in PostgreSQL. Archived rows have `archived: true`; the same snapshot contains current events and is loaded by the calendar. The script never exports users, credentials or raw scraper payloads. Only events with an explicit, elapsed end date can be archived. Publication must succeed before removal from PostgreSQL. The archive is append-preserving by slug, with updated active rows superseding prior versions. Do not delete the snapshot or rewrite its history without a backup.

This is a bounded free-tier design: the combined JSON is capped at 40 MiB. At that size publication fails safely instead of pruning, and the archive must be sharded. GitHub history and bandwidth, Neon storage and GitHub runner availability remain subject to provider limits.
