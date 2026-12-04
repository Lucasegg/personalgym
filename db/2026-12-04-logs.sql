-- Migração aditiva: registro de ações e eventos de segurança (painel admin → Logs).
-- Guarda só um hash do IP (nunca o IP em si). Apagar: só registros com mais de 90 dias, pelo admin com senha.
CREATE TABLE IF NOT EXISTS ft_audit (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL,            -- acao | seguranca | erro
  severity text NOT NULL DEFAULT 'info', -- info | aviso | alta
  event text NOT NULL,
  user_id text,
  ip_hash text,
  method text,
  path text,
  status int,
  detail jsonb
);
CREATE INDEX IF NOT EXISTS ft_audit_at ON ft_audit (at DESC);
CREATE INDEX IF NOT EXISTS ft_audit_kind_at ON ft_audit (kind, at DESC);
GRANT SELECT, INSERT, DELETE ON ft_audit TO ft_app;
GRANT USAGE, SELECT ON SEQUENCE ft_audit_id_seq TO ft_app;
