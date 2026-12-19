import { useEffect, useState, type FormEvent } from 'react'
import { supabase, errText, configured, toLoginEmail, OFFLINE } from '../lib/supabase'
import { local } from '../lib/local-client'

export default function Login() {
  const [mode, setMode] = useState<'in' | 'up' | 'reset' | 'import' | 'welcome'>('in')
  const [email, setEmail] = useState('')
  const [pw, setPw] = useState('')
  const [name, setName] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // Bản trên máy, lần đầu mở (chưa có tài khoản nào): hỏi lấy dữ liệu cũ hay bắt đầu mới
  useEffect(() => { if (OFFLINE) void local.status().then(r => { if (r.data && r.data.users === 0) setMode('welcome') }) }, [])

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setMsg(null); setBusy(true)
    try {
      if (mode === 'in') {
        const { error } = await supabase.auth.signInWithPassword({ email: toLoginEmail(email), password: pw })
        if (error) throw error
      } else if (mode === 'import') {
        setMsg('Đang lấy dữ liệu từ bản online, chờ khoảng 1 phút…')
        const r = await local.importOnline(email, pw)
        if (r.error) throw r.error
        const { error } = await supabase.auth.signInWithPassword({ email: toLoginEmail(email), password: pw })
        if (error) throw error
      } else if (mode === 'up') {
        if (pw.length < 6) throw new Error('Mật khẩu cần ít nhất 6 ký tự')
        const { data, error } = await supabase.auth.signUp({ email: OFFLINE ? toLoginEmail(email) : email.trim(), password: pw, options: { data: { full_name: name.trim() } } })
        if (error) throw error
        if (!data.session) setMsg('Đã tạo tài khoản. Mở email để bấm link xác nhận, rồi quay lại đăng nhập.')
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: location.origin })
        if (error) throw error
        setMsg('Đã gửi email đặt lại mật khẩu.')
      }
    } catch (e) { setMsg(errText(e)) } finally { setBusy(false) }
  }

  return (
    <div className="center">
      <form className="auth card" onSubmit={submit}>
        <div className="logo"><img src="/icon.svg" alt="" /><div><h1>Sổ Hải Sản</h1><div className="sub">Bán hàng, nhập hàng, kho và lời lỗ cho quán hải sản</div></div></div>
        {mode === 'welcome' && <>
          <p className="sub" style={{ margin: 0 }}>Chào mừng! Sổ Hải Sản chạy ngay trên máy này, không cần mạng. Dữ liệu được tự sao lưu mỗi ngày.</p>
          <button type="button" className="btn" onClick={() => { setMode('import'); setMsg(null) }}>Lấy dữ liệu cũ từ bản online</button>
          <button type="button" className="btn ghost" onClick={() => { setMode('up'); setMsg(null) }}>Bắt đầu sổ mới</button>
        </>}
        {mode === 'import' && <p className="sub" style={{ margin: 0 }}>Nhập tên đăng nhập và mật khẩu bạn vẫn dùng ở bản online. Máy cần có mạng lúc này, sau đó dùng offline được. Lần sau đăng nhập trên máy bằng đúng tên và mật khẩu này.</p>}
        {mode !== 'welcome' && <>
        {!configured && <p className="note">Chưa cấu hình máy chủ. Điền VITE_SUPABASE_URL và VITE_SUPABASE_ANON_KEY vào file .env.</p>}
        {mode === 'up' && <div className="f"><label htmlFor="l_name">Họ tên</label><input id="l_name" value={name} onChange={e => setName(e.target.value)} autoComplete="name" /></div>}
        <div className="f"><label htmlFor="l_email">{mode === 'in' || mode === 'import' ? 'Tên đăng nhập hoặc email' : OFFLINE ? 'Tên đăng nhập' : 'Email'}</label><input id="l_email" type={mode === 'in' || mode === 'import' || OFFLINE ? 'text' : 'email'} required value={email} onChange={e => setEmail(e.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} /></div>
        {mode !== 'reset' && <div className="f"><label htmlFor="l_pw">Mật khẩu</label><input id="l_pw" type="password" required value={pw} onChange={e => setPw(e.target.value)} autoComplete={mode === 'up' ? 'new-password' : 'current-password'} /></div>}
        {msg && <p className="note">{msg}</p>}
        <button className="btn" type="submit" disabled={busy}>{mode === 'in' ? 'Đăng nhập' : mode === 'up' ? 'Tạo tài khoản' : mode === 'import' ? (busy ? 'Đang lấy dữ liệu…' : 'Lấy dữ liệu về máy') : 'Gửi email đặt lại'}</button>
        <div className="row-actions" style={{ justifyContent: 'space-between' }}>
          {mode === 'import'
            ? <button type="button" className="chip" onClick={() => { setMode('welcome'); setMsg(null) }}>Quay lại</button>
            : <button type="button" className="chip" onClick={() => { setMode(mode === 'up' ? 'in' : 'up'); setMsg(null) }}>{mode === 'up' ? 'Đã có tài khoản? Đăng nhập' : 'Chưa có tài khoản? Đăng ký'}</button>}
          {mode === 'in' && !OFFLINE && <button type="button" className="chip" onClick={() => { setMode('reset'); setMsg(null) }}>Quên mật khẩu</button>}
          {mode === 'in' && OFFLINE && <button type="button" className="chip" onClick={() => { setMode('import'); setMsg(null) }}>Lấy dữ liệu từ bản online</button>}
        </div>
        </>}
      </form>
    </div>
  )
}
