-- Reversão da migração `cadastro_fiscal`.
--
-- Como usar: ver a reversão de `backup_agenda`.
--
-- **O que se perde**: as regras de imposto e o NCM, o CEST e a origem dos
-- produtos. Preço, estoque e vendas não mudam.

BEGIN;

DROP INDEX "idx_produtos_perfil_tributario";
ALTER TABLE "produtos"
  DROP CONSTRAINT "produtos_perfil_tributario_id_fkey",
  DROP CONSTRAINT "ck_produtos_fiscal",
  DROP COLUMN "ncm",
  DROP COLUMN "cest",
  DROP COLUMN "origem";

-- A regra apontada deixa de existir junto com a tabela.
UPDATE "produtos" SET "perfil_tributario_id" = NULL
  WHERE "perfil_tributario_id" IS NOT NULL;

DROP TABLE "perfis_tributarios";
DROP TABLE "configuracao_fiscal";

DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261226120000_cadastro_fiscal';

COMMIT;
