import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HiddenCharRenderer } from "../src/components/HiddenCharRenderer";

describe("HiddenCharRenderer", () => {
  it("renders hostile HTML/script strings strictly as escaped text nodes (no XSS)", () => {
    const payload = '<img src=x onerror="alert(1)"><script>window.__xss=true</script>';
    const { container } = render(<HiddenCharRenderer text={payload} />);
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toBe(payload);
  });

  it("reveals invisible Unicode, bidi overrides, and BOM as explicit pill tokens", () => {
    const text = "safe\u200Bword\u202Ereverse\uFEFFend";
    render(<HiddenCharRenderer text={text} showSummary />);
    expect(screen.getByText("[U+200B ZWSP]")).toBeInTheDocument();
    expect(screen.getByText("[U+202E RLO]")).toBeInTheDocument();
    expect(screen.getByText("[U+FEFF BOM]")).toBeInTheDocument();
    expect(screen.getByTestId("hidden-char-summary")).toHaveTextContent("3 hidden Unicode chars");
  });

  it("flags Cyrillic homoglyph confusables explicitly", () => {
    const text = "p\u0430ypal"; // Cyrillic 'а'
    render(<HiddenCharRenderer text={text} showSummary />);
    expect(screen.getByTestId("homoglyph-summary")).toHaveTextContent("1 homoglyph");
    expect(screen.getByText(/U\+0430 CYR a/)).toBeInTheDocument();
  });
});
