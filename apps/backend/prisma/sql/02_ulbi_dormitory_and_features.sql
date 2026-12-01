-- ==============================================================================
-- Migration 02: ULBI Dormitory Data, Gender Policy, Occupancy Rates, & Features
-- Safe, additive, idempotent migration (preserves all existing data)
-- ==============================================================================

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'student_gender') THEN
    CREATE TYPE public.student_gender AS ENUM ('MALE', 'FEMALE');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'rate_billing_cycle') THEN
    CREATE TYPE public.rate_billing_cycle AS ENUM ('ELEVEN_MONTHS', 'PER_NIGHT', 'MONTHLY');
  END IF;
END $$;

-- 1. Student gender for building gender_policy enforcement & female group reservations
ALTER TABLE public.student_profiles
  ADD COLUMN IF NOT EXISTS gender public.student_gender;

-- 2. Room floor & room_type (REGULAR, GUESTHOUSE_UNIT, DELUXE)
ALTER TABLE public.rooms
  ADD COLUMN IF NOT EXISTS floor SMALLINT,
  ADD COLUMN IF NOT EXISTS room_type VARCHAR(40) NOT NULL DEFAULT 'REGULAR';

-- 3. Room rates by occupancy_type & billing_cycle (separate 11-month vs Deluxe per-night)
ALTER TABLE public.room_rates
  ADD COLUMN IF NOT EXISTS billing_cycle public.rate_billing_cycle NOT NULL DEFAULT 'ELEVEN_MONTHS',
  ADD COLUMN IF NOT EXISTS occupancy_type VARCHAR(40) NOT NULL DEFAULT 'STANDARD',
  ADD COLUMN IF NOT EXISTS label VARCHAR(120);

-- Update exclusion constraint so multiple occupancy/billing tiers can coexist on the same room
ALTER TABLE public.room_rates
  DROP CONSTRAINT IF EXISTS room_rates_room_id_daterange_excl;

ALTER TABLE public.room_rates
  ADD CONSTRAINT room_rates_room_id_daterange_excl
  EXCLUDE USING gist (
    room_id WITH =,
    occupancy_type WITH =,
    billing_cycle WITH =,
    daterange(effective_from, COALESCE(effective_until, 'infinity'::date), '[)'::text) WITH &&
  );

-- 4. Reservation occupancy_type & per-night booking fields (for Deluxe Room)
ALTER TABLE public.reservations
  ADD COLUMN IF NOT EXISTS occupancy_type VARCHAR(40),
  ADD COLUMN IF NOT EXISTS duration_nights SMALLINT,
  ADD COLUMN IF NOT EXISTS check_in_date DATE,
  ADD COLUMN IF NOT EXISTS check_out_date DATE;

-- 5. Notifications metadata & read tracking
ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS title VARCHAR(180),
  ADD COLUMN IF NOT EXISTS is_read BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS read_at TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS metadata JSONB;

CREATE INDEX IF NOT EXISTS ix_notifications_user_unread
  ON public.notifications(user_id, is_read, created_at DESC);
