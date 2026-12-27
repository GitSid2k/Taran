'use strict'

const menu = document.querySelector('.menu')
const nav = document.querySelector('nav')
menu.classList.add('ready')
menu.addEventListener('click', () => {
  menu.setAttribute('aria-expanded', menu.getAttribute('aria-expanded') !== 'true')
})
nav.addEventListener('click', () => menu.setAttribute('aria-expanded', 'false'))
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') {
    menu.setAttribute('aria-expanded', 'false')
    menu.focus()
  }
})

// The static HTML shows all panels, links and commands even without JavaScript.
const groups = new Map()
for (const list of document.querySelectorAll('[data-tabs]')) {
  const buttons = [...list.querySelectorAll('button')]
  const panels = buttons.map(b => document.getElementById(b.getAttribute('aria-controls')))
  const group = list.dataset.tabs
  const vertical = matchMedia('(min-width: 921px)')
  function orient() {
    list.setAttribute('aria-orientation', group === 'gallery' && vertical.matches ? 'vertical' : 'horizontal')
  }
  function select(index) {
    buttons.forEach((button, i) => {
      button.setAttribute('aria-selected', i === index)
      button.tabIndex = i === index ? 0 : -1
      panels[i].hidden = i !== index
    })
  }
  list.setAttribute('role', 'tablist')
  orient()
  vertical.addEventListener('change', orient)
  groups.set(group, buttons)
  buttons.forEach((button, i) => {
    panels[i].setAttribute('role', 'tabpanel')
    button.setAttribute('role', 'tab')
    button.addEventListener('click', () => select(i))
    button.addEventListener('keydown', event => {
      const keys = { ArrowLeft: i - 1, ArrowUp: i - 1, ArrowRight: i + 1, ArrowDown: i + 1, Home: 0, End: buttons.length - 1 }
      if (!Object.hasOwn(keys, event.key)) return
      event.preventDefault()
      const next = (keys[event.key] + buttons.length) % buttons.length
      select(next)
      buttons[next].focus()
    })
  })
  const requested = new URLSearchParams(location.search).get(group)
  select(Math.max(0, buttons.findIndex(button => button.id === requested)))
}
for (const link of document.querySelectorAll('.langs a')) {
  const base = link.href
  const updateLink = () => {
    const target = new URL(base)
    for (const [group, buttons] of groups) {
      const selected = buttons.find(button => button.getAttribute('aria-selected') === 'true')
      if (selected !== buttons[0]) target.searchParams.set(group, selected.id)
    }
    target.hash = location.hash
    link.href = target.href
  }
  link.addEventListener('click', updateLink)
  link.addEventListener('focus', updateLink)
}

const dialog = document.querySelector('dialog')
if (dialog.showModal) {
  for (const link of document.querySelectorAll('.screen')) {
    link.addEventListener('click', event => {
      if (event.metaKey || event.ctrlKey || event.shiftKey) return
      event.preventDefault()
      const img = dialog.querySelector('img')
      img.src = link.href
      img.alt = link.querySelector('img').alt
      dialog.showModal()
      const viewer = dialog.querySelector('.viewer')
      viewer.scrollTo(0, 0)
    })
  }
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close()
  })
}

for (const button of document.querySelectorAll('.copy')) {
  const label = button.querySelector('span')
  const title = label.textContent
  const code = button.closest('.terminal').querySelector('code')
  let timer
  button.addEventListener('click', async () => {
    clearTimeout(timer)
    try {
      await navigator.clipboard.writeText(code.textContent)
      button.classList.add('done')
      label.textContent = button.dataset.done
    } catch {
      const range = document.createRange()
      range.selectNodeContents(code)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      label.textContent = button.dataset.fail
    }
    timer = setTimeout(() => {
      label.textContent = title
      button.classList.remove('done')
    }, 3000)
  })
}

// Place the bright route markers on the exact curves at every screen size.
const paths = [...document.querySelectorAll('.lit')]
for (const [i, path] of paths.entries()) {
  for (const offset of [[.29, .81], [.22, .85], [.32, .78]][i]) {
    const point = path.getPointAtLength(path.getTotalLength() * offset)
    const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
    dot.setAttribute('cx', point.x)
    dot.setAttribute('cy', point.y)
    dot.setAttribute('r', '3.5')
    dot.setAttribute('class', 'packet')
    path.ownerSVGElement.appendChild(dot)
  }
}
