const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')

// Content stays visible if JavaScript, animation, or observation is unavailable.
if (!reducedMotion.matches && 'IntersectionObserver' in window) {
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue
      const section = entry.target
      const items = section.matches('.workflow')
        ? section.querySelectorAll('.workflow-heading, .workflow-steps article')
        : section.matches('.account-band')
          ? section.querySelectorAll('.account-copy')
          : section.querySelectorAll('h2, .tools, .faq-list')
      items.forEach((item, index) => {
        item.animate(
          [{ transform: 'translateY(14px)' }, { transform: 'translateY(0)' }],
          { duration: 560, delay: index * 55, easing: 'cubic-bezier(.22,1,.36,1)' }
        )
      })
      observer.unobserve(section)
    }
  }, { threshold: 0.12 })
  document.querySelectorAll('.manifesto, .studio, .workflow, .account-band, .faq').forEach(section => observer.observe(section))
  reducedMotion.addEventListener('change', event => {
    if (!event.matches) return
    observer.disconnect()
    document.getAnimations().forEach(animation => animation.cancel())
  })
}
