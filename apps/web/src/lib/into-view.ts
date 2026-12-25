/**
 * Ref callback for the chosen tab: scrolls its strip sideways so the tab sits in the middle. Measured on screen rather
 * than by offsetLeft, so it works whatever the strip's positioned ancestor is (the guest strip sits in a sticky bar).
 */
export const intoView = (el: HTMLElement | null) => {
  const strip = el?.parentElement
  if (!el || !strip) return
  const tab = el.getBoundingClientRect(),
    box = strip.getBoundingClientRect()
  strip.scrollLeft += tab.left + tab.width / 2 - (box.left + box.width / 2)
}
