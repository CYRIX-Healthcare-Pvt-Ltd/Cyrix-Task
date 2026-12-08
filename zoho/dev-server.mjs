// Serves this Zoho package at https://127.0.0.1:5000 for Zoho Mail's Developer Mode (testing only).
// Certificate: a throwaway self-signed one made on first run in .dev/ (never committed).
import { createServer } from 'node:https'
import { readFileSync, existsSync, mkdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
const here = fileURLToPath(new URL('.', import.meta.url))
const dev = join(here, '.dev')
if (!existsSync(join(dev, 'key.pem'))) {
  mkdirSync(dev, { recursive: true })
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '30', '-subj', '/CN=127.0.0.1',
    '-keyout', join(dev, 'key.pem'), '-out', join(dev, 'cert.pem')], { stdio: 'ignore' })
}
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css' }
createServer({ key: readFileSync(join(dev, 'key.pem')), cert: readFileSync(join(dev, 'cert.pem')) }, (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  let p = decodeURIComponent(new URL(req.url, 'https://x').pathname)
  if (p === '/' || p === '/app' || p === '/app/') p = '/app/widget.html'
  const file = resolve(here, '.' + p)
  if (!file.startsWith(here) || file.includes(sep + '.dev') || !existsSync(file) || !(p === '/plugin-manifest.json' || p.startsWith('/app/'))) { res.writeHead(404); res.end(); return }
  res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream' })
  res.end(readFileSync(file))
}).listen(5000, '127.0.0.1', () => console.log('Zoho package at https://127.0.0.1:5000'))
