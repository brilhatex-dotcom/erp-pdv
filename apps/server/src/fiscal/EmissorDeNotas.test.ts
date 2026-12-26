import { ErroInfraestrutura } from "@erp/application";
import { type DomainError, err, ok, type Result } from "@erp/domain";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EmissorDeNotas } from "./EmissorDeNotas.js";

type Passada = Result<Date | undefined, DomainError>;

/** Cada passada só termina quando o teste mandar. */
function montar() {
  const passadas: { semEsperar: boolean; terminar: (com: Passada) => void }[] = [];
  const falhas: unknown[] = [];
  const executar = vi.fn(
    ({ semEsperar = false }: { semEsperar?: boolean } = {}) =>
      new Promise<Passada>((terminar) => {
        passadas.push({ semEsperar, terminar });
      }),
  );
  const emissor = new EmissorDeNotas({ executar }, (motivo) => falhas.push(motivo));

  return { emissor, executar, passadas, falhas };
}

const assentar = () => vi.advanceTimersByTimeAsync(0);
const daquiA = (ms: number) => new Date(Date.now() + ms);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("EmissorDeNotas", () => {
  it("🔑 nunca duas passadas juntas, e o que chega no meio não se perde", async () => {
    const { emissor, passadas } = montar();
    void emissor.acordar();
    await assentar();
    const depois = emissor.acordar();
    void emissor.acordar({ semEsperar: true });
    await assentar();
    expect(passadas).toHaveLength(1);

    passadas[0]?.terminar(ok(undefined));
    await assentar();
    // Os dois pedidos viraram uma passada só, com o que o segundo pediu.
    expect(passadas.map((passada) => passada.semEsperar)).toEqual([false, true]);

    passadas[1]?.terminar(ok(undefined));
    await depois;
    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
    expect(passadas).toHaveLength(2);
  });

  it("volta sozinho na hora marcada", async () => {
    const { emissor, passadas } = montar();
    void emissor.acordar();
    await assentar();
    passadas[0]?.terminar(ok(daquiA(10_000)));

    await vi.advanceTimersByTimeAsync(9_999);
    expect(passadas).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(passadas).toHaveLength(2);
  });

  it("hora marcada muito longe é conferida de hora em hora", async () => {
    const { emissor, passadas } = montar();
    void emissor.acordar();
    await assentar();
    passadas[0]?.terminar(ok(daquiA(60 * 24 * 60 * 60 * 1000)));

    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    expect(passadas).toHaveLength(2);
  });

  it("🔑 erro devolvido ou lançado: avisa, não derruba, e tenta de novo em um minuto", async () => {
    const { emissor, executar, passadas, falhas } = montar();
    const fora = new ErroInfraestrutura("BANCO_FORA", "Banco fora do ar.");
    void emissor.acordar();
    await assentar();
    passadas[0]?.terminar(err(fora));

    executar.mockRejectedValueOnce(new Error("defeito"));
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.advanceTimersByTimeAsync(60_000);

    expect(falhas).toEqual([fora, new Error("defeito")]);
    expect(executar).toHaveBeenCalledTimes(3);
  });

  it("parar espera a passada em curso, e nada acorda depois", async () => {
    const { emissor, passadas } = montar();
    void emissor.acordar();
    await assentar();
    let parou = false;
    void emissor.parar().then(() => (parou = true));
    await assentar();
    expect(parou).toBe(false);

    passadas[0]?.terminar(ok(daquiA(10)));
    await assentar();
    expect(parou).toBe(true);

    await emissor.acordar();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(passadas).toHaveLength(1);
  });
});
