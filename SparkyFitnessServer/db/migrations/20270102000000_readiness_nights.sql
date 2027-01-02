-- A new device has observations but no score until there is a personal baseline.
-- Preserve pre-migration rows without guessing a user's local calendar date.
ALTER TABLE public.r14_f04_biometric_readiness
  ALTER COLUMN readiness_score DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS recorded_date date,
  ADD COLUMN IF NOT EXISTS device_id varchar(128);
CREATE UNIQUE INDEX IF NOT EXISTS r14_f04_active_local_night
  ON public.r14_f04_biometric_readiness (tenant_id, device_id, recorded_date)
  WHERE deleted_at IS NULL;
