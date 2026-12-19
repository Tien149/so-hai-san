import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { useApp } from '../lib/app'
import { supabase, must, toLoginEmail, showLogin, OFFLINE } from '../lib/supabase'
import { local } from '../lib/local-client'
import { ROLE_LABEL, type Member, type Role } from '../lib/types'
import { ConfirmButton, Empty } from '../components/ui'

export default function Members() {
  const app = useApp()
  const { shop, role, session } = app
  const owner = role === 'owner'
  const [list, setList] = useState<Member[]>([])
  const [email, setEmail] = useState('')
  const [newRole, setNewRole] = useState<Role>('cashier')
  const [newPw, setNewPw] = useState('')

  const load = useCallback(async () => {
    if (!shop) return
    try { setList(await must(supabase.rpc('list_members', { p_shop: shop.id })) as Member[]) } catch (e) { app.fail(e) }
  }, [shop]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [load])

  const add = async (e: FormEvent) => {
    e.preventDefault()
    try {
      if (OFFLINE) await must(local.createMember(shop!.id, email, newPw, newRole))
      else await must(supabase.rpc('add_member', { p_shop: shop!.id, p_email: toLoginEmail(email), p_role: newRole }))
      app.toast('Đã thêm ' + email); setEmail(''); setNewPw(''); await load()
    }
    catch (e) { app.fail(e) }
  }
  const setRole = async (uid: string, r: Role) => {
    try { await must(supabase.from('shop_members').update({ role: r }).eq('shop_id', shop!.id).eq('user_id', uid)); app.toast('Đã đổi quyền'); await load() }
    catch (e) { app.fail(e) }
  }
  const [pwFor, setPwFor] = useState<string | null>(null)
  const [pwVal, setPwVal] = useState('')
  const resetPw = async (uid: string, who: string) => {
    try { await must(local.setMemberPassword(shop!.id, uid, pwVal)); app.toast('Đã đặt mật khẩu mới cho ' + who); setPwFor(null); setPwVal('') } catch (e) { app.fail(e) }
  }
  const remove = async (uid: string) => {
    try {
      await must(supabase.from('shop_members').delete().eq('shop_id', shop!.id).eq('user_id', uid))
      if (uid === session?.user.id) { await app.reloadShops(); return }
      app.toast('Đã xóa khỏi quán'); await load()
    } catch (e) { app.fail(e) }
  }

  return (
    <>
      <h1>Nhân viên</h1>
      <div className="card"><div className="tw">
        {!list.length ? <Empty>Đang tải…</Empty> : (
          <table><tbody>{list.map(m => (
            <tr key={m.user_id}>
              <td><b>{m.display_name || showLogin(m.email)}</b><div className="sub">{showLogin(m.email)}</div></td>
              <td>{owner && m.user_id !== session?.user.id ? (
                <select aria-label="Quyền" value={m.role} onChange={e => void setRole(m.user_id, e.target.value as Role)}>
                  {(Object.keys(ROLE_LABEL) as Role[]).map(r => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                </select>) : ROLE_LABEL[m.role]}</td>
              <td style={{ width: 1, whiteSpace: 'nowrap' }}>{OFFLINE && owner && m.user_id !== session?.user.id && (pwFor === m.user_id
                  ? <span className="row-actions"><input aria-label="Mật khẩu mới" placeholder="Mật khẩu mới" value={pwVal} onChange={e => setPwVal(e.target.value)} style={{ width: 130 }} />
                    <button type="button" className="chip" onClick={() => void resetPw(m.user_id, showLogin(m.email))}>Lưu</button>
                    <button type="button" className="chip" onClick={() => setPwFor(null)}>Thôi</button></span>
                  : <button type="button" className="chip" onClick={() => { setPwFor(m.user_id); setPwVal('') }}>Đặt mật khẩu</button>)}{' '}
                {(owner && m.user_id !== session?.user.id) && <ConfirmButton onConfirm={() => remove(m.user_id)} confirmText="Chắc chắn?">Xóa</ConfirmButton>}
                {(!owner && m.user_id === session?.user.id) && <ConfirmButton onConfirm={() => remove(m.user_id)} confirmText="Chắc chắn?">Rời quán</ConfirmButton>}</td>
            </tr>))}</tbody></table>)}
      </div></div>
      {owner && (
        <div className="card">
          <form className="entry" onSubmit={add}>
            <div className="f c6"><b>Thêm người vào quán</b><span className="sub">{OFFLINE
              ? 'Đặt tên đăng nhập và mật khẩu cho nhân viên. Nhân viên đăng nhập trên máy này bằng tên và mật khẩu đó.'
              : 'Người đó cần tự đăng ký tài khoản trong app trước, rồi bạn nhập email của họ ở đây.'}</span></div>
            <div className={OFFLINE ? 'f c2' : 'f c3'}><label htmlFor="m_email">{OFFLINE ? 'Tên đăng nhập' : 'Email hoặc tên đăng nhập'}</label><input id="m_email" required autoCapitalize="none" value={email} onChange={e => setEmail(e.target.value)} /></div>
            {OFFLINE && <div className="f c2"><label htmlFor="m_pw">Mật khẩu</label><input id="m_pw" type="text" autoComplete="off" value={newPw} onChange={e => setNewPw(e.target.value)} placeholder="ít nhất 6 ký tự" /></div>}
            <div className={OFFLINE ? 'f c2' : 'f c3'}><label htmlFor="m_role">Quyền</label>
              <select id="m_role" value={newRole} onChange={e => setNewRole(e.target.value as Role)}>{(Object.keys(ROLE_LABEL) as Role[]).map(r => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></div>
            <div className="c6"><button className="btn" type="submit">Thêm</button></div>
          </form>
        </div>
      )}
      <div className="card sub stack">
        <div><b>Chủ quán:</b> toàn quyền, thêm/xóa nhân viên, xem nhật ký.</div>
        <div><b>Quản lý:</b> sửa/xóa mọi dòng, ghi trả nợ, xem nhật ký và lời lỗ.</div>
        <div><b>Thu ngân:</b> ghi bán, nhập, thu chi; chỉ sửa/xóa dòng mình ghi trong hôm nay.</div>
      </div>
    </>
  )
}
