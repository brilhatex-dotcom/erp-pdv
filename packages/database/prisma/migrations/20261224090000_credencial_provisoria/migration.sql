-- Uma marca de "provisória" por credencial (ADR-0032).
--
-- Havia uma só para o PIN e a senha: quem escolhesse o próprio PIN no caixa
-- apagaria também a exigência sobre a senha, que continuaria sendo a que o
-- administrador digitou.
--
-- Quem estava marcado continua marcado, em cada credencial que tem. Isso inclui
-- quem trabalha há meses com o PIN que recebeu: nenhuma tela cobrava a troca.
--
-- Só expande: `precisa_trocar_credencial` continua gravada, e a versão anterior
-- do sistema funciona com o banco migrado.

ALTER TABLE "usuarios"
  ADD COLUMN "pin_provisorio" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "senha_provisoria" BOOLEAN NOT NULL DEFAULT false;

UPDATE "usuarios"
  SET "pin_provisorio" = "hash_pin" IS NOT NULL,
      "senha_provisoria" = "hash_senha" IS NOT NULL
  WHERE "precisa_trocar_credencial";
