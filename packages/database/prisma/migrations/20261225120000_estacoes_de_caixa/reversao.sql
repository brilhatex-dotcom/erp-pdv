-- Reversão da migração `estacoes_de_caixa`.
--
-- Como usar: ver a reversão de `backup_agenda`.
--
-- **O que se perde**: a ligação dos outros caixas. A versão anterior não os
-- conhece, então eles vendem com o servidor no ar e a fila deles espera. Ao
-- voltar para a versão nova, cada um precisa de um código novo — e as vendas
-- que ficaram na fila entram.

BEGIN;

DROP TABLE "estacoes_caixa";

DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261225120000_estacoes_de_caixa';

COMMIT;
