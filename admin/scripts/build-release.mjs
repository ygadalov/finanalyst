import { copyFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const adminRoot = fileURLToPath(new URL('../', import.meta.url))
const releaseName = 'FinAnalyst_Admin.html'
const source = path.join(adminRoot, 'dist', releaseName)

if (!existsSync(source)) {
  throw new Error(`Сначала выполните production-сборку: dist/${releaseName} не найден.`)
}

const target = path.resolve(adminRoot, '..', releaseName)
copyFileSync(source, target)
console.log(`Автономная версия сохранена: ${target}`)

for (const file of ['manifest.webmanifest', 'sw.js', 'icon-192.png', 'icon-512.png']) {
  const resource = path.join(adminRoot, 'dist', file)
  if (!existsSync(resource)) throw new Error(`Не найден ресурс автономной версии: dist/${file}`)
  copyFileSync(resource, path.resolve(adminRoot, '..', file))
}
console.log('Manifest, service worker и иконки скопированы в корень репозитория.')
