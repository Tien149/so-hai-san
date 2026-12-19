// Cửa sổ ứng dụng Sổ Hải Sản trên Windows (Electron). Dữ liệu nằm trên máy, không cần mạng.
import { app, BrowserWindow, dialog, shell, Menu } from 'electron'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { startServer } from './server/server.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const APP_NAME = 'Sổ Hải Sản'
const PORT = 47321

app.setName(APP_NAME)
// thư mục dữ liệu tên không dấu cho chắc: %APPDATA%\SoHaiSan
app.setPath('userData', path.join(app.getPath('appData'), 'SoHaiSan'))
if (process.platform === 'win32') app.setAppUserModelId('vn.sohaisan.app')

// giao diện tiếng Việt: ô chọn ngày hiện dd/mm/yyyy
app.commandLine.appendSwitch('lang', 'vi')

if (!app.requestSingleInstanceLock()) app.quit()

let win = null
let srv = null

function createShortcut() {
  // Lần đầu mở: tạo biểu tượng ngoài màn hình Desktop
  if (process.platform !== 'win32' || !app.isPackaged) return
  // bản cài bằng file cài đặt đã có lối tắt sẵn
  if (fs.readdirSync(path.dirname(process.execPath)).some(f => /^(Uninstall|Go-cai-dat)/i.test(f))) return
  const flag = path.join(app.getPath('userData'), 'da-tao-loi-tat.txt')
  if (fs.existsSync(flag)) return
  try {
    const lnk = path.join(app.getPath('desktop'), APP_NAME + '.lnk')
    shell.writeShortcutLink(lnk, 'create', {
      target: process.execPath, cwd: path.dirname(process.execPath),
      icon: path.join(here, 'icon.ico'), iconIndex: 0, description: 'Sổ Hải Sản - quản lý quán',
    })
    fs.writeFileSync(flag, new Date().toISOString())
  } catch (e) { console.error('Không tạo được lối tắt:', e) }
}

async function start() {
  const userData = app.getPath('userData')
  const backupDir = path.join(app.getPath('documents'), 'So Hai San - Sao luu')
  try {
    srv = await startServer({
      dataDir: path.join(userData, 'du-lieu'),
      backupDir,
      staticDir: path.join(here, 'web'),
      migrationsDir: fs.existsSync(path.join(here, 'migrations')) ? path.join(here, 'migrations') : path.join(here, '..', 'supabase', 'migrations'),
      port: PORT,
      hooks: {
        openPath: p => { fs.mkdirSync(p, { recursive: true }); return shell.openPath(p) },
        pickFile: async dir => {
          const r = await dialog.showOpenDialog(win, {
            title: 'Chọn file sao lưu để khôi phục', defaultPath: dir,
            filters: [{ name: 'File sao lưu Sổ Hải Sản', extensions: ['gz'] }], properties: ['openFile'],
          })
          return r.canceled ? null : r.filePaths[0]
        },
      },
    })
  } catch (e) {
    dialog.showErrorBox(APP_NAME, 'Không mở được dữ liệu:\n' + (e?.stack || e))
    app.quit(); return
  }

  Menu.setApplicationMenu(null)
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 900, minHeight: 600, show: false,
    title: APP_NAME, icon: path.join(here, 'icon.ico'), backgroundColor: '#eef3f2', autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, spellcheck: false },
  })
  win.once('ready-to-show', () => { win.maximize(); win.show() })
  // Link ra ngoài (nếu có) mở bằng trình duyệt, không mở trong app
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url) && !url.startsWith(srv.url)) shell.openExternal(url); return { action: 'deny' } })
  win.webContents.on('before-input-event', (_e, input) => {
    if (input.type === 'keyDown' && (input.key === 'F5' || (input.control && input.key.toLowerCase() === 'r'))) win.webContents.reload()
    if (input.type === 'keyDown' && input.key === 'F12') win.webContents.toggleDevTools()
  })
  await win.loadURL(srv.url)
  createShortcut()
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus() } })
app.whenReady().then(start)
app.on('window-all-closed', () => app.quit())

let closing = false
app.on('before-quit', e => {
  if (closing || !srv) return
  e.preventDefault(); closing = true
  srv.close().catch(() => {}).finally(() => app.exit(0))
})
