/** Key code browsers report while an IME (e.g. Vietnamese Telex/VNI) owns the keystroke. */
const IME_PROCESS_KEY_CODE = 229;

interface ComposingKeyState {
  isComposing?: boolean;
  keyCode?: number;
}

export interface SubmitKeyEvent extends ComposingKeyState {
  key: string;
  shiftKey?: boolean;
  nativeEvent?: ComposingKeyState;
}

/** True while an input method is still composing text, so Enter belongs to the IME. */
export function isImeComposing(event: SubmitKeyEvent): boolean {
  const native = event.nativeEvent ?? event;

  return (
    Boolean(native.isComposing) ||
    native.keyCode === IME_PROCESS_KEY_CODE ||
    event.keyCode === IME_PROCESS_KEY_CODE
  );
}

/** Enter that should submit: never while composing, and never with Shift unless allowed. */
export function isSubmitEnter(
  event: SubmitKeyEvent,
  options: { allowShift?: boolean } = {},
): boolean {
  if (event.key !== "Enter" || isImeComposing(event)) return false;

  return options.allowShift || !event.shiftKey;
}
