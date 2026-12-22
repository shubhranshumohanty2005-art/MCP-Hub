import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { RoleGate } from "../src/components/RoleGate";

describe("RoleGate", () => {
  it("hides children and displays required role when developer lacks reviewer permission", () => {
    render(
      <RoleGate userRole="developer" required="reviewer" showDenied>
        <button type="button">Approve Server</button>
      </RoleGate>,
    );

    expect(screen.queryByRole("button", { name: "Approve Server" })).not.toBeInTheDocument();
    expect(screen.getByTestId("permission-denied")).toHaveTextContent("Required: reviewer");
  });

  it("allows admin to access reviewer-gated actions", () => {
    render(
      <RoleGate userRole="admin" required="reviewer" showDenied>
        <button type="button">Approve Server</button>
      </RoleGate>,
    );

    expect(screen.getByRole("button", { name: "Approve Server" })).toBeInTheDocument();
  });
});
