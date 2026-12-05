/**
 * The id a heading gets, for #links, tables of contents and embeds. The same
 * everywhere (editor, published sites, embeds), so a link made in one place
 * lands on the same heading in another. Letters in any script are kept, with
 * their marks where the script needs them (が, हिन्दी, 한국어); Latin accents are dropped, like most sites do.
 */
export function headingId(text: string): string {
  return (
    text
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .normalize('NFC')
      .replace(/[^\p{L}\p{M}\p{N}\s-]/gu, '')
      .trim()
      .replace(/[\s-]+/g, '-')
      .replace(/^-|-$/g, '') || 'section'
  )
}
