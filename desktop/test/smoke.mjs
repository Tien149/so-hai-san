// Thử nhanh phần máy chủ trên máy (chạy được trên Windows/Linux): node test/smoke.mjs
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { startServer } from '../server/server.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'Sổ Hải Sản thử '))
fs.mkdirSync(path.join(here, '..', 'web'), { recursive: true })
const srv = await startServer({
  dataDir: path.join(tmp, 'du-lieu'), backupDir: path.join(tmp, 'sao lưu'), staticDir: path.join(here, '..', 'web'),
  migrationsDir: path.join(here, '..', '..', 'supabase', 'migrations'), port: 0, allowFileRestore: true,
})
let token = null
const call = async (p, body) => {
  const r = await fetch(srv.url + '/api' + p, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body && JSON.stringify(body) })
  const j = await r.json(); if (j.error) throw new Error(p + ': ' + j.error.message); return j
}
const ok = (c, m) => { if (!c) throw new Error('SAI: ' + m); console.log('✓', m) }
token = (await call('/auth/signup', { email: 'admin', password: '123456', full_name: 'Tiến' })).session.access_token
const shop = (await call('/rpc', { fn: 'create_shop', args: { p_name: 'Quán thử', p_phone: null, p_address: null } })).data
const prod = (await call('/rpc', { fn: 'ensure_product', args: { p_shop: shop, p_name: 'cua' } })).data
await call('/db', { table: 'purchases', action: 'insert', values: { shop_id: shop, date: '2026-12-19', product_id: prod, qty: 10, unit_price: 200000, paid: true } })
await call('/db', { table: 'sales', action: 'insert', values: { shop_id: shop, date: '2026-12-19', product_id: prod, qty: 2.5, unit_price: 300000, paid: true } })
const pnl = (await call('/rpc', { fn: 'daily_pnl', args: { p_shop: shop, p_from: '2026-12-19', p_to: '2026-12-19' } })).data
ok(pnl[0].revenue === 750000 && pnl[0].cogs === 500000, 'lời lỗ đúng: doanh thu 750.000, giá vốn 500.000')
const audit = (await call('/db', { table: 'audit_log', action: 'select', select: 'id' })).data
ok(audit.length >= 4, 'nhật ký ghi lại ' + audit.length + ' thao tác')
const file = (await call('/backup/now', {})).file
ok(fs.statSync(file).size > 1000, 'sao lưu ra file ' + path.basename(file))
await call('/db', { table: 'sales', action: 'delete', filters: [{ op: 'eq', col: 'shop_id', value: shop }] })
await call('/backup/restore', { file })
const sales = (await call('/db', { table: 'sales', action: 'select', select: 'amount' })).data
ok(sales.length === 1 && sales[0].amount === 750000, 'khôi phục từ file sao lưu')
await srv.close()
const srv2 = await startServer({ dataDir: path.join(tmp, 'du-lieu'), backupDir: path.join(tmp, 'sao lưu'), staticDir: path.join(here, '..', 'web'), migrationsDir: path.join(here, '..', '..', 'supabase', 'migrations'), port: 0 })
const r = await fetch(srv2.url + '/api/status').then(r => r.json())
ok(r.users === 1, 'mở lại app vẫn còn dữ liệu')
await srv2.close()
console.log('TẤT CẢ ĐỀU ỔN')
