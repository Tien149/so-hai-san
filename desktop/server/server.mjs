// Máy chủ nhỏ chạy trên máy: phục vụ giao diện và thay cho Supabase (đăng nhập, bảng, hàm)
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import bcrypt from 'bcryptjs'
import { openDb } from './db.mjs'
import { importFromOnline } from './import-online.mjs'
import { createBackups } from './backup.mjs'

const IDENT = /^[a-z_][a-z0-9_]*$/
const q = id => {
  if (!IDENT.test(id)) throw httpError(400, 'Tên cột/bảng không hợp lệ: ' + id)
  return '"' + id + '"'
}
function httpError(status, message) { const e = new Error(message); e.status = status; return e }

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
}

/** Giá trị gửi vào Postgres: object/array thành JSON (cho cột jsonb) */
const val = v => (v !== null && typeof v === 'object' ? JSON.stringify(v) : v)

export async function startServer(opts) {
  const { dataDir, staticDir, migrationsDir, backupDir, host = '127.0.0.1', port = 0, hooks = {} } = opts
  let db = await openDb(dataDir, migrationsDir)
  let info = await loadCatalog(db)
  const backups = createBackups({ getDb: () => db, backupDir, dataDir })

  // ----- bảng và hàm có trong cơ sở dữ liệu -----
  async function loadCatalog(d) {
    const tables = new Set((await d.query(`select tablename from pg_tables where schemaname = 'public'`)).rows.map(r => r.tablename))
    const fns = new Map((await d.query(`select p.proname, p.proretset, t.typtype
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_type t on t.oid = p.prorettype
      where n.nspname = 'public'`)).rows.map(r => [r.proname, { set: r.proretset, composite: r.typtype === 'c' }]))
    const fks = (await d.query(`select c.conrelid::regclass::text src, c.confrelid::regclass::text dst,
        a.attname col, b.attname ref
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      join pg_attribute b on b.attrelid = c.confrelid and b.attnum = c.confkey[1]
      where c.contype = 'f' and array_length(c.conkey, 1) = 1`)).rows
    return { tables, fns, fks }
  }

  // ----- người dùng -----
  async function userFromToken(token) {
    if (!token) return null
    const r = await db.query(`select u.id, u.email, u.raw_user_meta_data from auth.sessions s join auth.users u on u.id = s.user_id where s.token = $1`, [token])
    return r.rows[0] ? toUser(r.rows[0]) : null
  }
  const toUser = r => ({ id: r.id, email: r.email, user_metadata: r.raw_user_meta_data || {}, app_metadata: {}, aud: 'authenticated' })
  async function newSession(userId) {
    const token = crypto.randomBytes(32).toString('hex')
    await db.query('insert into auth.sessions (token, user_id) values ($1, $2)', [token, userId])
    const r = await db.query('select id, email, raw_user_meta_data from auth.users where id = $1', [userId])
    return { access_token: token, token_type: 'bearer', user: toUser(r.rows[0]) }
  }
  const normEmail = e => {
    const v = String(e || '').trim().toLowerCase()
    if (!v) throw httpError(400, 'Hãy nhập tên đăng nhập')
    return v.includes('@') ? v : v + '@sohaisan.local'
  }

  // Chạy câu lệnh với quyền của người đang đăng nhập (giống Supabase: RLS vẫn được kiểm tra)
  async function asUser(user, fn) {
    return db.transaction(async tx => {
      await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [user ? user.id : ''])
      await tx.exec(`set local role ${user ? 'authenticated' : 'anon'}`)
      return fn(tx)
    })
  }

  // ----- dịch truy vấn kiểu supabase-js sang SQL -----
  function selectList(table, select, alias) {
    const parts = []
    let depth = 0, cur = ''
    for (const ch of String(select || '*')) {
      if (ch === '(') depth++
      if (ch === ')') depth--
      if (ch === ',' && depth === 0) { parts.push(cur.trim()); cur = '' } else cur += ch
    }
    if (cur.trim()) parts.push(cur.trim())
    return parts.map(p => {
      if (p === '*') return `${alias}.*`
      const m = p.match(/^([a-z_][a-z0-9_]*)\s*\((.*)\)$/s)
      if (m) {
        const rel = m[1]
        if (!info.tables.has(rel)) throw httpError(400, 'Không có bảng ' + rel)
        const sub = 'e_' + rel
        const one = info.fks.find(f => f.src === `${table}` && f.dst === rel)
        if (one) return `(select row_to_json(x) from (select ${selectList(rel, m[2], sub)} from public.${q(rel)} ${sub} where ${sub}.${q(one.ref)} = ${alias}.${q(one.col)}) x) as ${q(rel)}`
        const many = info.fks.find(f => f.src === rel && f.dst === `${table}`)
        if (many) return `coalesce((select json_agg(x) from (select ${selectList(rel, m[2], sub)} from public.${q(rel)} ${sub} where ${sub}.${q(many.col)} = ${alias}.${q(many.ref)}) x), '[]') as ${q(rel)}`
        throw httpError(400, `Không nối được ${table} với ${rel}`)
      }
      return `${alias}.${q(p)}`
    }).join(', ')
  }

  function where(filters, params) {
    const conds = []
    const add = v => { params.push(val(v)); return '$' + params.length }
    const one = (op, col, v) => {
      const c = 't.' + q(col)
      switch (op) {
        case 'eq': return `${c} = ${add(v)}`
        case 'neq': return `${c} <> ${add(v)}`
        case 'gt': return `${c} > ${add(v)}`
        case 'gte': return `${c} >= ${add(v)}`
        case 'lt': return `${c} < ${add(v)}`
        case 'lte': return `${c} <= ${add(v)}`
        case 'like': return `${c}::text like ${add(v)}`
        case 'ilike': return `${c}::text ilike ${add(v)}`
        case 'is':
          if (v === null || v === 'null') return `${c} is null`
          if (v === true || v === 'true') return `${c} is true`
          if (v === false || v === 'false') return `${c} is false`
          throw httpError(400, 'Giá trị is không hợp lệ')
        case 'in': {
          const list = Array.isArray(v) ? v : String(v).replace(/^\(|\)$/g, '').split(',')
          if (!list.length) return 'false'
          return `${c} in (${list.map(add).join(', ')})`
        }
        default: throw httpError(400, 'Phép lọc chưa hỗ trợ: ' + op)
      }
    }
    for (const f of filters || []) {
      if (f.op === 'not') conds.push(`not (${one(f.notOp, f.col, f.value)})`)
      else conds.push(one(f.op, f.col, f.value))
    }
    return conds.length ? ' where ' + conds.join(' and ') : ''
  }

  async function runQuery(user, b) {
    const table = b.table
    if (!info.tables.has(table)) throw httpError(404, 'Không có bảng ' + table)
    const T = `public.${q(table)}`
    return asUser(user, async tx => {
      const params = []
      const ret = b.returning ? ` returning ${selectList(table, b.select || '*', 't')}` : ''
      if (b.action === 'select') {
        let sql = `select ${selectList(table, b.select, 't')} from ${T} t${where(b.filters, params)}`
        if (b.order?.length) sql += ' order by ' + b.order.map(o => `t.${q(o.col)} ${o.asc === false ? 'desc' : 'asc'}${o.nullsFirst === true ? ' nulls first' : o.nullsFirst === false ? ' nulls last' : ''}`).join(', ')
        if (b.limit != null) sql += ` limit ${Math.max(0, Number(b.limit) | 0)}`
        if (b.offset != null) sql += ` offset ${Math.max(0, Number(b.offset) | 0)}`
        return (await tx.query(sql, params)).rows
      }
      if (b.action === 'insert') {
        const rows = Array.isArray(b.values) ? b.values : [b.values]
        const out = []
        for (const row of rows) {
          const cols = Object.keys(row)
          const p = cols.map(c => val(row[c]))
          const sql = cols.length
            ? `insert into ${T} as t (${cols.map(q).join(', ')}) values (${cols.map((_, i) => '$' + (i + 1)).join(', ')})${ret}`
            : `insert into ${T} as t default values${ret}`
          out.push(...(await tx.query(sql, p)).rows)
        }
        return b.returning ? out : null
      }
      if (b.action === 'update') {
        const cols = Object.keys(b.values || {})
        if (!cols.length) throw httpError(400, 'Không có gì để sửa')
        const sets = cols.map(c => { params.push(val(b.values[c])); return `${q(c)} = $${params.length}` })
        const sql = `update ${T} t set ${sets.join(', ')}${where(b.filters, params)}${ret}`
        const r = await tx.query(sql, params)
        return b.returning ? r.rows : null
      }
      if (b.action === 'delete') {
        const sql = `delete from ${T} t${where(b.filters, params)}${ret}`
        const r = await tx.query(sql, params)
        return b.returning ? r.rows : null
      }
      throw httpError(400, 'Thao tác không hợp lệ')
    })
  }

  async function runRpc(user, fn, args) {
    const f = info.fns.get(fn)
    if (!f) throw httpError(404, 'Không có hàm ' + fn)
    const names = Object.keys(args || {})
    const params = names.map(n => val(args[n]))
    const call = `public.${q(fn)}(${names.map((n, i) => `${q(n)} => $${i + 1}`).join(', ')})`
    return asUser(user, async tx => {
      if (f.set || f.composite) {
        const rows = (await tx.query(`select * from ${call}`, params)).rows
        return f.set ? rows : rows[0] ?? null
      }
      return (await tx.query(`select ${call} as v`, params)).rows[0]?.v ?? null
    })
  }

  async function mustOwn(user, shop) {
    const r = await db.query(`select 1 from public.shop_members where shop_id = $1 and user_id = $2 and role = 'owner'`, [shop, user.id])
    if (!r.rows.length) throw httpError(403, 'Chỉ chủ quán mới làm được việc này')
  }

  // ----- HTTP -----
  async function readBody(req) {
    const chunks = []
    let size = 0
    for await (const c of req) { size += c.length; if (size > 50 * 1024 * 1024) throw httpError(413, 'Dữ liệu quá lớn'); chunks.push(c) }
    const s = Buffer.concat(chunks).toString('utf8')
    return s ? JSON.parse(s) : {}
  }
  const send = (res, status, body) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify(body))
  }

  async function api(req, res, url) {
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '') || null
    const route = url.pathname.slice(4)
    const body = req.method === 'POST' ? await readBody(req) : {}
    const user = await userFromToken(token)
    const needUser = () => { if (!user) throw httpError(401, 'Hãy đăng nhập lại') }

    switch (route) {
      case '/status': {
        const n = (await db.query('select count(*)::int n from auth.users')).rows[0].n
        return { users: n, backupDir, lastBackup: backups.last() }
      }
      case '/auth/user': return { user }
      case '/auth/signin': {
        const email = normEmail(body.email)
        const r = await db.query('select id, encrypted_password from auth.users where lower(email) = $1', [email])
        const u = r.rows[0]
        if (!u || !u.encrypted_password || !(await bcrypt.compare(String(body.password || ''), u.encrypted_password)))
          throw httpError(400, 'Invalid login credentials')
        return { session: await newSession(u.id) }
      }
      case '/auth/signup': {
        const email = normEmail(body.email)
        const pw = String(body.password || '')
        if (pw.length < 6) throw httpError(400, 'Mật khẩu cần ít nhất 6 ký tự')
        const ex = await db.query('select 1 from auth.users where lower(email) = $1', [email])
        if (ex.rows.length) throw httpError(400, 'User already registered')
        const r = await db.query('insert into auth.users (email, encrypted_password, raw_user_meta_data) values ($1, $2, $3) returning id',
          [email, await bcrypt.hash(pw, 10), JSON.stringify({ full_name: String(body.full_name || '').trim() || undefined })])
        return { session: await newSession(r.rows[0].id) }
      }
      case '/auth/signout':
        if (token) await db.query('delete from auth.sessions where token = $1', [token])
        return { ok: true }
      case '/auth/password': {
        needUser()
        const pw = String(body.password || '')
        if (pw.length < 6) throw httpError(400, 'Mật khẩu cần ít nhất 6 ký tự')
        await db.query('update auth.users set encrypted_password = $1 where id = $2', [await bcrypt.hash(pw, 10), user.id])
        return { user }
      }
      case '/members/create': {
        // Bản trên máy: chủ quán tạo luôn tài khoản cho nhân viên (không cần nhân viên tự đăng ký)
        needUser(); await mustOwn(user, body.shop)
        const email = normEmail(body.email)
        const pw = String(body.password || '')
        const ex = (await db.query('select id from auth.users where lower(email) = $1', [email])).rows[0]
        if (!ex) {
          if (pw.length < 6) throw httpError(400, 'Mật khẩu cho nhân viên cần ít nhất 6 ký tự')
          await db.query('insert into auth.users (email, encrypted_password, raw_user_meta_data) values ($1, $2, $3)',
            [email, await bcrypt.hash(pw, 10), JSON.stringify({ full_name: String(body.name || '').trim() || undefined })])
        }
        return { data: await runRpc(user, 'add_member', { p_shop: body.shop, p_email: email, p_role: body.role || 'cashier' }), created: !ex }
      }
      case '/members/password': {
        needUser(); await mustOwn(user, body.shop)
        const pw = String(body.password || '')
        if (pw.length < 6) throw httpError(400, 'Mật khẩu cần ít nhất 6 ký tự')
        const m = await db.query('select 1 from public.shop_members where shop_id = $1 and user_id = $2', [body.shop, body.user_id])
        if (!m.rows.length) throw httpError(404, 'Người này không ở trong quán')
        await db.query('update auth.users set encrypted_password = $1 where id = $2', [await bcrypt.hash(pw, 10), body.user_id])
        await db.query('delete from auth.sessions where user_id = $1', [body.user_id])
        return { ok: true }
      }
      case '/db': needUser(); return { data: await runQuery(user, body) }
      case '/rpc': needUser(); return { data: await runRpc(user, String(body.fn || ''), body.args || {}) }
      case '/import-online': {
        const n = (await db.query('select count(*)::int n from public.shops')).rows[0].n
        if (n > 0 && !body.force) throw httpError(409, 'Máy này đã có dữ liệu quán. Muốn lấy lại từ bản online thì phải khôi phục máy trống trước.')
        await backups.run('truoc-khi-lay-du-lieu').catch(() => {})
        const r = await importFromOnline(db, { email: body.email, password: body.password, ...(opts.online || {}) })
        info = await loadCatalog(db)
        return r
      }
      case '/backup/now': needUser(); return { file: await backups.run('bam-tay') }
      case '/backup/open': needUser(); if (hooks.openPath) await hooks.openPath(backupDir); return { ok: true, backupDir }
      case '/backup/restore': {
        needUser()
        const role = (await db.query(`select bool_or(role = 'owner') o from public.shop_members where user_id = $1`, [user.id])).rows[0]?.o
        if (!role) throw httpError(403, 'Chỉ chủ quán mới khôi phục được')
        const file = hooks.pickFile ? await hooks.pickFile(backupDir) : opts.allowFileRestore ? body.file : null
        if (!file) return { cancelled: true }
        await backups.run('truoc-khi-khoi-phuc').catch(() => {})
        try {
          db = await backups.restore(file, () => openDb(dataDir, migrationsDir, undefined), blob => openDb(dataDir, migrationsDir, blob))
        } catch (e) { if (e.db) { db = e.db; info = await loadCatalog(db) } throw e }
        info = await loadCatalog(db)
        return { ok: true }
      }
      default: throw httpError(404, 'Không có đường dẫn ' + route)
    }
  }

  function serveStatic(req, res, url) {
    let p = decodeURIComponent(url.pathname)
    let file = path.normalize(path.join(staticDir, p))
    if (!file.startsWith(path.normalize(staticDir))) { res.writeHead(403); return res.end() }
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(staticDir, 'index.html')
    const ext = path.extname(file).toLowerCase()
    res.writeHead(200, {
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': ext === '.html' ? 'no-store' : 'public, max-age=31536000, immutable',
    })
    fs.createReadStream(file).pipe(res)
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://local')
    if (!url.pathname.startsWith('/api/')) return serveStatic(req, res, url)
    try {
      send(res, 200, await api(req, res, url))
    } catch (e) {
      const status = e.status || 400
      send(res, status, { error: { message: e.message || String(e), code: e.code } })
    }
  })

  const listen = p => new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(p, host, () => { server.off('error', reject); resolve() })
  })
  try { await listen(port) } catch (e) { if (e.code === 'EADDRINUSE' && port) await listen(0); else throw e }
  const addr = server.address()
  backups.schedule()

  return {
    url: `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${addr.port}`,
    port: addr.port,
    async close() {
      backups.stop()
      await new Promise(r => server.close(() => r()))
      await db.close()
    },
  }
}
