"use client";

import { CustomDatePicker } from "@/components/ui/custom/custom-date-picker";
import {
  CustomSelect,
  type CustomSelectOption,
} from "@/components/ui/custom/custom-select";
import { SearchInput } from "@/components/ui/search-input";
import { cn } from "@/lib/utils";

export interface ProjectSearchInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
}

export function ProjectSearchInput({
  value,
  onChange,
  placeholder = "Search...",
  ariaLabel,
  className,
}: ProjectSearchInputProps) {
  return (
    <SearchInput
      value={value}
      onChange={(event) => onChange(event.target.value)}
      onClear={() => onChange("")}
      placeholder={placeholder}
      aria-label={ariaLabel || placeholder}
      containerClassName={cn("relative flex-1 min-w-[180px]", className)}
      className="h-9 text-xs"
    />
  );
}

export interface ProjectSelectProps<TValue extends string = string> {
  value: TValue;
  options: CustomSelectOption<TValue>[];
  onChange: (value: TValue) => void;
  ariaLabel?: string;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  triggerClassName?: string;
  contentClassName?: string;
}

export function ProjectSelect<TValue extends string = string>({
  triggerClassName,
  contentClassName,
  ariaLabel,
  placeholder,
  ...props
}: ProjectSelectProps<TValue>) {
  return (
    <CustomSelect
      ariaLabel={ariaLabel || placeholder || "Select option"}
      placeholder={placeholder}
      triggerClassName={cn(
        "h-9 text-xs",
        triggerClassName
      )}
      contentClassName={contentClassName}
      {...props}
    />
  );
}

export interface ProjectDatePickerProps {
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
  placeholder?: string;
  min?: string;
  max?: string;
  disabled?: boolean;
  allowClear?: boolean;
  className?: string;
  triggerClassName?: string;
}

export function ProjectDatePicker({
  triggerClassName,
  allowClear = true,
  ...props
}: ProjectDatePickerProps) {
  return (
    <CustomDatePicker
      allowClear={allowClear}
      triggerClassName={cn("h-9 text-xs font-medium", triggerClassName)}
      {...props}
    />
  );
}
