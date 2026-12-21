// The editor may serialize a table as HTML instead of pipe Markdown.
// Only the reading surface is flattened. Backups retain the original bytes.
export const diaryDisplayText = (markdown: string) => {
  const text = markdown
    .replace(/^_(.+)_$/gm, '$1')
    .replace(/^\s*\|(?:\s*:?-{3,}:?\s*\|)+\s*$/gm, '')
    .replace(/^\s*\|(.+)\|\s*$/gm, '$1')
  if (!/<table\b/i.test(text)) return text
  return text
    .replace(/<\/tr>/gi, '\n')
    .replace(/<\/(?:th|td)>/gi, ' ')
    .replace(/<\/?(?:table|colgroup|col|thead|tbody|tfoot|tr|th|td|p|span)\b[^>]*>/gi, '')
    .replace(/&nbsp;/gi, ' ')
    .trim()
}
