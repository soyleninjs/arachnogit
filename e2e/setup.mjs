import { execFileSync } from 'node:child_process'

export default async function setup() {
  execFileSync('npx', ['vite', 'build', '--logLevel', 'error'], { stdio: 'inherit' })
  execFileSync('node', ['e2e/prepare.mjs'], { stdio: 'inherit' })
}
