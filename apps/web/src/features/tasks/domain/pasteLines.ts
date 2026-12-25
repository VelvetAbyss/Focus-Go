export type Line = { raw: string; children: string[] }
export function splitLines(source: string, nest: boolean) {
  const lines: Line[] = []
  const items = source.split(/\r?\n/).filter((line) => line.trim())
  const indents = items.map((line) => line.match(/^\s*/)?.[0].replace(/\t/g, '    ').length ?? 0)
  const base = indents.reduce((min, value) => Math.min(min, value), Infinity)
  for (const [i, line] of items.entries()) {
    const raw = line
      .trim()
      .replace(/^(?:[-*•]|\d+[.)、])\s+/, '')
      .replace(/^\[ \]\s*/, '')
      .trim()
    // Checked items stay visible in the source, but aren't imported as new to-dos.
    if (!raw || /^\[[xX]\]/.test(raw)) continue
    if (nest && indents[i] > base && lines.length) lines[lines.length - 1].children.push(raw)
    else lines.push({ raw, children: [] })
  }
  return lines
}
