import type { TaskEvidence } from "./work-assistant.types";

// Reduce each source independently so one long thread cannot crowd out all file evidence.
export function fitTaskEvidence(
  source: TaskEvidence,
  budget: number,
): TaskEvidence {
  if (Buffer.byteLength(JSON.stringify(source)) <= budget) return source;
  for (let limit = 4096; limit >= 32; limit = Math.floor(limit / 2)) {
    const excerpt = (text: string) =>
      text.length <= limit
        ? text
        : text.slice(0, limit / 2) + " [...] " + text.slice(-limit / 2);
    const count = Math.max(1, Math.floor(limit / 64));
    const facts = Object.fromEntries(
      Object.entries(source.facts).map(([key, value]) => [
        key,
        typeof value === "string"
          ? excerpt(value)
          : Array.isArray(value)
            ? value.slice(0, count)
            : value,
      ]),
    );
    const result = {
      facts,
      partial: true,
      comments: source.comments
        .slice(0, count)
        .map((c) => ({ ...c, content: excerpt(c.content) })),
      files: source.files.map((f) => ({
        ...f,
        pages: f.pages
          ?.slice(0, count)
          .map((p) => ({ ...p, text: excerpt(p.text) })),
      })),
    };
    if (Buffer.byteLength(JSON.stringify(result)) <= budget) return result;
  }
  return {
    facts: { title: source.facts.title },
    partial: true,
    comments: [],
    files: [],
  };
}
