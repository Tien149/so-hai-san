// Bản offline: thay supabase-js bằng máy chủ nhỏ chạy ngay trên máy (thư mục desktop/)
// Chỉ làm đủ những gì app đang dùng: from().select/insert/update/delete + lọc + sắp xếp, rpc(), auth.

type Err = { message: string; code?: string }
type Result<T = unknown> = { data: T; error: Err | null }
type Filter = { op: string; col: string; value?: unknown; notOp?: string }
export type LocalUser = { id: string; email: string; user_metadata: Record<string, unknown> }
export type LocalSession = { access_token: string; user: LocalUser }

const TOKEN_KEY = 'shs-local-token'
const getToken = () => localStorage.getItem(TOKEN_KEY)

async function call<T>(path: string, body?: unknown): Promise<Result<T>> {
  try {
    const t = getToken()
    const res = await fetch('/api' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json', ...(t ? { authorization: 'Bearer ' + t } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const j = await res.json()
    if (j.error) return { data: null as T, error: j.error }
    return { data: (j.data !== undefined ? j.data : j) as T, error: null }
  } catch (e) {
    return { data: null as T, error: { message: 'Không kết nối được phần mềm trên máy: ' + String((e as Error)?.message || e) } }
  }
}

class Query<T = unknown> implements PromiseLike<Result<T>> {
  private b: {
    table: string; action: 'select' | 'insert' | 'update' | 'delete'; select?: string; values?: unknown
    filters: Filter[]; order: { col: string; asc?: boolean; nullsFirst?: boolean }[]; limit?: number; offset?: number; returning?: boolean
  }
  private one: 'single' | 'maybe' | null = null
  constructor(table: string) { this.b = { table, action: 'select', select: '*', filters: [], order: [] } }

  select(cols = '*') { if (this.b.action === 'select') this.b.select = cols; else { this.b.returning = true; this.b.select = cols } return this }
  insert(values: unknown) { this.b.action = 'insert'; this.b.values = values; return this }
  update(values: unknown) { this.b.action = 'update'; this.b.values = values; return this }
  delete() { this.b.action = 'delete'; return this }
  private f(op: string, col: string, value?: unknown) { this.b.filters.push({ op, col, value }); return this }
  eq(c: string, v: unknown) { return this.f('eq', c, v) }
  neq(c: string, v: unknown) { return this.f('neq', c, v) }
  gt(c: string, v: unknown) { return this.f('gt', c, v) }
  gte(c: string, v: unknown) { return this.f('gte', c, v) }
  lt(c: string, v: unknown) { return this.f('lt', c, v) }
  lte(c: string, v: unknown) { return this.f('lte', c, v) }
  like(c: string, v: unknown) { return this.f('like', c, v) }
  ilike(c: string, v: unknown) { return this.f('ilike', c, v) }
  is(c: string, v: unknown) { return this.f('is', c, v) }
  in(c: string, v: unknown[]) { return this.f('in', c, v) }
  match(obj: Record<string, unknown>) { for (const [k, v] of Object.entries(obj)) this.eq(k, v); return this }
  not(col: string, op: string, value: unknown) { this.b.filters.push({ op: 'not', notOp: op, col, value }); return this }
  order(col: string, o?: { ascending?: boolean; nullsFirst?: boolean }) { this.b.order.push({ col, asc: o?.ascending, nullsFirst: o?.nullsFirst }); return this }
  limit(n: number) { this.b.limit = n; return this }
  range(from: number, to: number) { this.b.offset = from; this.b.limit = to - from + 1; return this }
  single() { this.one = 'single'; return this }
  maybeSingle() { this.one = 'maybe'; return this }

  async run(): Promise<Result<T>> {
    const r = await call<unknown>('/db', this.b)
    if (r.error || !this.one) return r as Result<T>
    const rows = (r.data as unknown[]) || []
    if (rows.length > 1 || (this.one === 'single' && rows.length === 0)) return { data: null as T, error: { message: 'Không tìm thấy đúng một dòng' } }
    return { data: (rows[0] ?? null) as T, error: null }
  }
  then<A = Result<T>, B = never>(ok?: ((v: Result<T>) => A | PromiseLike<A>) | null, bad?: ((e: unknown) => B | PromiseLike<B>) | null) {
    return this.run().then(ok, bad)
  }
}

type AuthCb = (event: string, s: LocalSession | null) => void
const listeners = new Set<AuthCb>()
let current: LocalSession | null = null
const emit = (ev: string) => listeners.forEach(cb => cb(ev, current))

const channelStub = { on() { return channelStub }, subscribe() { return channelStub } }

export const localClient = {
  from: (table: string) => new Query(table),
  rpc: <T = unknown>(fn: string, args?: Record<string, unknown>) => call<T>('/rpc', { fn, args: args || {} }),
  // Chỉ một máy nên không cần nghe thay đổi trực tiếp; các trang vẫn tự tải lại khi quay lại cửa sổ
  channel: () => channelStub,
  removeChannel: async () => 'ok',
  auth: {
    async getSession() {
      const t = getToken()
      if (!t) return { data: { session: null }, error: null }
      const r = await call<{ user: LocalUser | null }>('/auth/user')
      current = r.data?.user ? { access_token: t, user: r.data.user } : null
      if (!current) localStorage.removeItem(TOKEN_KEY)
      return { data: { session: current }, error: null }
    },
    onAuthStateChange(cb: AuthCb) {
      listeners.add(cb)
      return { data: { subscription: { unsubscribe: () => listeners.delete(cb) } } }
    },
    async signInWithPassword({ email, password }: { email: string; password: string }) {
      const r = await call<{ session: LocalSession }>('/auth/signin', { email, password })
      if (r.error) return { data: { session: null, user: null }, error: r.error }
      localStorage.setItem(TOKEN_KEY, r.data.session.access_token); current = r.data.session; emit('SIGNED_IN')
      return { data: { session: current, user: current.user }, error: null }
    },
    async signUp({ email, password, options }: { email: string; password: string; options?: { data?: { full_name?: string } } }) {
      const r = await call<{ session: LocalSession }>('/auth/signup', { email, password, full_name: options?.data?.full_name })
      if (r.error) return { data: { session: null, user: null }, error: r.error }
      localStorage.setItem(TOKEN_KEY, r.data.session.access_token); current = r.data.session; emit('SIGNED_IN')
      return { data: { session: current, user: current.user }, error: null }
    },
    async signOut() {
      await call('/auth/signout', {}); localStorage.removeItem(TOKEN_KEY); current = null; emit('SIGNED_OUT')
      return { error: null }
    },
    async updateUser({ password }: { password?: string }) {
      const r = await call('/auth/password', { password })
      return { data: r.data, error: r.error }
    },
    async resetPasswordForEmail() {
      return { data: null, error: { message: 'Bản trên máy không gửi email được. Nhờ chủ quán đặt lại mật khẩu.' } }
    },
  },
}

/** Các việc riêng của bản trên máy */
export const local = {
  status: () => call<{ users: number; backupDir: string; lastBackup: { file: string; at: string } | null }>('/status'),
  importOnline: (email: string, password: string) =>
    call<{ ok: boolean; email: string; counts: Record<string, number>; others: string[]; memberPassword: string }>('/import-online', { email, password }),
  backupNow: () => call<{ file: string }>('/backup/now', {}),
  openBackups: () => call<{ backupDir: string }>('/backup/open', {}),
  createMember: (shop: string, email: string, password: string, role: string) =>
    call<{ created: boolean }>('/members/create', { shop, email, password, role }),
  setMemberPassword: (shop: string, user_id: string, password: string) => call('/members/password', { shop, user_id, password }),
  restore: () => call<{ ok?: boolean; cancelled?: boolean }>('/backup/restore', {}),
}
