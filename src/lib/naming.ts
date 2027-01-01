// Invoice numbers double as file names, so both apps clean them the same way.

const EASTERN = /[\u0660-\u0669\u06f0-\u06f9]/g

/** What the person typed -> what we store: "#0088 " -> "0088", "INV/88" -> "INV-88", "٠٠٨٨" -> "0088". */
export function cleanInvoice(raw: string): string {
  return raw
    .replace(EASTERN, (d) => String(d.charCodeAt(0) & 0xf))
    .replace(/#/g, '')
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[ .]+|[ .]+$/g, '')
    .slice(0, 40)
    .replace(/[ .]+$/, '')
}

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i

/** "0088" for the first photo, "0088 (2)" for the second. */
export function receiptName(r: { invoice_number: string; page: number | null }): string {
  return (r.page ?? 1) > 1 ? `${r.invoice_number} (${r.page})` : r.invoice_number
}

export function fileNameFor(r: { invoice_number: string; page: number }): string {
  const base = receiptName(r)
  return `${RESERVED.test(base) ? `_${base}` : base}.jpg`
}

/** "0088" -> "0089", "INV-099" -> "INV-100"; null when it doesn't end in a number. */
export function nextInvoice(last: string): string | null {
  const m = /^(.*?)(\d+)$/.exec(last)
  if (!m || m[2].length > 15) return null
  return m[1] + String(Number(m[2]) + 1).padStart(m[2].length, '0')
}
