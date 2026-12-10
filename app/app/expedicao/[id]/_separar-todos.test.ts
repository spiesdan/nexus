import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiClient } from "@/lib/api/client";

import { separarCargaInteira } from "./_separar-todos";

vi.mock("@/lib/api/client", () => ({ apiClient: { patch: vi.fn() } }));

describe("separarCargaInteira", () => {
  beforeEach(() => {
    vi.mocked(apiClient.patch).mockReset();
  });

  it("chama o PATCH em lote com separado: true e devolve a contagem", async () => {
    vi.mocked(apiClient.patch).mockResolvedValue({
      data: { separados: 2, total: 3, ja_separados: 1 },
    } as never);

    await expect(separarCargaInteira("carga-1")).resolves.toEqual({
      separados: 2,
      total: 3,
      jaSeparados: 1,
    });
    expect(apiClient.patch).toHaveBeenCalledTimes(1);
    expect(apiClient.patch).toHaveBeenCalledWith(
      "/api/v1/shipments/carga-1/orders/separacao",
      { separado: true },
    );
  });

  it("preserva zero da segunda chamada, quando nada mais está pendente", async () => {
    vi.mocked(apiClient.patch).mockResolvedValue({
      data: { separados: 0, total: 3, ja_separados: 3 },
    } as never);

    await expect(separarCargaInteira("carga-1")).resolves.toEqual({
      separados: 0,
      total: 3,
      jaSeparados: 3,
    });
  });

  it("recusa resposta sem a contagem em vez de fingir sucesso", async () => {
    vi.mocked(apiClient.patch).mockResolvedValue({ data: {} } as never);

    await expect(separarCargaInteira("carga-1")).rejects.toThrow(
      "Resposta inesperada ao separar a carga.",
    );
  });
});
