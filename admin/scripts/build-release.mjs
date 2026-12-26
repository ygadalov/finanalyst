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
