-- A consulta (conexão + SQL) passa a fazer parte de cada versão do relatório: versão publicada = layout + consulta.
-- `source` nulo = a versão usa o dataset do relatório (datasets compartilhados e versões antigas).
ALTER TABLE report_versions ADD COLUMN source jsonb;

-- relatórios com consulta própria: congela em cada versão existente a consulta que o relatório tem hoje
UPDATE report_versions v
   SET source = jsonb_build_object('connectionId', d.connection_id, 'sql', d.sql)
  FROM reports r JOIN datasets d ON d.id = r.dataset_id
 WHERE v.report_id = r.id AND d.embedded;
