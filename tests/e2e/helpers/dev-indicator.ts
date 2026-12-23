/**
 * Hides the badge `next dev` pins to the bottom-left corner, over the sidebar's
 * footer; a production build has none. Next's error dialog stays. Runs in the
 * page: pass it to `addInitScript`.
 */
export function hideDevIndicator(): void {
  const sheet = new CSSStyleSheet()
  sheet.replaceSync('#devtools-indicator { display: none !important }')
  new MutationObserver(() => {
    const overlay = document.querySelector('nextjs-portal')?.shadowRoot
    if (overlay) overlay.adoptedStyleSheets = [sheet]
  }).observe(document, { childList: true, subtree: true })
}
