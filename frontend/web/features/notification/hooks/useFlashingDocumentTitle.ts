import { useCallback, useEffect, useId, useMemo } from "react";
import { incrementDocumentTitleAlert, removeDocumentTitleAlert } from "@/lib/document-title";
import { isUserAwayFromPage } from "@/lib/page-attention";

export function useFlashingDocumentTitle(defaultMessage: string) {
  const id = useId();
  const increment = useCallback((message?: string) => {
    if (isUserAwayFromPage()) incrementDocumentTitleAlert(id, message ?? defaultMessage);
  }, [id, defaultMessage]);
  const reset = useCallback(() => removeDocumentTitleAlert(id), [id]);
  useEffect(() => () => removeDocumentTitleAlert(id), [id]);
  return useMemo(() => ({ increment, reset }), [increment, reset]);
}
