const DIRECTION_MARKS = /\p{Bidi_Control}/gu
const CONTROLS_AND_SPACES = /[\p{Cc}\s]+/gu

/**
 * One line of someone else's text, without the characters that can reorder or
 * hide what is around it. Emoji joiners stay.
 */
export function plainText(text: string): string {
  return text.replace(DIRECTION_MARKS, '').replace(CONTROLS_AND_SPACES, ' ').trim()
}
