-- Reversão da migração `credencial_provisoria`.
--
-- Como usar, numa instalação que precisa voltar à versão anterior:
--
--   1. cópia de segurança antes de tudo (a tela de cópias, ou `pg_dump`);
--   2. `psql -v ON_ERROR_STOP=1 -f reversao.sql` no banco da loja;
--   3. instalar a versão anterior.
--
-- O próprio script tira a migração de `_prisma_migrations`, pelo mesmo motivo
-- da reversão de `balcao_completo`: sem isso, a versão anterior acharia o banco
-- à frente dela.
--
-- **O que se perde**: qual das duas credenciais é provisória. A coluna antiga,
-- que o sistema nunca deixou de gravar, diz só que alguma é.

BEGIN;

ALTER TABLE "usuarios"
  DROP COLUMN "pin_provisorio",
  DROP COLUMN "senha_provisoria";

DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261224090000_credencial_provisoria';

COMMIT;
