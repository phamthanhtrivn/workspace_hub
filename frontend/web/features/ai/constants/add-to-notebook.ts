export const ADD_TO_NOTEBOOK_MESSAGES = {
  title: "Add to notebook",
  description: "Choose a notebook to add this file to as a source.",
  searchLabel: "Search notebooks",
  searchPlaceholder: "Search notebooks...",
  empty: "No notebooks found. Create one in Notebook AI first.",
  loadFailed: "Unable to load notebooks.",
  full: "Source limit reached",
  alreadyAdded: "This file is already a source in this notebook.",
  failed: "Unable to add this file to the notebook.",
  accountChanged: "Your account changed. Reopen this dialog.",
  loadingNotebook: "Loading notebook...",
  notebookFailed: "Unable to load this notebook.",
  added: "Added to notebook",
  fileLoadFailed: "Unable to load this file. Try again.",
} as const;

export const notebookPath = (notebookId: string) =>
  `/ai/notebooks/${encodeURIComponent(notebookId)}`;
