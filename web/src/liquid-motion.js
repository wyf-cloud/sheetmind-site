const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const all = selector => [...document.querySelectorAll(selector)]

// Business transitions between two dialogs continue to use synchronous close().
export async function closeDialogWithMotion(dialog) {
  if (!dialog?.open || dialog.classList.contains('is-closing')) return
  if (!reduced.matches) {
    dialog.classList.add('is-closing')
    const exit = dialog.getAnimations().find(a => a.animationName === 'dialog-out')
    if (exit) await exit.finished.catch(() => {})
    if (!dialog.classList.contains('is-closing')) return
    dialog.classList.remove('is-closing')
  }
  if (dialog.open) dialog.close()
}

for (const dialog of all('dialog')) {
  dialog.addEventListener('cancel', event => {
    event.preventDefault()
    closeDialogWithMotion(dialog)
  })
  dialog.addEventListener('close', () => dialog.classList.remove('is-closing'))
}

function surfaceLight(surface) {
  surface.classList.add('liquid-surface')
  const tilt = surface.matches('.book')
  let frame, point
  function reset() {
    cancelAnimationFrame(frame)
    frame = 0
    surface.classList.remove('is-active')
    if (tilt) {
      surface.style.removeProperty('--tilt-x')
      surface.style.removeProperty('--tilt-y')
    }
  }
  surface.addEventListener('pointermove', event => {
    if (reduced.matches || event.pointerType === 'touch') return
    point = event
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      const rect = surface.getBoundingClientRect()
      if (!rect.width || !rect.height) return
      const x = (point.clientX - rect.left) / rect.width
      const y = (point.clientY - rect.top) / rect.height
      surface.classList.add('is-active')
      surface.style.setProperty('--mx', `${x * 100}%`)
      surface.style.setProperty('--my', `${y * 100}%`)
      if (tilt) {
        surface.style.setProperty('--tilt-x', `${(x - .5) * 2.4}deg`)
        surface.style.setProperty('--tilt-y', `${(.5 - y) * 2.4}deg`)
      }
    })
  })
  surface.addEventListener('pointerleave', reset)
  surface.addEventListener('pointercancel', reset)
  reduced.addEventListener('change', reset)
}
all('.book, .studio article, .workflow-steps article, .account-band, .faq-list details, .auth-frame, .admin-shell').forEach(surfaceLight)

// Keep a single highlight for each group, including tabs that start hidden.
function slidingSelection(group) {
  function sync() {
    const item = group.querySelector('button[aria-pressed=true], .auth-tab.active')
    if (!item?.offsetWidth) { group.classList.remove('has-selection'); return }
    group.style.setProperty('--pill-x', `${item.offsetLeft}px`)
    group.style.setProperty('--pill-y', `${item.offsetTop}px`)
    group.style.setProperty('--pill-w', `${item.offsetWidth}px`)
    group.style.setProperty('--pill-h', `${item.offsetHeight}px`)
    group.classList.add('has-selection')
  }
  const changes = new MutationObserver(sync)
  const sizes = new ResizeObserver(sync)
  for (const button of group.querySelectorAll('button')) {
    changes.observe(button, { attributes: true, attributeFilter: ['class', 'aria-pressed'] })
    sizes.observe(button)
  }
  sizes.observe(group)
  sync()
}
all('.tools, .auth-tabs').forEach(slidingSelection)
const nav = document.querySelector('.main-nav')
const indicator = document.createElement('span')
indicator.className = 'nav-liquid-indicator'
nav.append(indicator)
function lightLink(link) {
  indicator.style.setProperty('--nav-x', `${link.offsetLeft}px`)
  indicator.style.width = `${link.offsetWidth}px`
  indicator.style.opacity = '1'
}
for (const link of nav.querySelectorAll('a')) {
  link.addEventListener('pointerenter', () => lightLink(link))
  link.addEventListener('focus', () => lightLink(link))
}
nav.addEventListener('pointerleave', () => { indicator.style.opacity = '0' })
nav.addEventListener('focusout', () => { indicator.style.opacity = '0' })

const book = document.querySelector('.book')
const sales = book.querySelector('.sales')
let column = -1
function lightColumn(next) {
  if (next === column) return
  for (const row of sales.rows) {
    row.cells[column]?.classList.remove('column-lit')
    row.cells[next]?.classList.add('column-lit')
  }
  column = next
}
sales.addEventListener('pointerover', event => {
  if (event.pointerType !== 'touch') lightColumn(event.target.closest('td,th')?.cellIndex ?? -1)
})
sales.addEventListener('pointerleave', () => lightColumn(-1))
sales.addEventListener('focusin', event => lightColumn(event.target.closest('td,th')?.cellIndex ?? -1))
sales.addEventListener('focusout', () => lightColumn(-1))
function pulse(node, name) {
  if (reduced.matches) return
  node.classList.remove(name)
  void node.offsetWidth
  node.classList.add(name)
  const animation = node.getAnimations().find(a => a.animationName === name)
  if (animation) animation.finished.then(() => node.classList.remove(name), () => {})
  else node.classList.remove(name)
}
book.querySelector('.ask').addEventListener('submit', () => pulse(book, 'analysis-pulse'))
const controls = '.button, .tools button, .switch button, #copy, #apply, .suggestions button, .menu-toggle, .faq-list summary, .ask button, .auth-tab, .dialog-close, #replay'
document.addEventListener('click', event => {
  if (reduced.matches) return
  const row = event.target.closest('.sales tbody tr')
  if (row) pulse(row, 'cell-pulse')
  const control = event.target.closest(controls)
  if (!control) return
  if (control.matches('.suggestions button, #replay')) pulse(book, 'analysis-pulse')
  const rect = control.getBoundingClientRect()
  control.style.setProperty('--wave-x', `${event.detail ? event.clientX - rect.left : rect.width / 2}px`)
  control.style.setProperty('--wave-y', `${event.detail ? event.clientY - rect.top : rect.height / 2}px`)
  control.style.setProperty('--spread', Math.hypot(rect.width,rect.height) / 6)
  control.classList.remove('has-wave')
  void control.offsetWidth
  control.classList.add('has-wave')
  const wave = control.getAnimations({ subtree: true }).find(a => a.animationName === 'liquid-ripple')
  if (wave) wave.finished.then(() => control.classList.remove('has-wave'), () => {})
  else control.classList.remove('has-wave')
})
for (const detail of all('.faq-list details')) {
  detail.addEventListener('toggle', () => detail.classList.toggle('faq-active', detail.open))
}

// Smooth only deliberate anchor navigation. Tab focus and history remain immediate.
document.addEventListener('click', event => {
  if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || reduced.matches) return
  const link = event.target.closest('a[href^="#"]')
  if (!link || link.closest('dialog') || !link.hash) return
  const target = document.getElementById(link.hash.slice(1))
  if (!target) return
  event.preventDefault()
  if (location.hash !== link.hash) history.pushState(null, '', link.hash)
  if (!target.hasAttribute('tabindex')) {
    target.tabIndex = -1
    target.addEventListener('blur', () => target.removeAttribute('tabindex'), { once: true })
  }
  target.focus({ preventScroll: true })
  target.scrollIntoView({ behavior: 'smooth', block: 'start' })
})
