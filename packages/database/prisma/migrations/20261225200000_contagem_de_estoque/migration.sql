-- Contagem de estoque (ADR-0038).
--
-- Só expande: três tabelas novas e uma permissão a mais nos papéis de fábrica.
-- A correção do estoque usa os movimentos que já existem, com a origem
-- INVENTARIO que o banco conhece desde a primeira versão.

CREATE TABLE "contagens_estoque" (
    "id" UUID NOT NULL,
    -- NULL é a loja inteira.
    "categoria_id" UUID,
    "categoria_nome" VARCHAR(60),
    "situacao" VARCHAR(10) NOT NULL,
    "aberta_em" TIMESTAMPTZ(3) NOT NULL,
    "aberta_por_id" UUID NOT NULL,
    "encerrada_em" TIMESTAMPTZ(3),
    "encerrada_por_id" UUID,

    CONSTRAINT "contagens_estoque_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ck_contagens_situacao"
      CHECK ("situacao" IN ('ABERTA', 'CONFIRMADA', 'CANCELADA')),
    CONSTRAINT "ck_contagens_categoria"
      CHECK (("categoria_id" IS NULL) = ("categoria_nome" IS NULL)),
    -- Encerrada tem sempre quem encerrou: é a pergunta que se faz depois.
    CONSTRAINT "ck_contagens_encerramento"
      CHECK (
        ("situacao" = 'ABERTA') = ("encerrada_em" IS NULL)
        AND ("encerrada_em" IS NULL) = ("encerrada_por_id" IS NULL)
      ),
    CONSTRAINT "contagens_estoque_categoria_id_fkey"
      FOREIGN KEY ("categoria_id") REFERENCES "categorias"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "contagens_estoque_aberta_por_id_fkey"
      FOREIGN KEY ("aberta_por_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "contagens_estoque_encerrada_por_id_fkey"
      FOREIGN KEY ("encerrada_por_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "idx_contagens_abertura" ON "contagens_estoque"("aberta_em");

-- Duas abertas da mesma coisa dividiriam a loja ao meio. O caso de uso já
-- recusa; isto vale para as duas pessoas que tocam em "Abrir" ao mesmo tempo.
-- O COALESCE existe porque dois NULL são diferentes para um índice único.
CREATE UNIQUE INDEX "uq_contagens_abertas"
  ON "contagens_estoque"(
    COALESCE("categoria_id", '00000000-0000-0000-0000-000000000000'::UUID)
  )
  WHERE "situacao" = 'ABERTA';

CREATE TABLE "contagem_lancamentos" (
    "id" UUID NOT NULL,
    -- A ordem em que o servidor gravou. O `id` vem da tela, e o relógio de um
    -- celular não decide se a recontagem foi pedida antes ou depois.
    "ordem" BIGSERIAL NOT NULL,
    "contagem_id" UUID NOT NULL,
    "produto_id" UUID NOT NULL,
    "tipo" VARCHAR(10) NOT NULL,
    -- Milésimos, na unidade do produto.
    "quantidade" BIGINT,
    "unidade" VARCHAR(6),
    -- Como a pessoa contou: 3 fardos.
    "quantidade_informada" BIGINT,
    "unidade_informada" VARCHAR(6),
    "contado_em" TIMESTAMPTZ(3) NOT NULL,
    "registrado_em" TIMESTAMPTZ(3) NOT NULL,
    "usuario_id" UUID NOT NULL,
    "anula_id" UUID,

    CONSTRAINT "contagem_lancamentos_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ck_contagem_lancamentos_tipo"
      CHECK ("tipo" IN ('CONTAGEM', 'ANULACAO', 'RECONTAGEM')),
    CONSTRAINT "ck_contagem_lancamentos_quantidade"
      CHECK (
        CASE WHEN "tipo" = 'CONTAGEM'
          THEN "quantidade" >= 0 AND "quantidade_informada" >= 0
               AND "quantidade" IS NOT NULL AND "quantidade_informada" IS NOT NULL
               AND "unidade" IS NOT NULL AND "unidade_informada" IS NOT NULL
          ELSE num_nonnulls(
                 "quantidade", "unidade", "quantidade_informada", "unidade_informada"
               ) = 0
        END
      ),
    CONSTRAINT "ck_contagem_lancamentos_anulacao"
      CHECK (("tipo" = 'ANULACAO') = ("anula_id" IS NOT NULL)),
    CONSTRAINT "contagem_lancamentos_contagem_id_fkey"
      FOREIGN KEY ("contagem_id") REFERENCES "contagens_estoque"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "contagem_lancamentos_produto_id_fkey"
      FOREIGN KEY ("produto_id") REFERENCES "produtos"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "contagem_lancamentos_usuario_id_fkey"
      FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "contagem_lancamentos_anula_id_fkey"
      FOREIGN KEY ("anula_id") REFERENCES "contagem_lancamentos"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "idx_contagem_lancamentos_contagem"
  ON "contagem_lancamentos"("contagem_id", "ordem");
CREATE INDEX "idx_contagem_lancamentos_produto" ON "contagem_lancamentos"("produto_id");

CREATE TRIGGER trg_contagem_lancamentos_imutavel
  BEFORE UPDATE OR DELETE ON "contagem_lancamentos"
  FOR EACH ROW EXECUTE FUNCTION impedir_alteracao_de_fato();

-- O que a confirmação encontrou, produto a produto. Os que bateram não geram
-- movimento, e sem esta tabela ninguém saberia que foram conferidos.
CREATE TABLE "contagem_itens" (
    "contagem_id" UUID NOT NULL,
    "produto_id" UUID NOT NULL,
    "contado" BIGINT NOT NULL,
    "esperado" BIGINT NOT NULL,
    -- Centavos. NULL é "não informado", como em `venda_itens`.
    "custo_unitario" BIGINT,

    CONSTRAINT "contagem_itens_pkey" PRIMARY KEY ("contagem_id", "produto_id"),
    CONSTRAINT "contagem_itens_contagem_id_fkey"
      FOREIGN KEY ("contagem_id") REFERENCES "contagens_estoque"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "contagem_itens_produto_id_fkey"
      FOREIGN KEY ("produto_id") REFERENCES "produtos"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "idx_contagem_itens_produto" ON "contagem_itens"("produto_id");

CREATE TRIGGER trg_contagem_itens_imutavel
  BEFORE UPDATE OR DELETE ON "contagem_itens"
  FOR EACH ROW EXECUTE FUNCTION impedir_alteracao_de_fato();

-- Papel de fábrica não recebe sozinho o que a versão nova acrescentou ao
-- catálogo. Só papéis `padrao`: o papel que a loja criou é dela.
INSERT INTO "permissoes_papel" ("papel_id", "permissao")
SELECT p."id", 'estoque:confirmar_inventario'
FROM "papeis" p
WHERE p."padrao" AND p."codigo" IN ('GERENTE', 'ADMIN')
ON CONFLICT DO NOTHING;
