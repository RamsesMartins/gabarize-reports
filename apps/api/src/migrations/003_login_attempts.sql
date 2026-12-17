-- Contagem de falhas de login por conta (bloqueio temporário) sem varrer o audit_log inteiro.
CREATE INDEX IF NOT EXISTS audit_login_failed_idx ON audit_log ((lower(detail->>'email')), at) WHERE action = 'login_failed';
