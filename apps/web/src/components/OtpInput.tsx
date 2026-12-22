import { useRef, type ClipboardEvent, type KeyboardEvent } from "react";

export interface OtpInputProps {
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  invalid?: boolean;
  onComplete?: (code: string) => void;
}

/**
 * Accessible 6-digit OTP input supporting paste, auto-advance, backspace nav, and arrow keys.
 */
export function OtpInput({
  value,
  onChange,
  disabled = false,
  invalid = false,
  onComplete,
}: OtpInputProps) {
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  const digits = Array.from({ length: 6 }, (_, i) => value[i] ?? "");

  const updateAt = (index: number, raw: string) => {
    const cleaned = raw.replace(/\D/g, "");
    if (!cleaned) {
      const next = [...digits];
      next[index] = "";
      onChange(next.join(""));
      return;
    }

    if (cleaned.length > 1) {
      const next = cleaned.slice(0, 6).padEnd(6, "").split("").slice(0, 6);
      const joined = next.join("");
      onChange(joined);
      const focusIdx = Math.min(5, cleaned.length - 1);
      refs.current[focusIdx]?.focus();
      if (joined.length === 6 && onComplete) onComplete(joined);
      return;
    }

    const next = [...digits];
    next[index] = cleaned;
    const joined = next.join("");
    onChange(joined);

    if (index < 5) {
      refs.current[index + 1]?.focus();
    }
    if (joined.length === 6 && next.every((d) => d.length === 1) && onComplete) {
      onComplete(joined);
    }
  };

  const handleKeyDown = (index: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace") {
      if (digits[index]) {
        const next = [...digits];
        next[index] = "";
        onChange(next.join(""));
      } else if (index > 0) {
        refs.current[index - 1]?.focus();
        const next = [...digits];
        next[index - 1] = "";
        onChange(next.join(""));
      }
      e.preventDefault();
    } else if (e.key === "ArrowLeft" && index > 0) {
      refs.current[index - 1]?.focus();
      e.preventDefault();
    } else if (e.key === "ArrowRight" && index < 5) {
      refs.current[index + 1]?.focus();
      e.preventDefault();
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, 6);
    if (!pasted) return;
    e.preventDefault();
    onChange(pasted);
    const focusIdx = Math.min(5, pasted.length - 1);
    refs.current[focusIdx]?.focus();
    if (pasted.length === 6 && onComplete) onComplete(pasted);
  };

  return (
    <div className="otp-row" role="group" aria-label="6-digit verification code">
      {digits.map((digit, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="text"
          inputMode="numeric"
          autoComplete={i === 0 ? "one-time-code" : "off"}
          maxLength={6}
          value={digit}
          disabled={disabled}
          aria-label={`Digit ${i + 1} of 6`}
          aria-invalid={invalid}
          className={`otp-box ${invalid ? "invalid" : ""}`}
          onChange={(e) => updateAt(i, e.target.value)}
          onKeyDown={(e) => handleKeyDown(i, e)}
          onPaste={handlePaste}
        />
      ))}
    </div>
  );
}
