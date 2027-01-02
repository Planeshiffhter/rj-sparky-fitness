# Personal recovery

Apply the Foundation migration and RLS policies, then 20270102000000_readiness_nights.sql. Sign in as the profile owner. In the recovery tab of /prod/batch-1, enter the local wake date, device, HRV in milliseconds, resting pulse and hours asleep. Correct an existing night to replace a late reading. Changing devices starts a separate baseline.

The two registered v2 aliases accept POST /scores with an Idempotency-Key, recorded_date, device_id, hrv_ms, resting_hr_bpm and sleep_hours. PATCH /scores/{id} requires expected_version. Unknown inputs are rejected. A changed replay, an existing active device night or a stale correction returns 409. A tombstone prevents replay after deletion. Reuse the last event ID on GET /stream to resume. An unchanged completed stream returns 204. Refresh on a changed revision.

Readiness uses the shared recovery formula, 3 nights in the last 7 and 14 earlier nights in the preceding 28. A missing baseline yields a null score. A change recomputes up to 34 later calendar days for the same device in one transaction. Existing undated records remain visible and do not enter the baseline. Estimates are for personal tracking.

The existing owner-only table and its RLS policy are unchanged in scope. For rollback disable the readiness route and restore the previous service and client. Keep nullable scores and the index to preserve history. Do not convert missing scores to zero.

Load sleep from device uses the browser time zone and the latest verified, completed sleep sample for the selected provider, device and wake day. An owner reviews it before saving or correcting a night. Disconnect prevents further retrieval. Confirmed recovery records can be deleted separately.
