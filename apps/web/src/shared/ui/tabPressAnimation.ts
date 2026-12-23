const TAB_PRESS_CLASS = 'is-pressing'

const shouldReduceMotion = () =>
  document.documentElement.getAttribute('data-motion') === 'reduce' ||
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

export const triggerTabPressAnimation = (tab: HTMLElement) => {
  if (shouldReduceMotion()) return

  tab.classList.remove(TAB_PRESS_CLASS)
  window.requestAnimationFrame(() => {
    tab.classList.add(TAB_PRESS_CLASS)
  })

  tab.addEventListener(
    'animationend',
    () => {
      tab.classList.remove(TAB_PRESS_CLASS)
    },
    { once: true }
  )
}
