# Public event snapshots

The scheduled GitHub Actions workflow writes `calendar.json` here from the public event fields in PostgreSQL. Archived rows have `archived: true`; the same snapshot contains current events and is loaded by the calendar. The script never exports users, credentials or raw scraper payloads. Only events with an explicit, elapsed end date can be archived. Publication must succeed before removal from PostgreSQL. The archive is append-preserving by slug, with updated active rows superseding prior versions. Do not delete the snapshot or rewrite its history without a backup.

This is a bounded free-tier design: the combined JSON is capped at 40 MiB. At that size publication fails safely instead of pruning, and the archive must be sharded. GitHub history and bandwidth, Neon storage and GitHub runner availability remain subject to provider limits.

## Operation

- Add the existing Neon PostgreSQL connection string as the GitHub Actions secret `DATABASE_URL`. Never commit it. The workflow runs at minute 23 every six hours (UTC) and can be triggered manually on main.
- Optional repository variables: `EVENTIO_RETENTION_DAYS` (default 30) and `EVENTIO_DB_HIGH_WATER_MB` (default 400). Above the high-water mark the job archives all explicitly ended events before ingesting. PostgreSQL VACUUM makes deleted space reusable; it does not guarantee a reduction in provider-billed storage. Unknown-end events remain in the DB rather than guessing.
- Allow the workflow to push DATA to main, subject to repository rules. If the git push or byte-for-byte verification fails, pruning will not run. Scraper jobs are independently visible in Actions, and successful jobs still get published if a different source fails.
- The browser uses the GitHub snapshot as its read model and refreshes independently of month navigation. First-time fallback is the paginated database API; older history needs the published snapshot or the local cache.
- Dependabot merges only after both named CI checks pass, all other reported checks pass or skip, and GitHub accepts the exact head commit. Existing conflicting PRs must be rebased; major npm updates remain separate for review.
- pnpm lockfile currently lacks the root overrides metadata. Installation retains the repository's non-frozen mode until the lockfile can be regenerated with pnpm 10 and committed. This is a known reproducibility limitation.
