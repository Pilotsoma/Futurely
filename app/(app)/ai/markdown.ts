import DOMPurify from 'dompurify'

// Markdown renderer for the Futurely AI page only. lib/chatMarkdown.ts (bold,
// italics, line breaks) stays as it is for the other chat surfaces.
//
// Supports paragraphs, **bold**, *italic*, `inline code`, [links](https://…),
// bullet and numbered lists, and pipe tables. Headings are shown as a bold
// line. Every piece of text is escaped before any tag is added, and the
// result is sanitized against a short allowlist, so model output can never
// inject markup or script.

function esc(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function inline(src: string): string {
  // Code spans first, so nothing inside them is formatted.
  return src.split(/(`[^`\n]+`)/g).map((part, i) => {
    if (i % 2 === 1) return `<code>${esc(part.slice(1, -1))}</code>`
    let s = esc(part)
    s = s.replace(
      /\[([^\]\n]+)\]\(((?:https?:\/\/|mailto:)[^\s)]+)\)/g,
      (_m, label: string, href: string) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${label}</a>`,
    )
    s = s.replace(/\*\*(?!\s)([^*\n]+?)\*\*/g, '<strong>$1</strong>')
    s = s.replace(/__(?!\s)([^_\n]+?)__/g, '<strong>$1</strong>')
    s = s.replace(/(^|[^*\w])\*(?![\s*])([^*\n]+?)\*(?!\w)/g, '$1<em>$2</em>')
    s = s.replace(/(^|[^_\w])_(?![\s_])([^_\n]+?)_(?!\w)/g, '$1<em>$2</em>')
    return s
  }).join('')
}

const UL = /^\s*[-*+•]\s+(.*)$/
const OL = /^\s*(\d+)[.)]\s+(.*)$/
const HEADING = /^\s{0,3}#{1,6}\s+(.*)$/
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/
// Plain numbers, money, percentages, GPAs, ranks like "12/450". Right-aligned.
const NUMERIC = /^[-+]?\$?\d[\d,]*(\.\d+)?%?(\s*\/\s*\d[\d,]*(\.\d+)?)?$/

function cells(row: string): string[] {
  let t = row.trim()
  if (t.startsWith('|')) t = t.slice(1)
  if (t.endsWith('|')) t = t.slice(0, -1)
  return t.split('|').map(c => c.trim())
}

function startsTable(lines: string[], i: number): boolean {
  return lines[i].includes('|') && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1])
}

export function renderRichMarkdown(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const out: string[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) { i++; continue }

    if (startsTable(lines, i)) {
      const head = cells(line)
      const aligns = cells(lines[i + 1]).map(c => c.endsWith(':') && !c.startsWith(':'))
      i += 2
      const rows: string[][] = []
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) { rows.push(cells(lines[i])); i++ }
      const numeric = head.map((_h, c) =>
        aligns[c] || (rows.length > 0 && rows.every(r => !r[c] || NUMERIC.test(r[c].replace(/\*/g, '')))))
      const cls = (c: number) => (numeric[c] ? ' class="num"' : '')
      out.push(
        '<div class="md-table"><table><thead><tr>' +
        head.map((h, c) => `<th${cls(c)}>${inline(h)}</th>`).join('') +
        '</tr></thead><tbody>' +
        rows.map(r => '<tr>' + head.map((_h, c) => `<td${cls(c)}>${inline(r[c] ?? '')}</td>`).join('') + '</tr>').join('') +
        '</tbody></table></div>',
      )
      continue
    }

    const olStart = OL.exec(line)
    if (UL.test(line) || olStart) {
      const ordered = !UL.test(line)
      const pattern = ordered ? OL : UL
      const items: string[] = []
      while (i < lines.length) {
        const l = lines[i]
        const m = pattern.exec(l)
        if (m) { items.push(ordered ? m[2] : m[1]); i++; continue }
        // An indented line continues the item above it.
        if (l.trim() && /^\s{2,}/.test(l) && items.length) { items[items.length - 1] += '\n' + l.trim(); i++; continue }
        // A blank line between two items of the same list keeps the list going.
        if (!l.trim() && i + 1 < lines.length && pattern.test(lines[i + 1])) { i++; continue }
        break
      }
      const tag = ordered ? 'ol' : 'ul'
      const start = ordered && olStart && olStart[1] !== '1' ? ` start="${parseInt(olStart[1], 10)}"` : ''
      out.push(`<${tag}${start}>` + items.map(t => `<li>${t.split('\n').map(inline).join('<br>')}</li>`).join('') + `</${tag}>`)
      continue
    }

    const heading = HEADING.exec(line)
    if (heading) { out.push(`<p><strong>${inline(heading[1])}</strong></p>`); i++; continue }

    const para: string[] = []
    while (
      i < lines.length && lines[i].trim() &&
      !UL.test(lines[i]) && !OL.test(lines[i]) && !HEADING.test(lines[i]) && !startsTable(lines, i)
    ) { para.push(lines[i].trim()); i++ }
    out.push(`<p>${para.map(inline).join('<br>')}</p>`)
  }

  return DOMPurify.sanitize(out.join(''), {
    ALLOWED_TAGS: ['p', 'br', 'strong', 'em', 'code', 'a', 'ul', 'ol', 'li', 'div', 'table', 'thead', 'tbody', 'tr', 'th', 'td'],
    ALLOWED_ATTR: ['href', 'target', 'rel', 'class', 'start'],
    ALLOWED_URI_REGEXP: /^(?:https?:|mailto:)/i,
  })
}
