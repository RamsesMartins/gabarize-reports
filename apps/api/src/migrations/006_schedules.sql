-- Agendamento: executa o relatório publicado numa recorrência (cron) e envia o arquivo por e-mail.
CREATE TABLE schedules (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id   uuid NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  name        text NOT NULL,
  cron        text NOT NULL,
  timezone    text NOT NULL,
  -- valores dos parâmetros; datas aceitam "@hoje", "@inicio_mes_anterior"... resolvidas a cada disparo
  params      jsonb NOT NULL DEFAULT '{}',
  format      text NOT NULL CHECK (format IN ('pdf', 'xlsx')),
  recipients  text[] NOT NULL,
  subject     text,
  message     text,
  enabled     boolean NOT NULL DEFAULT true,
  owner_id    uuid NOT NULL REFERENCES users(id),
  next_run_at timestamptz,
  last_run_at timestamptz,
  last_status text,
  last_error  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX schedules_due_idx ON schedules (next_run_at) WHERE enabled;
CREATE INDEX schedules_report_idx ON schedules (report_id);

ALTER TABLE executions
  ADD COLUMN schedule_id    uuid REFERENCES schedules(id) ON DELETE SET NULL,
  ADD COLUMN delivery       text,   -- sent | failed | skipped (só execuções agendadas)
  ADD COLUMN delivery_error text;
