import { copyFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const adminRoot = fileURLToPath(new URL('../', import.meta.url))
const source = path.join(adminRoot, 'dist', 'index.html')

if (!existsSync(source)) {
  throw new Error('Сначала выполните production-сборку: dist/index.html не найден.')
}

const releaseName = 'FinAnalyst_Admin.html'
const targets = [
  path.join(adminRoot, 'dist', releaseName),
  path.resolve(adminRoot, '..', releaseName),
]

for (const target of targets) {
  copyFileSync(source, target)
  console.log(`Автономная версия сохранена: ${target}`)
}
