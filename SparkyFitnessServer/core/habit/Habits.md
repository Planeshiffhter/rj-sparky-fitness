# Habit history

Apply the Foundation migration and tenant policies before enabling the habit tab. Viewers may read their profile. A member with write access can create a habit in an IANA timezone and record or undo a calendar date with the latest version. Creating a habit records the first day. Every date counts once, including across DST. The habit retains the chosen zone when the device travels. A gap resets only the current run. Editing a prior day recomputes both runs. The coaching cue is selected locally and sends no journal data or notifications.

Use a unique Idempotency-Key per creation. A changed or deleted replay returns 409. Refresh after a stale update. A 503 signals unavailable storage or a degraded feature, never empty history. To roll back, remove the route and its workbench tab together and retain the dated history in PostgreSQL.
