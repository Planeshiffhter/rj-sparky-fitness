# Wearable callbacks

Use the migrated R14 tables. Set SPARKY_FITNESS_WEARABLE_WEBHOOK_SECRET to a separate random secret of at least 16 characters on the server and trusted provider bridge. Do not expose it to web clients. Missing configuration rejects callbacks. Both aliases require the owner's authenticated session or scoped API credentials.

Read GET /api/v2/wearable-sync/devices/cursor with provider and device_id. POST /sync with provider, device_id, previous_cursor (null initially), a fresh sync_cursor, records_ingested and up to 250 samples with sample_id, observed_at (ISO timestamp), metric and value. Supported metrics are steps, heart_rate_bpm, sleep_minutes and distance_m. Sign the tenant UUID, newline and original request bytes using HMAC SHA-256 and send the hex digest as x-webhook-signature. A 409 requires reloading the cursor. Sample batches are immutable. The persisted count excludes duplicate samples.

Disconnect stops future ingestion for this connection ID and removes its stored samples. Revoke upstream credentials in the provider connection settings. A new pairing requires a fresh connection ID. Stop the provider bridge before rolling back the service to avoid accepting revoked callbacks.
