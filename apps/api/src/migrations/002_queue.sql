-- Execução assíncrona: estados da fila, heartbeat, cancelamento e arquivos gerados.
ALTER TABLE executions DROP CONSTRAINT executions_status_check;
ALTER TABLE executions ADD CONSTRAINT executions_status_check
  CHECK (status IN ('queued', 'running', 'success', 'error', 'canceled'));

ALTER TABLE executions
  ADD COLUMN error_code       text,
  ADD COLUMN enqueued_at      timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN heartbeat_at     timestamptz,
  ADD COLUMN cancel_requested boolean NOT NULL DEFAULT false;

-- started_at passa a significar "começou a rodar" (antes era o momento do pedido)
UPDATE executions SET enqueued_at = started_at;
ALTER TABLE executions ALTER COLUMN started_at DROP NOT NULL, ALTER COLUMN started_at DROP DEFAULT;

CREATE TABLE execution_files (
  execution_id uuid PRIMARY KEY REFERENCES executions(id) ON DELETE CASCADE,
  mime         text NOT NULL,
  filename     text NOT NULL,
  size         integer NOT NULL,
  content      bytea NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX execution_files_created_idx ON execution_files (created_at);
CREATE INDEX executions_active_idx ON executions (status) WHERE status IN ('queued', 'running');
CREATE INDEX executions_user_enq_idx ON executions (user_id, enqueued_at DESC);
