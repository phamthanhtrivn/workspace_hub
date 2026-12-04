"use client";

import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  NOTEBOOK_DESCRIPTION_LIMIT,
  NOTEBOOK_CATEGORY_LIMIT,
  type NotebookMetadata,
} from "../types/notebook-presentation";

export function NotebookMetadataFields({
  id,
  value,
  onChange,
  disabled,
}: {
  id: string;
  value: NotebookMetadata;
  onChange: (metadata: NotebookMetadata) => void;
  disabled: boolean;
}) {
  return (
    <>
      <div className="space-y-2">
        <label htmlFor={`${id}-description`} className="text-sm font-medium">
          Short description{" "}
          <span className="font-normal text-muted-foreground">(optional)</span>
        </label>
        <Textarea
          id={`${id}-description`}
          rows={3}
          value={value.description}
          maxLength={NOTEBOOK_DESCRIPTION_LIMIT}
          disabled={disabled}
          placeholder="What documents or topics will you explore here?"
          onChange={(event) =>
            onChange({ ...value, description: event.target.value })
          }
          className="resize-y"
        />
      </div>
      <div className="space-y-2">
        <label htmlFor={`${id}-category`} className="text-sm font-medium">
          Category tag{" "}
          <span className="font-normal text-muted-foreground">(optional)</span>
        </label>
        <Input
          id={`${id}-category`}
          value={value.category}
          maxLength={NOTEBOOK_CATEGORY_LIMIT}
          disabled={disabled}
          placeholder="e.g. Academic, Work, Research"
          onChange={(event) =>
            onChange({ ...value, category: event.target.value })
          }
        />
      </div>
    </>
  );
}
