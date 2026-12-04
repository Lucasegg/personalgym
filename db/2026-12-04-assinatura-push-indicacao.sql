-- Migração aditiva (só cria): assinatura no cartão, notificações, indicações e avisos enviados.
CREATE TABLE IF NOT EXISTS ft_subs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL,
  mp_preapproval_id text UNIQUE,
  status text NOT NULL DEFAULT 'pendente', -- pendente | ativa | pausada | cancelada
  amount_cents int NOT NULL,
  payer_email text,
  next_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  checked_at timestamptz
);
CREATE INDEX IF NOT EXISTS ft_subs_user ON ft_subs (user_id);
ALTER TABLE ft_orders ADD COLUMN IF NOT EXISTS sub_id uuid;
CREATE UNIQUE INDEX IF NOT EXISTS ft_orders_mp_payment ON ft_orders (mp_payment_id) WHERE mp_payment_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS ft_push (
  endpoint text PRIMARY KEY,
  user_id text NOT NULL,
  p256dh text NOT NULL,
  auth text NOT NULL,
  fails int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ft_push_user ON ft_push (user_id);
CREATE TABLE IF NOT EXISTS ft_reminders (
  user_id text PRIMARY KEY,
  days smallint[] NOT NULL DEFAULT '{}', -- 0 = domingo ... 6 = sábado
  enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ft_refcodes (
  user_id text PRIMARY KEY,
  code text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ft_referrals (
  referred text PRIMARY KEY,
  referrer text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  rewarded_at timestamptz,
  order_id uuid
);
CREATE INDEX IF NOT EXISTS ft_referrals_referrer ON ft_referrals (referrer);
CREATE TABLE IF NOT EXISTS ft_notices (
  user_id text NOT NULL,
  kind text NOT NULL,
  ref text NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, kind, ref)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON ft_subs, ft_push, ft_reminders, ft_refcodes, ft_referrals, ft_notices TO ft_app;
-- Exclusão de conta (LGPD) passa a apagar também inscrições de notificação, lembretes, código e indicações.
CREATE OR REPLACE FUNCTION public.ft_delete_user(p_uid text)
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $function$ DECLARE n integer; BEGIN
 DELETE FROM public.ft_logs WHERE user_id = p_uid; DELETE FROM public.ft_state WHERE user_id = p_uid; DELETE FROM public.ft_messages WHERE user_id = p_uid;
 DELETE FROM public.ft_push WHERE user_id = p_uid; DELETE FROM public.ft_reminders WHERE user_id = p_uid; DELETE FROM public.ft_refcodes WHERE user_id = p_uid;
 DELETE FROM public.ft_referrals WHERE referred = p_uid OR referrer = p_uid; DELETE FROM public.ft_notices WHERE user_id = p_uid;
 DELETE FROM neon_auth."user" WHERE id::text = p_uid; GET DIAGNOSTICS n = ROW_COUNT; RETURN n; END $function$;
