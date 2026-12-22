-- Custo congelado no item da venda (ADR-0026).
--
-- Expand-contract: a coluna nasce **nula e sem valor padrão**, então a versão
-- anterior do servidor continua gravando venda sem saber que ela existe, e o
-- `ALTER` não reescreve a tabela — acrescentar coluna nula é instantâneo mesmo
-- com anos de histórico.
--
-- As vendas antigas **não** são preenchidas. O custo da época não foi guardado,
-- e usar o de hoje inventaria um passado que o relatório apresentaria como fato.
ALTER TABLE "venda_itens" ADD COLUMN "custo_unitario" BIGINT;

-- Zero é "não informado" em todo o resto do sistema. Aqui isso é NULL, e o banco
-- recusa o zero para que nenhuma venda apareça como 100% de lucro.
ALTER TABLE "venda_itens"
  ADD CONSTRAINT "ck_venda_itens_custo_positivo"
  CHECK ("custo_unitario" IS NULL OR "custo_unitario" > 0);

-- Reversão:
--   ALTER TABLE "venda_itens" DROP CONSTRAINT "ck_venda_itens_custo_positivo";
--   ALTER TABLE "venda_itens" DROP COLUMN "custo_unitario";
