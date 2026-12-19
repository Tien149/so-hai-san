// Lấy toàn bộ dữ liệu quán từ bản online (Supabase) về máy, chỉ cần tên đăng nhập + mật khẩu cũ
import bcrypt from 'bcryptjs'

export const ONLINE = {
  url: 'https://fjanmtmbxsslvwljrayq.supabase.co',
  key: 'sb_publishable_2bIYai1Agn6iXdO3WUu9rQ_BgAMHb1F',
}
/** Mật khẩu tạm cho các nhân viên khác (bản online không cho biết mật khẩu của họ) */
export const MEMBER_PASSWORD = '123456'

// Thứ tự chép: bảng cha trước, bảng con sau
export const TABLES = [
  ['shops', 'id'], ['shop_members', 'shop_id'], ['products', 'shop_id'], ['partners', 'shop_id'], ['shippers', 'shop_id'],
  ['purchases', 'shop_id'], ['deliveries', 'shop_id'], ['sales', 'shop_id'], ['cash_entries', 'shop_id'],
  ['stock_adjustments', 'shop_id'], ['audit_log', 'shop_id'],
]

const toEmail = e => { const v = String(e || '').trim().toLowerCase(); return v.includes('@') ? v : v + '@sohaisan.local' }

/** Nguồn dữ liệu online thật: đăng nhập Supabase rồi đọc từng bảng (1000 dòng một lần) */
export async function onlineSource({ email, password, url = ONLINE.url, key = ONLINE.key }) {
  const base = { apikey: key, 'content-type': 'application/json' }
  let res
  try {
    res = await fetch(`${url}/auth/v1/token?grant_type=password`, { method: 'POST', headers: base, body: JSON.stringify({ email: toEmail(email), password }) })
  } catch { throw new Error('Không kết nối được bản online. Máy cần có mạng khi lấy dữ liệu lần đầu.') }
  const auth = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(/invalid/i.test(auth.error_description || auth.msg || '') ? 'Sai tên đăng nhập hoặc mật khẩu của bản online' : (auth.msg || auth.error_description || 'Đăng nhập bản online thất bại'))
  const h = { ...base, authorization: 'Bearer ' + auth.access_token }
  const get = async (path, from, to) => {
    const r = await fetch(`${url}/rest/v1/${path}`, { headers: { ...h, 'range-unit': 'items', range: `${from}-${to}` } })
    if (!r.ok) throw new Error(`Đọc ${path.split('?')[0]} lỗi: ${(await r.text()).slice(0, 200)}`)
    return r.json()
  }
  return {
    user: auth.user,
    async rows(table, col, ids, orderCol) {
      const out = []
      for (let i = 0; ; i += 1000) {
        const page = await get(`${table}?select=*&${col}=in.(${ids.join(',')})&order=${orderCol}.asc`, i, i + 999)
        out.push(...page)
        if (page.length < 1000) return out
      }
    },
    async members(shopId) {
      const r = await fetch(`${url}/rest/v1/rpc/list_members`, { method: 'POST', headers: h, body: JSON.stringify({ p_shop: shopId }) })
      if (!r.ok) throw new Error('Đọc danh sách nhân viên lỗi')
      return r.json()
    },
  }
}

/** Chép dữ liệu từ nguồn vào cơ sở dữ liệu trên máy (src có thể là bản online hoặc bản giả lập để thử) */
export async function copyInto(db, src, password) {
  const me = src.user
  const memberships = await src.rows('shop_members', 'user_id', [me.id], 'shop_id')
  const shopIds = [...new Set(memberships.map(m => m.shop_id))]
  if (!shopIds.length) throw new Error('Tài khoản online này chưa có quán nào')

  const users = new Map([[me.id, { id: me.id, email: me.email, meta: me.user_metadata || {} }]])
  for (const s of shopIds) for (const m of await src.members(s)) {
    if (!users.has(m.user_id)) users.set(m.user_id, { id: m.user_id, email: m.email, meta: { full_name: m.display_name || undefined } })
  }

  const data = {}
  for (const [t, col] of TABLES) {
    const order = t === 'shop_members' ? 'user_id' : 'id'
    data[t] = await src.rows(t, col, shopIds, order)
  }

  const myHash = await bcrypt.hash(String(password), 10)
  const otherHash = await bcrypt.hash(MEMBER_PASSWORD, 10)
  const counts = {}
  await db.transaction(async tx => {
    // tắt trigger (nhật ký, kiểm tra) trong lúc chép để giữ nguyên dữ liệu gốc
    await tx.exec('set local session_replication_role = replica')
    for (const u of users.values()) {
      await tx.query('delete from auth.users where lower(email) = lower($1) and id <> $2', [u.email, u.id])
      await tx.query(`insert into auth.users (id, email, encrypted_password, raw_user_meta_data) values ($1, $2, $3, $4)
        on conflict (id) do update set email = excluded.email, encrypted_password = excluded.encrypted_password`,
        [u.id, u.email, u.id === me.id ? myHash : otherHash, JSON.stringify(u.meta || {})])
    }
    for (const [t] of TABLES) {
      const rows = data[t]
      counts[t] = rows.length
      for (let i = 0; i < rows.length; i += 500) {
        await tx.query(`insert into public.${t} overriding system value
          select * from jsonb_populate_recordset(null::public.${t}, $1::jsonb) on conflict do nothing`, [JSON.stringify(rows.slice(i, i + 500))])
      }
    }
    await tx.exec(`select setval(pg_get_serial_sequence('public.audit_log', 'id'), greatest(coalesce((select max(id) from public.audit_log), 0), 1))`)
  })
  return {
    ok: true,
    email: me.email,
    counts,
    others: [...users.values()].filter(u => u.id !== me.id).map(u => u.email),
    memberPassword: MEMBER_PASSWORD,
  }
}

export async function importFromOnline(db, { email, password, url, key }) {
  if (!email || !password) throw new Error('Hãy nhập tên đăng nhập và mật khẩu của bản online')
  const src = await onlineSource({ email, password, url, key })
  return copyInto(db, src, password)
}
