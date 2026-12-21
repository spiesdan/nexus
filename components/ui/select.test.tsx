import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Select, SelectTrigger, SelectValue } from "@/components/ui/select";

afterEach(cleanup);

describe("Select Radix (F1 / D1-08) — mesmo campo do NativeSelect", () => {
  it("gatilho usa bg-bg + border-border-control, toque 44 px e foco visível", () => {
    render(
      <Select value="a">
        <SelectTrigger aria-label="Papel">
          <SelectValue />
        </SelectTrigger>
      </Select>,
    );
    const trigger = screen.getByRole("combobox", { name: "Papel" });
    expect(trigger.className).toContain("bg-bg");
    expect(trigger.className).toContain("border-border-control");
    expect(trigger.className).toContain("h-11");
    expect(trigger.className).toContain("lg:h-9");
    expect(trigger.className).toContain("focus-visible:ring-2");
    expect(trigger.className).toContain("aria-[invalid=true]:border-error");
  });
});
