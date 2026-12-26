import type { ReactNode } from "react";

const TONS = {
  erro: { papel: "alert", classe: "border-erro bg-erro-suave" },
  ok: { papel: "status", classe: "border-ok bg-ok-suave" },
  atencao: { papel: "status", classe: "border-atencao bg-atencao-suave" },
} as const;

export function Aviso({
  tom,
  children,
}: {
  readonly tom: keyof typeof TONS;
  readonly children: ReactNode;
}): ReactNode {
  const { papel, classe } = TONS[tom];

  return (
    <div role={papel} className={`rounded-md border px-3 py-2 text-tinta ${classe}`}>
      {children}
    </div>
  );
}
