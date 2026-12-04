import { z } from "zod";

export const NOTEBOOK_DESCRIPTION_LIMIT = 1000;
export const NOTEBOOK_CATEGORY_LIMIT = 50;
export const notebookMetadataSchema = z.object({
  description: z.string().max(NOTEBOOK_DESCRIPTION_LIMIT).default(""),
  category: z.string().max(NOTEBOOK_CATEGORY_LIMIT).default(""),
});
export type NotebookMetadata = z.infer<typeof notebookMetadataSchema>;
export type NotebookInput = NotebookMetadata & { title: string };
