// Chạy thử không cần Electron: node server/run.mjs  → mở trình duyệt vào địa chỉ in ra
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { startServer } from './server.mjs'
const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.join(here, '..')
const dataRoot = process.env.SHS_DATA || path.join(root, 'du-lieu-thu')
const srv = await startServer({
  dataDir: path.join(dataRoot, 'du-lieu'),
  backupDir: path.join(dataRoot, 'sao-luu'),
  staticDir: path.join(root, 'web'),
  migrationsDir: path.join(root, '..', 'supabase', 'migrations'),
  port: Number(process.env.PORT || 47321),
  allowFileRestore: true,
  online: process.env.SHS_ONLINE_URL ? { url: process.env.SHS_ONLINE_URL } : undefined,
})
console.log('Sổ Hải Sản chạy tại', srv.url)
const stop = async () => { await srv.close(); process.exit(0) }
process.on('SIGINT', stop); process.on('SIGTERM', stop)
