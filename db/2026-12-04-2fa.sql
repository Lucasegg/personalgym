-- Migração aditiva: verificação em duas etapas (app autenticador TOTP ou código por e-mail).
CREATE TABLE IF NOT EXISTS ft_mfa (
  user_id text PRIMARY KEY,
  method text,                    -- totp | email
  enabled boolean NOT NULL DEFAULT false,
  secret text,                    -- segredo TOTP criptografado (AES-256-GCM)
  pending_method text,            -- método em configuração (ainda não confirmado)
  pending_secret text,
  epoch int NOT NULL DEFAULT 0,   -- muda ao ativar/desativar: invalida aparelhos lembrados
  last_step bigint NOT NULL DEFAULT 0, -- último código TOTP usado (contra reuso)
  recovery jsonb NOT NULL DEFAULT '[]', -- hashes dos códigos de recuperação
  email_code text,                -- hash do código enviado por e-mail
  email_exp timestamptz,
  email_tries int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON ft_mfa TO ft_app;
-- Exclusão de conta (LGPD) também apaga a configuração de duas etapas.
CREATE OR REPLACE FUNCTION public.ft_delete_user(p_uid text)
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $function$ DECLARE n integer; BEGIN
 DELETE FROM public.ft_logs WHERE user_id = p_uid; DELETE FROM public.ft_state WHERE user_id = p_uid; DELETE FROM public.ft_messages WHERE user_id = p_uid;
 DELETE FROM public.ft_push WHERE user_id = p_uid; DELETE FROM public.ft_reminders WHERE user_id = p_uid; DELETE FROM public.ft_refcodes WHERE user_id = p_uid;
 DELETE FROM public.ft_referrals WHERE referred = p_uid OR referrer = p_uid; DELETE FROM public.ft_notices WHERE user_id = p_uid; DELETE FROM public.ft_mfa WHERE user_id = p_uid;
 DELETE FROM neon_auth."user" WHERE id::text = p_uid; GET DIAGNOSTICS n = ROW_COUNT; RETURN n; END $function$;
