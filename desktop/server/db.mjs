// Cơ sở dữ liệu nằm ngay trên máy: Postgres chạy trong ứng dụng (PGlite), lưu vào thư mục dữ liệu
import { PGlite, types } from '@electric-sql/pglite'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))

const iso = v => {
  const d = new Date(v.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00'))
  return Number.isNaN(d.getTime()) ? v : d.toISOString()
}

// Trả về dữ liệu giống hệt Supabase: số là số, ngày là chuỗi 'YYYY-MM-DD', giờ là chuỗi ISO
export const parsers = {
  [types.NUMERIC]: v => Number(v),
  [types.INT8]: v => Number(v),
  [types.DATE]: v => v,
  [types.TIMESTAMPTZ]: iso,
  [types.TIMESTAMP]: v => v.replace(' ', 'T'),
}

export async function openDb(dataDir, migrationsDir, loadDataDir) {
  fs.mkdirSync(dataDir, { recursive: true })
  const db = await PGlite.create({ dataDir, parsers, ...(loadDataDir ? { loadDataDir } : {}) })
  if (loadDataDir) {
    const ok = (await db.query(`select to_regclass('app_meta.migrations') is not null and to_regclass('public.shops') is not null as ok`)).rows[0]?.ok
    if (!ok) { await db.close(); throw new Error('đây không phải file sao lưu của Sổ Hải Sản') }
  }
  await migrate(db, migrationsDir)
  return db
}

export async function migrate(db, migrationsDir) {
  await db.exec(`create schema if not exists app_meta;
    create table if not exists app_meta.migrations (name text primary key, applied_at timestamptz not null default now())`)
  const done = new Set((await db.query('select name from app_meta.migrations')).rows.map(r => r.name))
  const files = [
    { name: '00_auth.sql', file: path.join(here, 'sql', '00_auth.sql') },
    ...fs.readdirSync(migrationsDir).filter(f => f.endsWith('.sql')).sort().map(f => ({ name: f, file: path.join(migrationsDir, f) })),
  ]
  for (const { name, file } of files) {
    if (done.has(name)) continue
    const sql = fs.readFileSync(file, 'utf8').replace(/create extension if not exists pgcrypto;/i, '')
    await db.transaction(async tx => {
      await tx.exec(sql)
      await tx.query('insert into app_meta.migrations (name) values ($1)', [name])
    })
  }
}
