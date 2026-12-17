import { defineConfig } from 'vitest/config';

// Os arquivos de teste compartilham o "banco do cliente" (tabela gz_sales) e o teste de carga mede
// sessões no servidor: rodar um arquivo por vez evita interferência.
export default defineConfig({ test: { fileParallelism: false } });
