// Run with node site/build.mjs. Only the files listed here are published.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { ru, en } from './content.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const out = resolve(root, 'build/pages')
const read = path => readFileSync(resolve(root, path), 'utf8').replaceAll('\r\n', '\n')
const repo = 'https://github.com/GitSid2k/Taran'
const home = 'https://gitsid2k.github.io/Taran/'
const channel = JSON.parse(read('tools/releases/install.json'))
const version = channel.version
const release = repo + '/releases/tag/v' + version
const installer = repo + '/releases/download/v' + version + '/taran-install.sh'
const sha = createHash('sha256').update(read('tools/router/taran-install.sh')).digest('hex')
const screens = ['rules', 'profiles', 'editor', 'settings']
const ids = ['interface', 'install', 'setup', 'faq']
const actions = ['install', 'check']
const locales = { ru, en }
const assets = [
  'site/style.css', 'site/site.js', 'site/icons.svg',
  'docs/branding/taran-logo.png', 'docs/branding/taran-banner.png',
  ...screens.map(name => `docs/screenshots/${name}.png`)
]
const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

// Use the public guides as the single source of shell snippets. Do not run them.
function commands(lang) {
  const guide = read(lang === 'ru' ? 'README.md' : 'README.en.md')
  const blocks = [...guide.matchAll(/^```sh\n([\s\S]*?)\n```$/gm)].map(m => m[1])
  const find = marker => {
    const found = blocks.filter(block => block.includes(marker))
    assert.equal(found.length, 1, 'Expected one shell block for ' + marker)
    assert.ok(found[0].includes(installer) && found[0].includes(sha), 'Review the installer version and checksum')
    return found[0]
  }
  const result = [find('sh "$f" install --with-deps </dev/null'), find('sh "$f" check </dev/null')]
  assert.ok(result.every(s => !s.includes('\n') && s.includes('sha256sum -c -')))
  assert.equal(result[0].replace('install --with-deps', 'check'), result[1])
  return result
}

// Curves follow the route lines in the Taran banner. All geometry is decorative.
function trails() {
  const paths = Array.from({length: 37}, (_, i) => {
    const t = i / 36
    const xy = (x, y) => Math.round(x + (y - x) * t)
    const d = `M-30 ${xy(415,645)} C215 ${xy(400,658)} 210 ${xy(125,540)} 445 ${xy(222,340)}
      S690 ${xy(2,562)} 1080 ${xy(38,530)}`
    return `<path d="${d}" class="${[4, 16, 31].includes(i) ? 'lit' : 'line'}"/>`
  })
  return `<svg class="trails" viewBox="0 0 1000 640" fill="none" aria-hidden="true">
    <defs><linearGradient id="ink"><stop stop-color="#33ffd4" stop-opacity="0"/>
    <stop offset=".32" stop-color="#39d1d3"/><stop offset=".76" stop-color="#42ffd0"/>
    <stop offset="1" stop-color="#19c5e7"/></linearGradient></defs>
    <g stroke="url(#ink)">${paths.join('')}</g></svg>`
}

function page(lang, t) {
  const english = lang === 'en'
  const base = english ? '../' : './'
  const guide = repo + '/blob/main/' + (english ? 'README.en.md' : 'README.md')
  const snippets = commands(lang)
  const icon = name => `<svg class="icon" aria-hidden="true"><use href="${base}icons.svg#${name}"/></svg>`
  const logo = `<a class="brand" href="#top" aria-label="Taran · ${t.top}"><img src="${base}taran-logo.png" width="50" height="50" alt=""><span>Taran</span></a>`
  const links = ids.map((id, i) => `<a href="#${id}">${t.nav[i]}</a>`).join('')
  const external = label => label + icon('arrow-up-right')
  const url = home + (english ? 'en/' : '')
  const label = i => `<p class="kicker">${t.nav[i]}</p>`

  return `<!doctype html>
<html lang="${lang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#030913">
  <title>${t.title}</title>
  <meta name="description" content="${t.summary}">
  <link rel="canonical" href="${url}">
  <link rel="alternate" hreflang="ru" href="${home}">
  <link rel="alternate" hreflang="en" href="${home}en/">
  <link rel="alternate" hreflang="x-default" href="${home}">
  <meta property="og:type" content="website">
  <meta property="og:url" content="${url}">
  <meta property="og:title" content="${t.title}">
  <meta property="og:description" content="${t.summary}">
  <meta property="og:image" content="${home}taran-banner.png">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="icon" href="${base}taran-logo.png" type="image/png">
  <link rel="stylesheet" href="${base}style.css">
  <script defer src="${base}site.js"></script>
</head>
<body id="top">
  <a href="#main" class="skip">${t.skip}</a>
  <header>
    <div class="wrap bar">
      ${logo}
      <nav id="nav">${links}</nav>
      <div class="tools">
        <div class="langs" role="group" aria-label="${t.language}">
          ${['ru','en'].map(l => `<a href="${base}${l === 'en' ? 'en/' : ''}" lang="${l}" hreflang="${l}" ${l === lang ? 'aria-current="page"' : ''}>${l.toUpperCase()}</a>`).join('')}
        </div>
        <a class="github" href="${repo}" aria-label="GitHub">${icon('brand-github')}<span>GitHub</span></a>
        <button class="menu" aria-label="${t.menu}" aria-expanded="false" aria-controls="nav">${icon('menu-2')}${icon('x')}</button>
      </div>
    </div>
  </header>
  <main id="main">
    <section class="hero" aria-label="${t.intro}">
      <div class="wrap stage">
        <div class="lead">
          <a class="version" href="${release}" title="${t.release}"><i></i>Taran v${version}${icon('arrow-up-right')}</a>
          <h1>${t.headline}<br>${t.preposition} <em>OpenWrt</em></h1>
          <p>${t.summary}</p>
          <div class="cta">
            <a class="btn primary" href="#install">${icon('download')}${t.install}</a>
            <a class="btn" href="#interface">${icon('layout-dashboard')}${t.explore}</a>
          </div>
        </div>
        <div class="art" aria-hidden="true">
          <div class="grid"></div>
          ${trails()}
          <img src="${base}taran-logo.png" width="1254" height="1254" alt="" fetchpriority="high">
        </div>
      </div>
    </section>
    <div class="protocols">
      <ul class="wrap">
        <li>${icon('shield-lock')}AmneziaWG 3.1</li>
        <li>${icon('route')}VLESS <span>+ REALITY</span></li>
        <li>${icon('bolt')}Hysteria2</li>
        <li>${icon('stack-2')}GeoSite <span>/ GeoIP</span></li>
      </ul>
    </div>
    <section class="wrap section showcase" id="interface">
      <div>
        ${label(0)}<h2>${t.gallery}</h2>
        <div class="tabs" data-tabs="gallery" aria-label="${t.gallery}">
          ${t.screens.map(([name,desc], i) => `<button id="tab-${screens[i]}" aria-controls="shot-${screens[i]}">
            ${icon(['list-details','server','edit','adjustments'][i])}<span>${name}<small>${desc}</small></span></button>`).join('')}
        </div>
      </div>
      <div class="shots">
        ${t.screens.map(([name,desc,alt], i) => `<figure id="shot-${screens[i]}" aria-labelledby="tab-${screens[i]}">
          <a class="screen" href="${base}${screens[i]}.png" aria-label="${t.zoom} · ${name}">
            <img src="${base}${screens[i]}.png" width="2040" height="${[1290,1252,1766,1800][i]}" alt="${alt}" loading="lazy">
            <span>${icon('zoom-in')}</span>
          </a>
          <figcaption><p>${desc}</p>${t.demo}</figcaption>
        </figure>`).join('')}
      </div>
      <dialog aria-label="${t.gallery}">
        <form method="dialog"><button aria-label="${t.close}">${icon('x')}</button></form>
        <div class="viewer" tabindex="0"><img alt=""></div>
      </dialog>
    </section>
    <section class="band" id="install">
      <div class="wrap section">
        ${label(1)}<h2>${t.installTitle}</h2>
        <div class="installation">
          <div class="guide">
            <h3>${t.requirements}</h3>
            <p>${t.system}</p>
            <dl>
              <div><dt>NanoPi R6S</dt><dd>24.10.2 · 25.12.7</dd></div>
              <div><dt>GL-MT6000</dt><dd>24.10.4 · 25.12.7</dd></div>
            </dl>
            <p>${t.ssh}</p><p>${t.needs}</p>
            <a class="more" href="${english ? guide + '#install-and-update-with-termius' : repo + '/blob/main/docs/INSTALL_GITHUB.md'}">${external(t.guide)}</a>
          </div>
          <div class="commands">
            <div class="tabs" data-tabs="terminal" aria-label="${t.actions}">
              ${t.commands.map(([name], i) => `<button id="cmd-${actions[i]}" aria-controls="panel-${actions[i]}">${name}</button>`).join('')}
            </div>
            ${t.commands.map(([name,description,after], i) => `<div class="panel" id="panel-${actions[i]}" aria-labelledby="cmd-${actions[i]}">
              <h3>${name}</h3>
              <p>${description}</p>
              ${i === 0 ? `<aside>${icon('alert-triangle')}<div>${t.warning}</div></aside>` : ''}
              <div class="terminal">
                <div>${icon('terminal-2')} SSH <span> / </span> root
                  <button class="copy" data-done="${t.copied}" data-fail="${t.manual}">${icon('copy')}${icon('check')}<span aria-live="polite">${t.copy}</span></button>
                </div>
                <pre tabindex="0"><code>${escape(snippets[i])}</code></pre>
              </div>
              <p>${after}</p>
            </div>`).join('')}
          </div>
        </div>
      </div>
    </section>
    <section class="wrap section setup" id="setup">
      <div>${label(2)}<h2>${t.setup}</h2>
        <a class="more" href="${guide}">${external(t.more)}</a>
      </div>
      <ol>${t.steps.map(([title,desc]) => `<li><h3>${title}</h3><p>${desc}</p></li>`).join('')}</ol>
    </section>
    <section class="wrap section faq" id="faq">
      <div>${label(3)}<h2>${t.questions}</h2>
        <a class="more" href="${repo}/issues">${external(t.issues)}</a>
      </div>
      <div>${t.faq.map(([title,answer]) => `<details><summary>${title}${icon('chevron-down')}</summary><p>${answer.replace('@guarded', repo + '/blob/main/docs/GUARDED_054.md')}</p></details>`).join('')}</div>
    </section>
  </main>
  <footer><div class="wrap">
    ${logo}<a href="${repo}">GitHub</a><a href="${release}">v${version}</a>
    <a class="up" href="#top">${t.top}${icon('arrow-up')}</a>
  </div></footer>
</body>
</html>\n`
}

assert.equal(version, '0.6.1', 'Review site instructions for the new release')
assert.equal(channel.schema, 2)
assert.deepEqual(channel, JSON.parse(read('tools/releases/' + version + '-universal.json')))
assert.deepEqual(commands('ru'), commands('en'))
mkdirSync(resolve(out, 'en'), { recursive: true })
for (const src of assets) copyFileSync(resolve(root, src), resolve(out, src.split('/').at(-1)))
for (const [lang, t] of Object.entries(locales)) {
  const html = page(lang, t)
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1])
  assert.equal(ids.length, new Set(ids).size)
  for (const [, ref] of html.matchAll(/(?:href="#|aria-controls="|aria-labelledby=")([^"]+)"/g)) assert.ok(ids.includes(ref), ref)
  assert.ok(!html.includes('undefined'))
  writeFileSync(resolve(out, lang === 'ru' ? 'index.html' : 'en/index.html'), html)
}
const published = readdirSync(out, { recursive: true }).map(p => p.replaceAll('\\', '/')).sort()
assert.deepEqual(published, ['en', 'en/index.html', 'index.html', ...assets.map(p => p.split('/').at(-1))].sort())
console.log('Built and checked Taran Pages (ru, en) in build/pages')
