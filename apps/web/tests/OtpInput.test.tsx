import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { OtpInput } from "../src/components/OtpInput";

function Harness({ onComplete }: { onComplete?: (code: string) => void }) {
  const [val, setVal] = useState("");
  return <OtpInput value={val} onChange={setVal} onComplete={onComplete} />;
}

describe("OtpInput", () => {
  it("renders 6 numeric inputs and supports paste with completion callback", () => {
    const onComplete = vi.fn();
    render(<Harness onComplete={onComplete} />);

    const boxes = screen.getAllByRole("textbox");
    expect(boxes).toHaveLength(6);

    fireEvent.paste(boxes[0]!, {
      clipboardData: {
        getData: () => "12-34 56",
      },
    });

    expect(onComplete).toHaveBeenCalledWith("123456");
    expect(boxes[0]).toHaveValue("1");
    expect(boxes[5]).toHaveValue("6");
  });

  it("auto-advances on single digit entry and handles backspace navigation", () => {
    render(<Harness />);
    const boxes = screen.getAllByRole("textbox");

    boxes[0]!.focus();
    fireEvent.change(boxes[0]!, { target: { value: "9" } });
    expect(boxes[0]).toHaveValue("9");
    expect(document.activeElement).toBe(boxes[1]);

    fireEvent.keyDown(boxes[1]!, { key: "Backspace" });
    expect(document.activeElement).toBe(boxes[0]);
    expect(boxes[0]).toHaveValue("");
  });
});
