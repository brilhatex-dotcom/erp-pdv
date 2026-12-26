-- Reversão da migração `documentos_fiscais`.
--
-- Como usar: ver a reversão de `backup_agenda`.
--
-- **O que se perde**: as notas, a numeração e os XMLs. Antes de existir um
-- provedor contratado, só há notas simuladas, no banco de treinamento. Depois,
-- a lei manda guardar os XMLs: exporte-os antes.

BEGIN;

DROP TABLE "documentos_fiscais_fatos";
DROP FUNCTION impedir_alteracao_fato_fiscal();
DROP TABLE "documentos_fiscais";
DROP TABLE "series_fiscais";
DROP TYPE "SituacaoDocumentoFiscal";

DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261226180000_documentos_fiscais';

COMMIT;
