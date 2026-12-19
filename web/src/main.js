import './style.css'
import './demo.css'
import './redesign.css'
import './account.css'
import './admin.css'
import { renderAccountStatus, renderAccountError } from './account-view.js'
import './design-motion.js'
import './demo.js'
import { closeDialogWithMotion } from './liquid-motion.js'
import { configured, supabase, functionUrl } from './supabase.js'
const $ = (selector) => document.querySelector(selector)

const dialog = $('#auth-dialog'), form = $('#auth-form'), email = $('#auth-email'), password = $('#auth-password'), passwordConfirm = $('#auth-password-confirm'), passwordWrap = $('#password-wrap'), confirmPasswordWrap = $('#confirm-password-wrap')
let mode = 'login', pendingEmail = '', pendingSignupPassword = '', busy = false, currentUser = null, profiles = [], passwordRecovery = false, linkVerification = false, verifyingWithOtp = false
function renderHeaderAccount() {
  const signedIn = Boolean(currentUser)
  $('#header-login').hidden = signedIn
  $('#header-signup').hidden = signedIn
  $('#header-account').hidden = !signedIn
  $('#header-account-label').textContent = currentUser?.email || '账号'
}
$('#year').textContent = new Date().getFullYear()
function message(text, error = false) { const node = $('#auth-message'); node.textContent = text; node.classList.toggle('error', error) }
function isAlreadyRegisteredError(error) {
  const code = String(error?.code || '').toLowerCase()
  const detail = String(error?.message || error?.msg || '').toLowerCase()
  return ['user_already_exists', 'user_already_registered'].includes(code) || /user already registered|already exists/.test(detail)
}
const USER_ERROR_MESSAGES = Object.freeze({
  invalid_request: '请求参数无效，请刷新账号列表后重试。',
  invalid_expiry: '截止时间无效，请选择未来的时间后重试。',
  account_protected: '管理员账号受保护，不能删除。',
  self_protection: '当前管理员账号受保护，无法执行此操作。',
  account_not_found: '账号不存在或已删除，请刷新账号列表。',
  account_lookup_failed: '账号信息读取失败，请稍后重试。',
  account_update_failed: '账号状态保存失败，请稍后重试。',
  account_delete_failed: '账号删除失败，请稍后重试。',
  not_authenticated: '登录状态已过期，请重新登录。',
  email_not_confirmed: '请先完成邮箱验证。',
  admin_required: '当前账号没有管理员权限。',
  internal_error: '服务暂时不可用，请稍后重试。',
  method_not_allowed: '请求方式不受支持，请刷新页面后重试。',
  entitlement_signing_not_configured: '账号服务尚未完成配置，请联系管理员。',
  invalid_account_expiry: '账号使用期限数据异常，请联系管理员。',
  service_configuration_missing: '账号服务配置不完整，请联系管理员。',
  user_already_exists: '该邮箱已注册，请直接登录。',
  user_already_registered: '该邮箱已注册，请直接登录。',
  email_exists: '该邮箱已注册，请直接登录。',
  invalid_credentials: '邮箱或密码不正确，请检查后重试。',
  otp_expired: '验证码已过期或无效，请重新获取后再试。',
  over_email_send_rate_limit: '邮件发送过于频繁，请稍后再试。',
  over_request_rate_limit: '操作过于频繁，请稍后再试。',
  weak_password: '密码强度不足，请设置更安全的密码。',
  invalid_email: '邮箱格式无效，请检查后重试。',
  same_password: '新密码需要与当前密码不同。',
  session_not_found: '登录状态已失效，请重新登录。'
})
function userFacingError(error, fallback) {
  const code = String(error?.code || '').trim().toLowerCase()
  const detail = String(error?.message || error?.msg || error || '').trim()
  const normalized = detail.toLowerCase()
  if (USER_ERROR_MESSAGES[code]) return USER_ERROR_MESSAGES[code]
  if (USER_ERROR_MESSAGES[normalized]) return USER_ERROR_MESSAGES[normalized]
  if (/already registered|already exists/.test(normalized)) return USER_ERROR_MESSAGES.user_already_exists
  if (/invalid login credentials|invalid credentials/.test(normalized)) return USER_ERROR_MESSAGES.invalid_credentials
  if (/token.*expired|expired.*token|otp.*invalid/.test(normalized)) return USER_ERROR_MESSAGES.otp_expired
  if (/rate limit|too many requests/.test(normalized)) return USER_ERROR_MESSAGES.over_request_rate_limit
  if (/failed to fetch|networkerror|network request failed|fetch failed|load failed/.test(normalized)) return '网络连接失败，请检查网络后重试。'
  return /[\u3400-\u9fff]/.test(detail) ? detail : fallback
}
const passwordEye = '<svg class="password-eye" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="2.5"/></svg>'
const passwordEyeOff = '<svg class="password-eye" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 6.2A10.5 10.5 0 0 1 12 6c6.5 0 10 6 10 6a17.8 17.8 0 0 1-3.1 3.8M6.1 6.8C3.5 8.4 2 12 2 12s3.5 6 10 6c1.3 0 2.5-.2 3.5-.6"/></svg>'
function setPasswordVisibility(input, toggle) {
  const visible = input.type === 'text'
  input.type = visible ? 'password' : 'text'
  toggle.setAttribute('aria-pressed', String(!visible))
  toggle.setAttribute('aria-label', visible ? '显示密码' : '隐藏密码')
  toggle.innerHTML = visible ? passwordEye : passwordEyeOff
}
function resetPasswordVisibility() {
  for (const [input, toggle] of [[password, $('#auth-password-toggle')], [passwordConfirm, $('#auth-password-confirm-toggle')]]) {
    input.type = 'password'; toggle.setAttribute('aria-pressed', 'false'); toggle.setAttribute('aria-label', '显示密码'); toggle.innerHTML = passwordEye
  }
}
function authMode(next, link = false) {
  mode = next; linkVerification = next === 'verify' && link
  const requiresOtp = next === 'verify' && !linkVerification
  $('#auth-otp').value = ''; $('#auth-otp').required = requiresOtp; $('#otp-wrap').hidden = !requiresOtp; $('#forgot-button').hidden = next === 'signup' || next === 'verify'
  const passwordVisible = next !== 'signup'
  passwordWrap.hidden = !passwordVisible; password.disabled = !passwordVisible; password.required = next === 'login' || next === 'reset' || next === 'verify'
  confirmPasswordWrap.hidden = next !== 'verify'; passwordConfirm.disabled = next !== 'verify'; passwordConfirm.required = next === 'verify'
  document.querySelectorAll('.auth-tab').forEach(button => button.classList.toggle('active', button.dataset.authMode === (next === 'verify' ? 'signup' : next)))
  $('#auth-title').textContent = ({login:'欢迎回来。', signup:'创建你的账号。', verify:'设置你的登录密码。', reset:'设置新密码。'})[next]
  $('#auth-subtitle').textContent = ({login:'登录后，在你的表格旁继续工作。', signup:'先填写邮箱，我们会发送邮箱验证码。', verify:linkVerification ? '邮箱已验证，请设置登录密码。' : `验证邮件已发送至 ${pendingEmail}。请设置登录密码。`, reset:'请填写新密码并完成保存。'})[next]
  $('#auth-submit').innerHTML = ({login:'登录 <span>↗</span>', signup:'发送邮箱验证码 <span>↗</span>', verify:'验证并完成注册 <span>↗</span>', reset:'保存新密码 <span>↗</span>'})[next]
  password.autocomplete = next === 'login' ? 'current-password' : 'new-password'; email.disabled = next === 'reset' || linkVerification; if ((next === 'reset' || linkVerification) && currentUser?.email) email.value = currentUser.email; if (next !== 'verify') passwordConfirm.value = ''; resetPasswordVisibility(); message('')
}
function openPasswordSetup() {
  pendingEmail = currentUser?.email || localStorage.getItem('sheetmind.pending-signup-email') || pendingEmail
  authMode('verify', true)
  if (!dialog.open) dialog.showModal()
}
function openAuth(next='login') { if (!configured) { dialog.showModal(); authMode(next); message('网站账号服务配置尚未完成，请联系管理员处理部署设置。', true); return } authMode(next); dialog.showModal() }
document.querySelectorAll('[data-open-auth]').forEach(button => button.addEventListener('click', () => openAuth(button.dataset.openAuth)))
$('#header-account').addEventListener('click', async () => {
  $('#account-dialog').showModal()
  try { await refreshAccount() } catch { renderAccountError() }
})
document.querySelectorAll('.dialog-close').forEach(button => button.addEventListener('click', () => closeDialogWithMotion(button.closest('dialog'))))
document.querySelectorAll('.auth-tab').forEach(button => button.addEventListener('click', () => authMode(button.dataset.authMode)))
$('#auth-password-toggle').addEventListener('click', () => setPasswordVisibility(password, $('#auth-password-toggle')))
$('#auth-password-confirm-toggle').addEventListener('click', () => setPasswordVisibility(passwordConfirm, $('#auth-password-confirm-toggle')))
const menuButton = $('.menu-toggle'), nav = $('.main-nav')
function setMenu(open) {
  const restoreFocus = !open && nav.contains(document.activeElement)
  const exit = !open && nav.classList.contains('open') && matchMedia('(max-width: 800px) and (prefers-reduced-motion: no-preference)').matches
  nav.classList.toggle('open', open)
  nav.classList.toggle('leaving', exit)
  nav.inert = exit
  if (exit) {
    const motion = nav.getAnimations().find(a => a.animationName === 'menu-hide')
    const finish = () => {
      if (nav.classList.contains('open')) return
      nav.classList.remove('leaving')
      nav.inert = false
    }
    if (motion) motion.finished.then(finish, finish)
    else finish()
  }
  if (open) nav.querySelector('a')?.focus({ preventScroll: true })
  else if (restoreFocus) menuButton.focus({ preventScroll: true })
  menuButton.setAttribute('aria-expanded', String(open))
  menuButton.setAttribute('aria-label', open ? '关闭菜单' : '打开菜单')
}
setMenu(false)
menuButton.addEventListener('click', () => setMenu(!nav.classList.contains('open')))
document.addEventListener('click', event => {
  if (nav.classList.contains('open') && !menuButton.contains(event.target)) setMenu(false)
})
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && nav.classList.contains('open')) { setMenu(false); menuButton.focus() }
})
matchMedia('(max-width: 800px)').addEventListener('change', () => setMenu(false))
$('#forgot-button').addEventListener('click', async () => {
  if (!configured) return message('账号服务尚未完成配置，请联系管理员。', true)
  if (!email.value.trim()) return message('请先填写邮箱地址。', true)
  const { error } = await supabase.auth.resetPasswordForEmail(email.value.trim(), { redirectTo: location.href.split('#')[0] })
  message(error ? userFacingError(error, '密码重置邮件发送失败，请检查邮箱后重试。') : '密码重置链接已发送，请查收邮箱。', Boolean(error))
})
form.addEventListener('submit', async event => {
  event.preventDefault(); if (busy) return
  if (!configured) return message('账号服务尚未完成配置，请联系管理员。', true)
  busy = true; $('#auth-submit').disabled = true; message('正在处理…')
  try {
    const address = email.value.trim(), secret = password.value
    if (mode === 'signup') {
      const signupPassword = `${crypto.randomUUID()}-SheetMind!`
      const { data, error } = await supabase.auth.signUp({ email: address, password: signupPassword, options: { data: { sheetmind_password_pending: true } } })
      if (error) {
        if (isAlreadyRegisteredError(error)) throw new Error('该帐户已被注册，请直接登录。')
        throw error
      }
      if (data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) throw new Error('该帐户已被注册，请直接登录。')
      pendingEmail = address
      localStorage.setItem('sheetmind.pending-signup-email', address)
      pendingSignupPassword = signupPassword
      password.value = ''; authMode('verify'); message('验证邮件已发送，请填写邮件中的验证码或点击邮件中的验证链接。')
    } else if (mode === 'verify') {
      if (secret !== passwordConfirm.value) throw new Error('两次输入的密码不一致，请重新输入。')
      let verifiedUser = currentUser
      if (!linkVerification) {
        verifyingWithOtp = true
        const { data, error } = await supabase.auth.verifyOtp({ email: pendingEmail || address, token: $('#auth-otp').value.trim(), type: 'signup' })
        verifyingWithOtp = false
        if (error) throw error
        verifiedUser = data.user
      }
      const updated = await supabase.auth.updateUser({ password: secret, data: { sheetmind_password_pending: false } })
      if (updated.error) throw updated.error
      currentUser = updated.data?.user || verifiedUser; password.value = ''; passwordConfirm.value = ''; pendingSignupPassword = ''; localStorage.removeItem('sheetmind.pending-signup-email'); await refreshAccount(); dialog.close(); $('#account-dialog').showModal()
    } else if (mode === 'reset') {
      const { error } = await supabase.auth.updateUser({ password: secret })
      if (error) throw error
      password.value = ''; passwordRecovery = false; authMode('login'); message('密码已更新，请使用新密码登录。')
    } else {
      const { data, error } = await supabase.auth.signInWithPassword({ email: address, password: secret })
      if (error) throw error
      currentUser = data.user
      if (!data.user.email_confirmed_at) { pendingEmail = address; authMode('verify'); message('请先验证邮箱。') }
      else { password.value = ''; await refreshAccount(); dialog.close(); $('#account-dialog').showModal() }
    }
  } catch (error) { message(userFacingError(error, '操作未完成，请检查邮箱、密码或验证码后重试。'), true) }
  finally { busy = false; $('#auth-submit').disabled = false }
})
$('#account-logout').addEventListener('click', async () => {
  const { error } = await supabase?.auth.signOut() || { error: null }
  if (error) { renderAccountError(`退出失败，${userFacingError(error, '请稍后重试。')}`); return }
  currentUser = null; renderHeaderAccount(); closeDialogWithMotion($('#account-dialog'))
})
async function callFunction(name, body) {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session?.access_token) throw new Error('登录状态已过期，请重新登录。')
  const response = await fetch(functionUrl(name), { method:'POST', headers:{'Content-Type':'application/json', Authorization:`Bearer ${session.access_token}`, apikey:import.meta.env.VITE_SUPABASE_ANON_KEY}, body:JSON.stringify(body || {}) })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(result.error || `请求失败（${response.status}）`)
  return result
}
async function refreshAccount() {
  const { data: { user } } = await supabase.auth.getUser(); if (!user) return
  currentUser = user; renderHeaderAccount(); $('#account-email').textContent = user.email
  const status = await callFunction('account-status')
  renderAccountStatus(status)
}
function openPasswordRecovery() {
  passwordRecovery = true
  if ($('#account-dialog').open) $('#account-dialog').close()
  authMode('reset')
  if (!dialog.open) dialog.showModal()
}
supabase?.auth.onAuthStateChange((event, session) => {
  currentUser = session?.user || null
  renderHeaderAccount()
  if (event === 'PASSWORD_RECOVERY') openPasswordRecovery()
  else if (event === 'SIGNED_IN' && !verifyingWithOtp && session?.user?.user_metadata?.sheetmind_password_pending) openPasswordSetup()
})
$('#open-admin').addEventListener('click', async () => { $('#account-dialog').close(); $('#admin-dialog').showModal(); await loadUsers().catch(() => {}) })
$('#admin-refresh').addEventListener('click', () => { loadUsers().catch(() => {}) })
$('#admin-search').addEventListener('input', event => {
  // Keep the search field in place as a centered dialog loses rows.
  const shell = $('.admin-shell')
  if (!event.target.value.trim()) shell.style.removeProperty('--search-height')
  else if (!shell.style.getPropertyValue('--search-height')) shell.style.setProperty('--search-height', `${shell.offsetHeight}px`)
  $('.admin-table-wrap').scrollTop = 0
  renderUsers()
})

const deleteDialog = $('#delete-account-dialog')
deleteDialog.addEventListener('submit', event => {
  event.preventDefault()
  // A second click during the exit animation must not change the first choice.
  if (!deleteDialog.open || deleteDialog.classList.contains('is-closing')) return
  deleteDialog.returnValue = event.submitter?.value === 'delete' ? 'delete' : 'cancel'
  closeDialogWithMotion(deleteDialog)
})
function confirmAccountDeletion(user) {
  if (deleteDialog.open) return false
  $('#delete-account-email').textContent = user.email
  deleteDialog.returnValue = 'cancel'
  return new Promise(resolve => {
    deleteDialog.addEventListener('close', () => resolve(deleteDialog.returnValue === 'delete'), { once: true })
    deleteDialog.showModal()
  })
}

$('#admin-rows').addEventListener('click', async event => {
  const button = event.target.closest('[data-action]'); if (!button) return
  const user = profiles.find(item => item.id === button.dataset.id); if (!user) return
  if (button.disabled || $('#admin-rows').dataset.busy === 'true') return
  if (button.dataset.action === 'save') {
    const input = $(`[data-expiry="${CSS.escape(user.id)}"]`)
    if (!input.value || !Number.isFinite(new Date(input.value).getTime()) || new Date(input.value).getTime() <= Date.now()) {
      setAdminMessage('请选择未来的使用截止时间后保存。', true)
      input?.focus()
      return
    }
    const expires = new Date(input.value).toISOString()
    await adminAction({ action:'set_expiry', user_id:user.id, expires_at:expires })
  } else if (button.dataset.action === 'revoke') {
    if (!user.expires_at) {
      setAdminMessage('该账号当前没有有效使用期限，无需重复撤销。')
      return
    }
    await adminAction({ action:'set_expiry', user_id:user.id, expires_at:null })
  } else if (button.dataset.action === 'toggle') await adminAction({ action:user.active ? 'suspend' : 'activate', user_id:user.id })
  else if (button.dataset.action === 'delete') {
    if (!await confirmAccountDeletion(user)) return
    await adminAction({ action:'delete', user_id:user.id })
  }
})
function setAdminMessage(text, error = false) {
  const status = $('#admin-message')
  status.textContent = text
  status.classList.toggle('error', error)
}
function actionProgressText(payload) {
  if (payload.action === 'delete') return '正在删除账号…'
  if (payload.action === 'set_expiry' && payload.expires_at === null) return '正在撤销授权…'
  if (payload.action === 'set_expiry') return '正在保存使用期限…'
  return payload.action === 'suspend' ? '正在暂停账号…' : '正在恢复账号…'
}
async function adminAction(payload) {
  const rows = $('#admin-rows')
  rows.dataset.busy = 'true'
  rows.setAttribute('aria-busy', 'true')
  rows.querySelectorAll('button').forEach(button => { button.disabled = true })
  setAdminMessage(actionProgressText(payload))
  let changed = false
  try {
    await callFunction('admin-users', payload)
    changed = true
    if (payload.action === 'delete') { profiles = profiles.filter(user => user.id !== payload.user_id); renderUsers() }
    await loadUsers()
    setAdminMessage(payload.action === 'delete' ? '账号已删除。' : payload.action === 'set_expiry' ? payload.expires_at ? '使用期限已保存，启用中的账号已获得使用权限。' : '已撤销授权，该用户需重新设置使用期限。' : '账号状态已保存。恢复账号后仍须具备有效的使用期限。')
  } catch (error) {
    const fallback = changed ? '账号操作已完成，但账号列表刷新失败，请点击“刷新列表”重试。' : '账号操作未完成，请稍后重试。'
    const detail = userFacingError(error, fallback)
    setAdminMessage(changed ? `操作已完成，但列表刷新失败。${detail}` : detail, true)
  } finally {
    delete rows.dataset.busy
    rows.removeAttribute('aria-busy')
    renderUsers()
  }
}
async function loadUsers() {
  const status = $('#admin-message')
  setAdminMessage('正在读取账号…')
  try {
    const loaded = []
    let offset = 0
    do {
      const result = await callFunction('admin-users', { action: 'list', offset })
      loaded.push(...(result.users || []))
      const next = result.next_offset
      if (next == null) break
      if (!Number.isSafeInteger(next) || next <= offset) throw new Error('账号分页响应无效。')
      offset = next
    } while (true)
    profiles = loaded
    status.textContent = ''
    status.classList.remove('error')
    renderUsers()
    return true
  } catch (error) {
    status.textContent = userFacingError(error, '账号列表读取失败，请稍后重试。')
    status.classList.add('error')
    $('#admin-count').textContent = ''
    $('#admin-rows').innerHTML = '<tr><td class="admin-empty" colspan="4">没有可显示的数据。</td></tr>'
    throw error
  }
}
function accountBadge(user) {
  if (!user.active) return ['suspended', '已暂停']
  if (user.is_admin) return ['admin', '管理员']
  if (!user.expires_at) return ['pending', '待管理员授权']
  if (new Date(user.expires_at).getTime() <= Date.now()) return ['expired', '已到期']
  return ['active', '已授权']
}
function adminRow(user) {
  const id = escapeHtml(user.id), email = escapeHtml(user.email)
  const created = escapeHtml(new Date(user.created_at).toLocaleDateString('zh-CN'))
  const [state, label] = accountBadge(user)
  const expiry = user.expires_at ? escapeHtml(toLocalInput(user.expires_at)) : ''
  const period = user.is_admin
    ? `<span class="admin-readonly">${expiry.replace('T', ' ') || '无需设置'}</span>`
    : `<label class="admin-period"><span>使用期限（本地时间）</span>
        <input class="admin-expiry" type="datetime-local" data-expiry="${id}" value="${expiry}" aria-label="${email} 使用期限">
      </label>`
  const actions = user.is_admin
    ? `<span class="admin-protected">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6Z"/><path d="m8.5 12 2.5 2.5 4.5-5"/></svg>
        管理员账号受保护
      </span>`
    : `<div class="admin-row-actions" role="group" aria-label="${email} 的账号操作">
        <button type="button" data-action="save" data-id="${id}">保存期限</button>
        <button type="button" data-action="toggle" data-id="${id}">${user.active ? '暂停' : '恢复'}</button>
        <button type="button" data-action="revoke" data-id="${id}" aria-label="${email} 撤销授权" title="${user.expires_at ? '清除当前使用期限' : '该账号当前没有有效使用期限'}">${user.expires_at ? '撤销授权' : '已撤销'}</button>
        <button type="button" class="admin-danger" data-action="delete" data-id="${id}">删除</button>
      </div>`
  return `<tr class="admin-record">
    <td class="admin-info"><strong dir="auto">${email}</strong><span>创建于 ${created}</span></td>
    <td class="admin-state"><span class="admin-badge" data-state="${state}">${label}</span></td>
    <td class="admin-validity${user.is_admin && !expiry ? ' admin-no-period' : ''}">${period}</td>
    <td class="admin-controls">${actions}</td>
  </tr>`
}
function renderUsers() {
  const query = $('#admin-search').value.trim().toLowerCase()
  const users = profiles.filter(user => user.email.toLowerCase().includes(query))
  $('#admin-count').textContent = query ? `匹配 ${users.length} / ${profiles.length}` : `共 ${profiles.length} 个账号`
  $('#admin-rows').innerHTML = users.length ? users.map(adminRow).join('')
    : `<tr><td class="admin-empty" colspan="4">${query ? '没有匹配的账号。请尝试其他邮箱。' : '暂无账号。'}</td></tr>`
}
function toLocalInput(value) { const date = new Date(value); date.setMinutes(date.getMinutes()-date.getTimezoneOffset()); return date.toISOString().slice(0,16) }
function escapeHtml(value) { return String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char])) }
;(async () => {
  const { data: { session } } = configured ? await supabase.auth.getSession() : { data:{session:null} }
  if (!session?.user) return
  currentUser = session.user
  if (passwordRecovery || new URLSearchParams(location.hash.slice(1)).get('type') === 'recovery') { openPasswordRecovery(); return }
  if (session.user.user_metadata?.sheetmind_password_pending) { openPasswordSetup(); return }
  try {
    await refreshAccount()
    renderHeaderAccount()
  } catch {
    renderAccountError()
    renderHeaderAccount()
  }
})()
