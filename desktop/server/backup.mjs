// Sao lưu tự động: mỗi ngày một file .tar.gz trong thư mục sao lưu, giữ 60 file gần nhất
import fs from 'node:fs'
import path from 'node:path'

const KEEP = 60
const PREFIX = 'so-hai-san-'

export function createBackups({ getDb, backupDir, dataDir }) {
  let timer = null
  let running = null

  const list = () => {
    if (!fs.existsSync(backupDir)) return []
    return fs.readdirSync(backupDir).filter(f => f.startsWith(PREFIX) && f.endsWith('.tar.gz'))
      .map(f => ({ f, t: fs.statSync(path.join(backupDir, f)).mtimeMs })).sort((a, b) => b.t - a.t)
  }
  const last = () => { const l = list()[0]; return l ? { file: path.join(backupDir, l.f), at: new Date(l.t).toISOString() } : null }

  async function run(label = 'tu-dong') {
    if (running) return running
    running = (async () => {
      fs.mkdirSync(backupDir, { recursive: true })
      const d = new Date()
      const pad = n => String(n).padStart(2, '0')
      const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
      const file = path.join(backupDir, `${PREFIX}${stamp}-${label}.tar.gz`)
      const blob = await getDb().dumpDataDir('gzip')
      const tmp = file + '.tmp'
      fs.writeFileSync(tmp, Buffer.from(await blob.arrayBuffer()))
      fs.renameSync(tmp, file)
      for (const old of list().slice(KEEP)) fs.rmSync(path.join(backupDir, old.f), { force: true })
      return file
    })()
    try { return await running } finally { running = null }
  }

  function schedule() {
    const tick = () => {
      const l = last()
      if (!l || Date.now() - new Date(l.at).getTime() > 20 * 3600 * 1000) run('tu-dong').catch(e => console.error('Sao lưu lỗi:', e))
    }
    setTimeout(tick, 60 * 1000)
    timer = setInterval(tick, 3600 * 1000)
  }
  const stop = () => { if (timer) clearInterval(timer) }

  /** Khôi phục: cất thư mục dữ liệu hiện tại sang bên cạnh, mở dữ liệu từ file sao lưu */
  async function restore(file, reopenOld, openFrom) {
    const buf = fs.readFileSync(file)
    const blob = new Blob([buf])
    await getDb().close()
    const aside = `${dataDir}-cu-${Date.now()}`
    fs.renameSync(dataDir, aside)
    try {
      const db = await openFrom(blob)
      fs.rmSync(aside, { recursive: true, force: true })
      return db
    } catch (e) {
      fs.rmSync(dataDir, { recursive: true, force: true })
      fs.renameSync(aside, dataDir)
      const err = new Error('File sao lưu không mở được: ' + e.message)
      err.db = await reopenOld()
      throw err
    }
  }

  return { run, last, schedule, stop, restore }
}
