-- Consulta "própria" do relatório: o dataset é criado junto com o relatório, editado dentro do designer,
-- não aparece na lista de Datasets compartilhados e some junto com o relatório.
ALTER TABLE datasets ADD COLUMN embedded boolean NOT NULL DEFAULT false;
