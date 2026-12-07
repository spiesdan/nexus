import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));

import { SeloDaNota } from "@/components/fiscal/AvisoIbscbs";

afterEach(cleanup);

describe("selo de nota sem IBS/CBS", () => {
  it("nota com o evento mostra o selo com o texto", () => {
    render(<SeloDaNota notaId="nota-1" avisos={{ "nota-1": "Nota 2027 sem RTC configurado." }} />);
    const selo = screen.getByTestId("aviso-ibscbs");
    expect(selo).toHaveTextContent("Emitida sem IBS/CBS");
    expect(selo).toHaveAttribute("title", "Nota 2027 sem RTC configurado.");
  });

  it("nota sem evento não renderiza selo nem espaço", () => {
    const { container } = render(<SeloDaNota notaId="nota-2" avisos={{}} />);
    expect(screen.queryByTestId("aviso-ibscbs")).not.toBeInTheDocument();
    expect(container.innerHTML).toBe("");
  });

  it("com várias notas, só a que tem o evento ganha o selo", () => {
    render(
      <>
        <div data-testid="linha-a">
          <SeloDaNota notaId="a" avisos={{ b: "sem RTC" }} />
        </div>
        <div data-testid="linha-b">
          <SeloDaNota notaId="b" avisos={{ b: "sem RTC" }} />
        </div>
        <div data-testid="linha-c">
          <SeloDaNota notaId="c" avisos={{ b: "sem RTC" }} />
        </div>
      </>,
    );
    expect(screen.getAllByTestId("aviso-ibscbs")).toHaveLength(1);
    expect(screen.getByTestId("linha-b")).toHaveTextContent("Emitida sem IBS/CBS");
    expect(screen.getByTestId("linha-a").textContent).toBe("");
    expect(screen.getByTestId("linha-c").textContent).toBe("");
  });
});
