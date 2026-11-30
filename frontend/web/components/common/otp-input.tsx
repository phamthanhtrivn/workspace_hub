"use client";

import React, { useRef, useState, KeyboardEvent, ClipboardEvent } from "react";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";

interface OtpInputProps {
  length?: number;
  value: string;
  onChange: (value: string) => void;
  className?: string;
  label?: string;
  error?: string;
  description?: string;
  inputRef?: React.Ref<HTMLInputElement>;
  onBlur?: React.FocusEventHandler<HTMLInputElement>;
  disabled?: boolean;
}

export const OtpInput = React.memo(function OtpInput({
  length = 6,
  value,
  onChange,
  className,
  label = "Verification code",
  error,
  description,
  inputRef,
  onBlur,
  disabled,
}: OtpInputProps) {
  const id = React.useId();
  const [activeInput, setActiveInput] = useState(0);
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>, index: number) => {
    if (e.key === "Backspace") {
      e.preventDefault();
      const newValue = value.split("");
      if (value[index]) {
        // If current box has a value, just delete it
        newValue[index] = "";
        onChange(newValue.join(""));
      } else if (index > 0) {
        // If empty, delete previous and move focus back
        newValue[index - 1] = "";
        onChange(newValue.join(""));
        focusInput(index - 1);
      }
    } else if (e.key === "ArrowLeft" && index > 0) {
      e.preventDefault();
      focusInput(index - 1);
    } else if (e.key === "ArrowRight" && index < length - 1) {
      e.preventDefault();
      focusInput(index + 1);
    }
  };

  const handleChange = (
    e: React.ChangeEvent<HTMLInputElement>,
    index: number,
  ) => {
    const val = e.target.value;
    if (!/^[0-9]*$/.test(val)) return; // Only allow numbers

    // Native one-time-code autofill may enter the full code into one cell.
    if (val.length > 1) {
      const prefix = value.slice(0, index);
      const next = (prefix + val).slice(0, length);
      onChange(next);
      focusInput(Math.min(next.length, length - 1));
      return;
    }

    // Ordinary typing replaces the current digit.
    const char = val.slice(-1);

    const newValue = value.split("");
    newValue[index] = char;
    const finalValue = newValue.join("");
    onChange(finalValue);

    // Auto focus next
    if (char && index < length - 1) {
      focusInput(index + 1);
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pastedData = e.clipboardData.getData("text/plain").slice(0, length);
    if (!/^[0-9]+$/.test(pastedData)) return;

    onChange(pastedData);

    // Focus the last filled input or the first empty one
    const focusIndex = Math.min(pastedData.length, length - 1);
    focusInput(focusIndex);
  };

  const focusInput = (index: number) => {
    setActiveInput(index);
    inputRefs.current[index]?.focus();
  };

  return (
    <div
      role="group"
      aria-label={label}
      aria-describedby={error || description ? `${id}-description` : undefined}
      className="mx-auto w-full max-w-xs"
    >
    <div className={cn("flex items-center justify-between gap-1.5 sm:gap-2", className)}>
      {Array.from({ length }, (_, index) => (
        <Input
          key={index}
          ref={(el) => {
            inputRefs.current[index] = el;
            if (index === 0) {
              if (typeof inputRef === "function") inputRef(el);
              else if (inputRef) inputRef.current = el;
            }
          }}
          disabled={disabled}
          onBlur={onBlur}
          type="text"
          autoFocus={index === 0}
          aria-label={`${label}, digit ${index + 1} of ${length}`}
          aria-invalid={Boolean(error) || undefined}
          aria-describedby={error || description ? `${id}-description` : undefined}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={length}
          value={value[index] || ""}
          onChange={(e) => handleChange(e, index)}
          onKeyDown={(e) => handleKeyDown(e, index)}
          onPaste={handlePaste}
          onFocus={() => setActiveInput(index)}
          className={cn(
            "h-12 min-w-0 max-w-12 flex-1 rounded-xl border-2 bg-transparent px-0 text-center text-xl font-semibold transition-all outline-none sm:h-14 sm:text-2xl",
            activeInput === index
              ? "border-primary"
              : "border-input dark:border-input",
          )}
        />
      ))}
    </div>
    {(error || description) && <p id={`${id}-description`} role={error ? "alert" : undefined} className={cn("mt-2 text-xs", error ? "text-destructive-content" : "text-muted-foreground")}>{error || description}</p>}
    </div>
  );
});
