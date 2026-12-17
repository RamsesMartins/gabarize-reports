CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL,
  name          text NOT NULL,
  password_hash text NOT NULL,
  role          text NOT NULL CHECK (role IN ('admin', 'designer', 'viewer')),
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_uq ON users (lower(email));

CREATE TABLE connections (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name           text NOT NULL UNIQUE,
  dialect        text NOT NULL CHECK (dialect IN ('postgres', 'mysql', 'mssql', 'oracle')),
  host           text NOT NULL,
  port           integer,
  database       text NOT NULL,
  username       text NOT NULL,
  password_enc   text NOT NULL,
  ssl            boolean NOT NULL DEFAULT false,
  trust_cert     boolean NOT NULL DEFAULT false,
  pool_max       integer NOT NULL DEFAULT 10,
  max_concurrent integer NOT NULL DEFAULT 10,
  created_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE datasets (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL UNIQUE,
  description   text,
  connection_id uuid NOT NULL REFERENCES connections(id) ON DELETE RESTRICT,
  sql           text NOT NULL,
  fields        jsonb NOT NULL DEFAULT '[]',
  created_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE reports (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name              text NOT NULL UNIQUE,
  description       text,
  dataset_id        uuid NOT NULL REFERENCES datasets(id) ON DELETE RESTRICT,
  visibility        text NOT NULL DEFAULT 'restricted' CHECK (visibility IN ('restricted', 'all_users')),
  published_version integer,
  created_by        uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE report_versions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id  uuid NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  version    integer NOT NULL,
  template   jsonb NOT NULL,
  comment    text,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (report_id, version)
);

CREATE TABLE report_grants (
  report_id uuid NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  user_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (report_id, user_id)
);

CREATE TABLE executions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id   uuid REFERENCES reports(id) ON DELETE SET NULL,
  report_name text NOT NULL,
  version     integer NOT NULL,
  user_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  params      jsonb NOT NULL DEFAULT '{}',
  format      text NOT NULL,
  status      text NOT NULL CHECK (status IN ('running', 'success', 'error')),
  row_count   integer,
  bytes       integer,
  error       text,
  started_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX executions_user_idx ON executions (user_id, started_at DESC);
CREATE INDEX executions_report_idx ON executions (report_id, started_at DESC);

CREATE TABLE audit_log (
  id        bigserial PRIMARY KEY,
  user_id   uuid,
  action    text NOT NULL,
  entity    text NOT NULL,
  entity_id text,
  detail    jsonb,
  at        timestamptz NOT NULL DEFAULT now()
);
