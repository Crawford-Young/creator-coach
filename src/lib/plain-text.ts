// Direction marks, zero-width space, word joiner, and the invisible copies of ASCII ("tags").
const HIDDEN = /[\p{Bidi_Control}\u{200B}\u{2060}\u{E0000}-\u{E007F}]/gu
const CONTROLS_AND_SPACES = /[\p{Cc}\s]+/gu

/**
 * One line of someone else's text, without the characters that can reorder or
 * hide what is around it. Emoji joiners stay.
 */
export function plainText(text: string): string {
  return text.replace(HIDDEN, '').replace(CONTROLS_AND_SPACES, ' ').trim()
}
