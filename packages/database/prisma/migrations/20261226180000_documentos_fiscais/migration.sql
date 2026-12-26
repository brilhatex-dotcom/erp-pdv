-- Documentos fiscais (ADR-0040).
--
-- Só expande: três tabelas novas, vazias. Na loja de verdade continuam vazias
-- até existir um provedor contratado (ADR-0022).

CREATE TYPE "SituacaoDocumentoFiscal" AS ENUM (
  'PENDENTE', 'CONTINGENCIA', 'AUTORIZADO', 'REJEITADO',
  'CANCELADO', 'INUTILIZADO', 'DISPENSADO'
);

-- Uma série por estação: dois caixas nunca disputam o mesmo número.
CREATE TABLE "series_fiscais" (
    "estacao_id" UUID NOT NULL,
    "serie" INTEGER NOT NULL,
    "proximo_numero" INTEGER NOT NULL,

    CONSTRAINT "series_fiscais_pkey" PRIMARY KEY ("estacao_id"),
    -- Os limites do layout da nota.
    CONSTRAINT "ck_series_fiscais_limites" CHECK (
      "serie" BETWEEN 1 AND 999 AND "proximo_numero" BETWEEN 1 AND 1000000000
    )
);

CREATE UNIQUE INDEX "series_fiscais_serie_key" ON "series_fiscais"("serie");

CREATE TABLE "documentos_fiscais" (
    "id" UUID NOT NULL,
    "venda_id" UUID NOT NULL,
    "estacao_id" UUID NOT NULL,
    "situacao" "SituacaoDocumentoFiscal" NOT NULL,
    "serie" INTEGER,
    "numero" INTEGER,
    "envio_sem_resposta" BOOLEAN NOT NULL,
    "tentativas" INTEGER NOT NULL,
    "proxima_tentativa_em" TIMESTAMPTZ(3),
    "chave" VARCHAR(44),
    "protocolo" VARCHAR(60),
    "erro_categoria" VARCHAR(40),
    "erro_mensagem" TEXT,
    "motivo_cancelamento" VARCHAR(200),
    "criado_em" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "documentos_fiscais_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "documentos_fiscais_venda_id_fkey" FOREIGN KEY ("venda_id")
      REFERENCES "vendas"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ck_documentos_numeracao" CHECK (("serie" IS NULL) = ("numero" IS NULL)),
    CONSTRAINT "ck_documentos_erro" CHECK (
      ("erro_categoria" IS NULL) = ("erro_mensagem" IS NULL)
    ),
    -- Nota que vale para o cliente tem número e chave de acesso.
    CONSTRAINT "ck_documentos_chave" CHECK (
      "situacao" NOT IN ('AUTORIZADO', 'CONTINGENCIA', 'CANCELADO')
      OR ("numero" IS NOT NULL AND "chave" IS NOT NULL)
    )
);

-- 🔑 Uma venda, uma nota.
CREATE UNIQUE INDEX "documentos_fiscais_venda_id_key" ON "documentos_fiscais"("venda_id");
-- 🔑 Nenhum número sai duas vezes.
CREATE UNIQUE INDEX "uq_documentos_serie_numero" ON "documentos_fiscais"("serie", "numero");
CREATE UNIQUE INDEX "documentos_fiscais_chave_key" ON "documentos_fiscais"("chave");
-- A lista da tela: as últimas do caixa.
CREATE INDEX "idx_documentos_estacao" ON "documentos_fiscais"("estacao_id", "criado_em");
-- O que falta pedir ao provedor. Parcial: quase toda nota já terminou.
CREATE INDEX "idx_documentos_a_processar" ON "documentos_fiscais"("proxima_tentativa_em")
  WHERE "proxima_tentativa_em" IS NOT NULL;

-- A história de cada documento, com o XML de cada autorização e evento.
CREATE TABLE "documentos_fiscais_fatos" (
    "id" UUID NOT NULL,
    "documento_id" UUID NOT NULL,
    "ocorrido_em" TIMESTAMPTZ(3) NOT NULL,
    "situacao" "SituacaoDocumentoFiscal" NOT NULL,
    "mensagem" TEXT,
    "protocolo" VARCHAR(60),
    "xml" TEXT,

    CONSTRAINT "documentos_fiscais_fatos_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "documentos_fiscais_fatos_documento_id_fkey" FOREIGN KEY ("documento_id")
      REFERENCES "documentos_fiscais"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "idx_documentos_fatos" ON "documentos_fiscais_fatos"("documento_id", "ocorrido_em");

-- Fato fiscal só cresce (princípio 5): é o que se mostra ao Fisco.
CREATE FUNCTION impedir_alteracao_fato_fiscal()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION
    'documentos_fiscais_fatos e append-only: % recusado', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_documentos_fiscais_fatos_imutavel
  BEFORE UPDATE OR DELETE ON "documentos_fiscais_fatos"
  FOR EACH ROW EXECUTE FUNCTION impedir_alteracao_fato_fiscal();
