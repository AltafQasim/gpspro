-- ============================================================================
-- GpsPro Marine Navigator - Complete Supabase Schema
-- Modules: Auth (Google Sign-In + Future Phone OTP), Single-Device Auto-Logout,
--          User Settings, Waypoints, Subscriptions & Payments
-- ============================================================================

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- ============================================================================
-- 1. USERS PROFILE TABLE (Linked to Supabase auth.users)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.users (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email VARCHAR(255) UNIQUE,
  phone_number VARCHAR(20) UNIQUE,
  full_name VARCHAR(100) NOT NULL DEFAULT 'Captain',
  avatar_url TEXT,
  auth_provider VARCHAR(30) NOT NULL DEFAULT 'google',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_users_updated_at ON public.users;
CREATE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 2. SINGLE ACTIVE DEVICE & TRIAL LOCK (Option 2: Auto-Logout Previous Phone)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.user_devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  device_id VARCHAR(128) NOT NULL,
  device_name VARCHAR(120),
  platform VARCHAR(20) NOT NULL CHECK (platform IN ('android', 'ios', 'web')),
  os_version VARCHAR(40),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  bound_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  unbound_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_user_single_active_device
  ON public.user_devices(user_id)
  WHERE is_active = TRUE;

CREATE UNIQUE INDEX IF NOT EXISTS uq_active_device_id
  ON public.user_devices(device_id)
  WHERE is_active = TRUE;

CREATE TABLE IF NOT EXISTS public.trial_claimed_devices (
  device_id VARCHAR(128) PRIMARY KEY,
  first_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  claimed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 3. USER SETTINGS TABLE
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.user_settings (
  user_id UUID PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  theme VARCHAR(10) NOT NULL DEFAULT 'system' CHECK (theme IN ('system', 'light', 'dark')),
  unit_system VARCHAR(10) NOT NULL DEFAULT 'mile' CHECK (unit_system IN ('nm', 'mile', 'km')),
  tts_lang VARCHAR(20) NOT NULL DEFAULT 'English' CHECK (tts_lang IN ('English', 'Gujarati', 'Hindi')),
  voice_announce BOOLEAN NOT NULL DEFAULT TRUE,
  pos_format VARCHAR(10) NOT NULL DEFAULT 'DMF' CHECK (pos_format IN ('DMF', 'DMS', 'DD')),
  pos_datum VARCHAR(20) NOT NULL DEFAULT 'WGS84' CHECK (pos_datum IN ('WGS84', 'Indian 1975')),
  keep_screen_on BOOLEAN NOT NULL DEFAULT TRUE,
  eco_mode BOOLEAN NOT NULL DEFAULT FALSE,
  selected_port_id VARCHAR(64) NOT NULL DEFAULT 'navabandar',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_user_settings_updated_at ON public.user_settings;
CREATE TRIGGER trg_user_settings_updated_at
  BEFORE UPDATE ON public.user_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 4. WAYPOINTS TABLE
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.waypoints (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name VARCHAR(150) NOT NULL,
  latitude NUMERIC(10, 7) NOT NULL,
  longitude NUMERIC(10, 7) NOT NULL,
  lat_deg VARCHAR(10) NOT NULL,
  lat_min VARCHAR(15) NOT NULL,
  lat_dir CHAR(1) NOT NULL CHECK (lat_dir IN ('N', 'S')),
  lon_deg VARCHAR(10) NOT NULL,
  lon_min VARCHAR(15) NOT NULL,
  lon_dir CHAR(1) NOT NULL CHECK (lon_dir IN ('E', 'W')),
  icon VARCHAR(16) NOT NULL DEFAULT '📍',
  depth_meters NUMERIC(6, 2),
  notes TEXT,
  is_active_target BOOLEAN NOT NULL DEFAULT FALSE,
  is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_waypoints_user_active
  ON public.waypoints(user_id)
  WHERE is_deleted = FALSE;

DROP TRIGGER IF EXISTS trg_waypoints_updated_at ON public.waypoints;
CREATE TRIGGER trg_waypoints_updated_at
  BEFORE UPDATE ON public.waypoints
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 5. SUBSCRIPTION PLANS, USER SUBSCRIPTIONS & PAYMENT TRANSACTIONS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.subscription_plans (
  id VARCHAR(30) PRIMARY KEY,
  title VARCHAR(100) NOT NULL,
  subtitle VARCHAR(140),
  price_inr NUMERIC(10, 2) NOT NULL,
  duration_days INT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.subscription_plans (id, title, subtitle, price_inr, duration_days)
VALUES
  ('monthly', 'Monthly Fisherman Pass', 'Flexible • 30 Days Access', 100.00, 30),
  ('yearly', 'Yearly Pro Pass', '60% OFF • 365 Days Access', 950.00, 365),
  ('lifetime', 'Lifetime Skipper Pass', 'One-Time Payment • Forever', 2499.00, NULL)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.user_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID UNIQUE NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  plan_id VARCHAR(30) REFERENCES public.subscription_plans(id),
  status VARCHAR(20) NOT NULL CHECK (status IN ('trial', 'active', 'expired', 'cancelled')),
  trial_starts_at TIMESTAMPTZ,
  trial_expires_at TIMESTAMPTZ,
  plan_starts_at TIMESTAMPTZ,
  plan_expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_user_subscriptions_updated_at ON public.user_subscriptions;
CREATE TRIGGER trg_user_subscriptions_updated_at
  BEFORE UPDATE ON public.user_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.payment_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  subscription_id UUID REFERENCES public.user_subscriptions(id) ON DELETE SET NULL,
  plan_id VARCHAR(30) NOT NULL REFERENCES public.subscription_plans(id),
  gateway_txn_id VARCHAR(100) UNIQUE NOT NULL,
  payment_method VARCHAR(30),
  amount_inr NUMERIC(10, 2) NOT NULL,
  status VARCHAR(20) NOT NULL CHECK (status IN ('pending', 'success', 'failed')),
  failure_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payment_tx_user
  ON public.payment_transactions(user_id, created_at DESC);

-- ============================================================================
-- 6. ROW LEVEL SECURITY (RLS)
-- ============================================================================
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trial_claimed_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.waypoints ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "users_select_own" ON public.users;
CREATE POLICY "users_select_own" ON public.users
  FOR SELECT USING (auth.uid() = id);

DROP POLICY IF EXISTS "users_update_own" ON public.users;
CREATE POLICY "users_update_own" ON public.users
  FOR UPDATE USING (auth.uid() = id);

DROP POLICY IF EXISTS "devices_select_own" ON public.user_devices;
CREATE POLICY "devices_select_own" ON public.user_devices
  FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "settings_all_own" ON public.user_settings;
CREATE POLICY "settings_all_own" ON public.user_settings
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "waypoints_all_own" ON public.waypoints;
CREATE POLICY "waypoints_all_own" ON public.waypoints
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "plans_select_active" ON public.subscription_plans;
CREATE POLICY "plans_select_active" ON public.subscription_plans
  FOR SELECT USING (is_active = TRUE);

DROP POLICY IF EXISTS "subscriptions_select_own" ON public.user_subscriptions;
CREATE POLICY "subscriptions_select_own" ON public.user_subscriptions
  FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "payments_select_own" ON public.payment_transactions;
CREATE POLICY "payments_select_own" ON public.payment_transactions
  FOR SELECT USING (auth.uid() = user_id);

-- ============================================================================
-- 7. RPC FUNCTIONS
-- ============================================================================

-- Call ONLY after interactive login (Google Sign-In / future OTP verify)
CREATE OR REPLACE FUNCTION public.register_device_session(
  p_device_id VARCHAR,
  p_device_name VARCHAR,
  p_platform VARCHAR,
  p_os_version VARCHAR,
  p_full_name VARCHAR DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_auth_user RECORD;
  v_user_row RECORD;
  v_sub RECORD;
  v_device_trial_used BOOLEAN;
  v_name VARCHAR(100);
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT email, phone, raw_user_meta_data
  INTO v_auth_user
  FROM auth.users
  WHERE id = v_user_id;

  v_name := COALESCE(
    NULLIF(TRIM(p_full_name), ''),
    NULLIF(TRIM(v_auth_user.raw_user_meta_data->>'full_name'), ''),
    NULLIF(TRIM(v_auth_user.raw_user_meta_data->>'name'), ''),
    'Captain'
  );

  INSERT INTO public.users (id, email, phone_number, full_name, avatar_url, auth_provider, last_login_at)
  VALUES (
    v_user_id,
    v_auth_user.email,
    NULLIF(v_auth_user.phone, ''),
    v_name,
    v_auth_user.raw_user_meta_data->>'avatar_url',
    CASE WHEN v_auth_user.phone IS NOT NULL AND v_auth_user.phone <> '' THEN 'phone' ELSE 'google' END,
    NOW()
  )
  ON CONFLICT (id) DO UPDATE SET
    email = COALESCE(EXCLUDED.email, public.users.email),
    phone_number = COALESCE(EXCLUDED.phone_number, public.users.phone_number),
    avatar_url = COALESCE(EXCLUDED.avatar_url, public.users.avatar_url),
    last_login_at = NOW();

  INSERT INTO public.user_settings (user_id)
  VALUES (v_user_id)
  ON CONFLICT (user_id) DO NOTHING;

  -- Option 2: Auto-Logout previous active device (and free current device if bound elsewhere)
  UPDATE public.user_devices
  SET is_active = FALSE, unbound_at = NOW()
  WHERE (user_id = v_user_id OR device_id = p_device_id)
    AND is_active = TRUE;

  INSERT INTO public.user_devices (user_id, device_id, device_name, platform, os_version, is_active)
  VALUES (v_user_id, p_device_id, p_device_name, p_platform, p_os_version, TRUE);

  SELECT * INTO v_sub FROM public.user_subscriptions WHERE user_id = v_user_id;

  IF NOT FOUND THEN
    SELECT EXISTS(
      SELECT 1 FROM public.trial_claimed_devices WHERE device_id = p_device_id
    ) INTO v_device_trial_used;

    IF v_device_trial_used THEN
      INSERT INTO public.user_subscriptions (user_id, status, trial_starts_at, trial_expires_at)
      VALUES (v_user_id, 'expired', NOW(), NOW());
    ELSE
      INSERT INTO public.trial_claimed_devices (device_id, first_user_id)
      VALUES (p_device_id, v_user_id)
      ON CONFLICT (device_id) DO NOTHING;

      INSERT INTO public.user_subscriptions (user_id, status, trial_starts_at, trial_expires_at)
      VALUES (v_user_id, 'trial', NOW(), NOW() + INTERVAL '7 days');
    END IF;
  END IF;

  SELECT * INTO v_user_row FROM public.users WHERE id = v_user_id;
  SELECT * INTO v_sub FROM public.user_subscriptions WHERE user_id = v_user_id;

  RETURN jsonb_build_object(
    'user', to_jsonb(v_user_row),
    'active_device_id', p_device_id,
    'subscription', to_jsonb(v_sub)
  );
END;
$$;

-- Call on app startup / foreground / periodic sync to check if still the active device
CREATE OR REPLACE FUNCTION public.verify_device_session(p_device_id VARCHAR)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_is_valid BOOLEAN;
  v_user_row RECORD;
  v_sub RECORD;
BEGIN
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('valid', FALSE, 'reason', 'NOT_AUTHENTICATED');
  END IF;

  SELECT EXISTS(
    SELECT 1 FROM public.user_devices
    WHERE user_id = v_user_id
      AND device_id = p_device_id
      AND is_active = TRUE
  ) INTO v_is_valid;

  IF NOT v_is_valid THEN
    RETURN jsonb_build_object('valid', FALSE, 'reason', 'LOGGED_IN_OTHER_DEVICE');
  END IF;

  UPDATE public.user_devices
  SET last_seen_at = NOW()
  WHERE user_id = v_user_id AND device_id = p_device_id AND is_active = TRUE;

  UPDATE public.user_subscriptions
  SET status = 'expired'
  WHERE user_id = v_user_id
    AND (
      (status = 'trial' AND trial_expires_at <= NOW())
      OR (status = 'active' AND plan_expires_at IS NOT NULL AND plan_expires_at <= NOW())
    );

  SELECT * INTO v_user_row FROM public.users WHERE id = v_user_id;
  SELECT * INTO v_sub FROM public.user_subscriptions WHERE user_id = v_user_id;

  RETURN jsonb_build_object(
    'valid', TRUE,
    'user', to_jsonb(v_user_row),
    'subscription', to_jsonb(v_sub)
  );
END;
$$;

-- Deactivate current device on explicit sign-out
CREATE OR REPLACE FUNCTION public.logout_device_session(p_device_id VARCHAR)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN
    RETURN;
  END IF;

  UPDATE public.user_devices
  SET is_active = FALSE, unbound_at = NOW()
  WHERE user_id = v_user_id AND device_id = p_device_id AND is_active = TRUE;
END;
$$;

-- Subscription payment recorder (NOTE: Replace/gate behind verified Razorpay/Play Billing webhook before production)
CREATE OR REPLACE FUNCTION public.record_subscription_payment(
  p_plan_id VARCHAR,
  p_payment_method VARCHAR,
  p_gateway_txn_id VARCHAR,
  p_status VARCHAR,
  p_failure_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_plan RECORD;
  v_sub RECORD;
  v_tx RECORD;
  v_expires TIMESTAMPTZ;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT * INTO v_plan FROM public.subscription_plans WHERE id = p_plan_id AND is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid subscription plan';
  END IF;

  SELECT * INTO v_sub FROM public.user_subscriptions WHERE user_id = v_user_id;

  IF p_status = 'success' THEN
    v_expires := CASE
      WHEN v_plan.duration_days IS NULL THEN NULL
      ELSE NOW() + (v_plan.duration_days || ' days')::INTERVAL
    END;

    INSERT INTO public.user_subscriptions (user_id, plan_id, status, plan_starts_at, plan_expires_at)
    VALUES (v_user_id, v_plan.id, 'active', NOW(), v_expires)
    ON CONFLICT (user_id) DO UPDATE SET
      plan_id = EXCLUDED.plan_id,
      status = 'active',
      plan_starts_at = NOW(),
      plan_expires_at = EXCLUDED.plan_expires_at
    RETURNING * INTO v_sub;
  END IF;

  INSERT INTO public.payment_transactions (
    user_id, subscription_id, plan_id, gateway_txn_id, payment_method, amount_inr, status, failure_reason
  )
  VALUES (
    v_user_id, v_sub.id, v_plan.id, p_gateway_txn_id, p_payment_method, v_plan.price_inr, p_status, p_failure_reason
  )
  RETURNING * INTO v_tx;

  RETURN jsonb_build_object(
    'subscription', to_jsonb(v_sub),
    'transaction', to_jsonb(v_tx)
  );
END;
$$;

-- Enable Realtime on user_devices for instant online logout when another phone signs in
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'user_devices'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.user_devices;
  END IF;
END $$;
