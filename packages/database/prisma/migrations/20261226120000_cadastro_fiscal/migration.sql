-- Cadastro fiscal (ADR-0039).
--
-- Só expande: duas tabelas novas e três colunas em `produtos`, todas com valor
-- neutro. Loja que não emite nota não percebe diferença nenhuma (ADR-0016).

CREATE TABLE "perfis_tributarios" (
    "id" UUID NOT NULL,
    "nome" VARCHAR(60) NOT NULL,
    "nome_busca" TEXT NOT NULL,
    "situacao_icms" VARCHAR(3) NOT NULL,
    "natureza" VARCHAR(4) NOT NULL,
    "classificacao_reforma" VARCHAR(6),
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "criado_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "perfis_tributarios_pkey" PRIMARY KEY ("id"),
    -- Só a forma. Quais códigos valem muda por nota técnica, e listar os de hoje
    -- aqui exigiria uma migração em cada loja a cada mudança.
    CONSTRAINT "ck_perfis_codigos" CHECK (
      "situacao_icms" ~ '^[0-9]{3}$'
      AND "natureza" ~ '^[0-9]{4}$'
      AND "classificacao_reforma" ~ '^[0-9]{6}$'
    )
);

CREATE UNIQUE INDEX "perfis_tributarios_nome_busca_key" ON "perfis_tributarios"("nome_busca");

CREATE TABLE "configuracao_fiscal" (
    "id" UUID NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT false,
    "unica" BOOLEAN NOT NULL DEFAULT true,
    "criado_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "configuracao_fiscal_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ck_configuracao_fiscal_unica" CHECK ("unica")
);

CREATE UNIQUE INDEX "configuracao_fiscal_unica_key" ON "configuracao_fiscal"("unica");

ALTER TABLE "produtos"
  ADD COLUMN "ncm" VARCHAR(8),
  ADD COLUMN "cest" VARCHAR(7),
  ADD COLUMN "origem" VARCHAR(1) NOT NULL DEFAULT '0',
  ADD CONSTRAINT "ck_produtos_fiscal" CHECK (
    "ncm" ~ '^[0-9]{8}$' AND "cest" ~ '^[0-9]{7}$' AND "origem" ~ '^[0-8]$'
  );

-- A coluna existia sem tabela para apontar, e nenhuma versão gravou nela.
UPDATE "produtos" SET "perfil_tributario_id" = NULL
  WHERE "perfil_tributario_id" IS NOT NULL;

ALTER TABLE "produtos"
  ADD CONSTRAINT "produtos_perfil_tributario_id_fkey"
  FOREIGN KEY ("perfil_tributario_id") REFERENCES "perfis_tributarios"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "idx_produtos_perfil_tributario" ON "produtos"("perfil_tributario_id");
