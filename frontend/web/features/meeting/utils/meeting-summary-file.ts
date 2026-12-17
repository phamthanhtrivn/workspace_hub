const SUMMARY_FILE_TYPE = "text/markdown";
const SUMMARY_FILE_SUFFIX = "meeting summary";
const SUMMARY_FILE_TITLE_LIMIT = 120;
const FILE_NAME_UNSAFE_CHARACTERS = /[\/:*?"<>|\u0000-\u001f]/g;

/** Builds a Markdown file from a generated meeting summary for notebooks. */
export function buildMeetingSummaryFile(title: string, content: string) {
  const readableTitle = title.trim() || "Meeting";
  const fileTitle =
    readableTitle
      .replace(FILE_NAME_UNSAFE_CHARACTERS, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, SUMMARY_FILE_TITLE_LIMIT)
      .trim() || "Meeting";

  return new File(
    [`# ${readableTitle} - ${SUMMARY_FILE_SUFFIX}\n\n${content.trim()}\n`],
    `${fileTitle} - ${SUMMARY_FILE_SUFFIX}.md`,
    { type: SUMMARY_FILE_TYPE },
  );
}
