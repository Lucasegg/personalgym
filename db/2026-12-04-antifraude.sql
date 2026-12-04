-- Migração aditiva: antifraude da indicação e do teste grátis.
-- ft_email_marks guarda só o hash do e-mail normalizado (sem pontos/+ no Gmail) e NÃO é apagada ao excluir a conta:
-- assim a mesma pessoa não ganha teste grátis nem é indicada duas vezes (legítimo interesse, LGPD art. 7º, IX).
CREATE TABLE IF NOT EXISTS ft_email_marks (
  email_hash text NOT NULL,
  kind text NOT NULL,            -- teste | indicado
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (email_hash, kind)
);
ALTER TABLE ft_referrals ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'pendente'; -- pendente | aguardando | premiada | bloqueada | cancelada
ALTER TABLE ft_referrals ADD COLUMN IF NOT EXISTS reason text;
ALTER TABLE ft_referrals ADD COLUMN IF NOT EXISTS email_hash text;
ALTER TABLE ft_referrals ADD COLUMN IF NOT EXISTS ip_hash text;
ALTER TABLE ft_orders ADD COLUMN IF NOT EXISTS payer_hash text;  -- hash de quem pagou (CPF, conta MP ou cartão), para barrar autoindicação
GRANT SELECT, INSERT, UPDATE, DELETE ON ft_email_marks TO ft_app;
