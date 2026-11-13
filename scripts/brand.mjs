// Regenerates every brand asset from web/public/mark.svg + icon.svg: node scripts/brand.mjs
import { chromium } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync } from 'node:fs'

const mark = readFileSync('web/public/mark.svg', 'utf8')
const icon = readFileSync('web/public/icon.svg', 'utf8')
const FONT = "Geist, 'Inter', -apple-system, 'SF Pro Display', system-ui, sans-serif"
const css = `*{margin:0;box-sizing:border-box}body{background:transparent;font-family:${FONT};color:#ececf1}svg{display:block}`
const glow = 'radial-gradient(60% 80% at 50% 0%,#e3242b26,transparent 70%)'

const wordmark = (h, size) => `<div style="display:flex;align-items:center;gap:${size * .3}px"><div style="height:${h}px;width:${h}px">${mark}</div><b style="font-weight:600;letter-spacing:-.02em;font-size:${size}px">Arachnogit</b></div>`
const fit = svg => svg.replace('<svg ', '<svg width="100%" height="100%" ')

const assets = [
  // macOS app icon: 1024 canvas, artwork on the standard 824 grid, transparent margin
  { out: 'build/icon.png', w: 1024, h: 1024, transparent: true, html: `<div style="width:1024px;height:1024px;padding:100px">${fit(icon)}</div>` },
  // DMG window background (660x400 at 2x)
  { out: 'build/dmg-background.png', w: 660, h: 400, scale: 2, html: `<div style="width:660px;height:400px;background:${glow},#09080a;display:flex;flex-direction:column;align-items:center;padding-top:34px;gap:6px">${wordmark(26, 22)}<span style="font-size:12px;color:#8b8b98">Arrastra Arachnogit a Aplicaciones</span></div>` },
  // social / README banner
  // favicon-sized + dock-less small marks
  { out: 'build/tray.png', w: 44, h: 44, transparent: true, html: `<div style="width:44px;height:44px">${fit(mark)}</div>` },
]

const browser = await chromium.launch()
for (const a of assets) {
  const page = await browser.newPage({ viewport: { width: a.w, height: a.h }, deviceScaleFactor: a.scale || 1 })
  await page.setContent(`<style>${css}</style>${a.html}`)
  await page.screenshot({ path: a.out, omitBackground: !!a.transparent })
  await page.close()
}
await browser.close()

// .icns from the 1024 PNG
const set = 'build/icon.iconset'
rmSync(set, { recursive: true, force: true }); mkdirSync(set)
for (const s of [16, 32, 128, 256, 512]) {
  execFileSync('sips', ['-z', s, s, 'build/icon.png', '--out', `${set}/icon_${s}x${s}.png`], { stdio: 'ignore' })
  execFileSync('sips', ['-z', s * 2, s * 2, 'build/icon.png', '--out', `${set}/icon_${s}x${s}@2x.png`], { stdio: 'ignore' })
}
execFileSync('iconutil', ['-c', 'icns', set, '-o', 'build/icon.icns'])
rmSync(set, { recursive: true })
console.log('brand assets ok')
