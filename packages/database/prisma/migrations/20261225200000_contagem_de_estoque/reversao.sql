-- Reversão da migração `contagem_de_estoque`.
--
-- Como usar: ver a reversão de `backup_agenda`.
--
-- **O que se perde**: as contagens abertas e o registro de quem contou o quê.
-- As correções que as contagens confirmadas fizeram **ficam**: são movimentos
-- de estoque como os outros, e o saldo não muda.

BEGIN;

DROP TABLE "contagem_itens";
DROP TABLE "contagem_lancamentos";
DROP TABLE "contagens_estoque";

-- A versão anterior não conhece a permissão.
DELETE FROM "permissoes_papel" WHERE "permissao" = 'estoque:confirmar_inventario';

DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261225200000_contagem_de_estoque';

COMMIT;
