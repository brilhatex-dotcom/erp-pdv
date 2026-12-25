-- Computadores de caixa ligados ao servidor (ADR-0036).
--
-- Só expande: tabela nova, sem mexer em nenhuma outra. Os `estacao_id` que já
-- existem em sessões e vendas continuam como estão, e **não** ganham chave
-- estrangeira para cá: o caixa do próprio servidor nunca passa por esta tabela.

CREATE TABLE "estacoes_caixa" (
    "id" UUID NOT NULL,
    "nome" VARCHAR(40) NOT NULL,
    "codigo_resumo" CHAR(64),
    "codigo_expira_em" TIMESTAMPTZ(3),
    "credencial" CHAR(64),
    "criada_em" TIMESTAMPTZ(3) NOT NULL,
    "ligada_em" TIMESTAMPTZ(3),
    "desligada_em" TIMESTAMPTZ(3),
    "vista_em" TIMESTAMPTZ(3),

    CONSTRAINT "estacoes_caixa_pkey" PRIMARY KEY ("id"),
    -- Código sem prazo valeria para sempre.
    CONSTRAINT "ck_estacoes_caixa_codigo"
      CHECK (("codigo_resumo" IS NULL) = ("codigo_expira_em" IS NULL)),
    -- Desligada é sem chave: um registro com as duas coisas seria um computador
    -- roubado que ainda entrega vendas.
    CONSTRAINT "ck_estacoes_caixa_desligada"
      CHECK ("desligada_em" IS NULL OR "credencial" IS NULL)
);

CREATE UNIQUE INDEX "uq_estacoes_caixa_codigo" ON "estacoes_caixa"("codigo_resumo");
CREATE UNIQUE INDEX "uq_estacoes_caixa_credencial" ON "estacoes_caixa"("credencial");
