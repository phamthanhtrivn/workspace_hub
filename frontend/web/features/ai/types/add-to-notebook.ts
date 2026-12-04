/** A file that can be sent to a notebook from outside the AI feature. */
export type NotebookSourceInput =
  | {
      /** An existing Documents file; the server copies its current version. */
      kind: "document";
      documentId: string;
      name: string;
      sizeBytes: number;
    }
  | {
      /** A file that is not in Documents yet, such as a chat attachment. */
      kind: "file";
      file: File;
    };

export const notebookSourceName = (input: NotebookSourceInput) =>
  input.kind === "file" ? input.file.name : input.name;
