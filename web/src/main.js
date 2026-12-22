import { bindProductFilm, bindProductTutorials } from './product-film.js'
import { bindReleases } from './releases.js'
import './style.css'
import './demo.css'
import './redesign.css'
import './product-film.css'
import './tutorials.css'
import './account.css'
import './admin.css'
import { bindHealth } from './health.js'
import './password.css'
import { bindAdminPasswordDialog, passwordProblem } from './password.js'
import { renderAccountStatus, renderAccountError } from './account-view.js'
import './design-motion.js'
import './demo.js'
import { closeDialogWithMotion } from './liquid-motion.js'
import { configured, supabase, functionUrl, recoveryLink, createRecoveryAuth } from './supabase.js'
bindProductFilm()
bindProductTutorials()

const $ = (selector) => document.querySelector(selector)

const SERVICE_MESSAGES = {
  invalid_login_credentials: '邮箱或密码不正确，请检查后重试。',
  'invalid login credentials': '邮箱或密码不正确，请检查后重试。',
  invalid_credentials: '邮箱或密码不正确，请检查后重试。',
  user_already_exists: '该邮箱已注册，请直接登录或使用其他邮箱。',
  'user already registered': '该邮箱已注册，请直接登录或使用其他邮箱。',
  otp_expired: '验证码已过期或不正确，请重新获取后再试。',
  'token has expired or is invalid': '验证码已过期或不正确，请重新获取后再试。',
  email_not_confirmed: '请先完成邮箱验证，再登录。',
  'email rate limit exceeded': '邮件发送过于频繁，请稍后再试。',
  over_request_rate_limit: '操作过于频繁，请稍后再试。',
  over_email_send_rate_limit: '邮件发送过于频繁，请稍后再试。',
  email_rate_limit_exceeded: '邮件发送过于频繁，请稍后再试。',
  too_many_requests: '操作过于频繁，请稍后再试。',
  invalid_email: '邮箱地址格式不正确，请检查后重试。',
  weak_password: '密码强度不足，请使用至少 8 位字符。',
  same_password: '新密码不能与旧密码相同，请更换后再试。',
  method_not_allowed: '请求方式不支持，请稍后重试。',
  not_authenticated: '登录状态已过期，请重新登录。',
  entitlement_signing_not_configured: '账号服务暂未完成配置，请联系管理员。',
  account_lookup_failed: '账号信息读取失败，请稍后重试。',
  account_not_found: '账号不存在，请刷新后重试。',
  admin_required: '当前账号没有管理员权限。',
  invalid_request: '请求参数有误，请刷新后重试。',
  account_protected: '管理员账号受保护，不能执行此操作。',
  self_protection: '当前管理员账号不能修改。',
  password_reset_failed: '重置密码失败，请稍后重试。',
  invalid_password: '新密码至少需要 8 个字符，且不超过 72 字节。',
  account_changed: '账号信息已变更，请刷新列表后再试。',
  account_delete_failed: '账号删除失败，请稍后重试。',
  invalid_expiry: '使用期限无效，请选择未来的时间。',
  account_update_failed: '保存账号信息失败，请稍后重试。',
  internal_error: '服务暂时不可用，请稍后重试。',
  invalid_account_expiry: '账号使用期限数据无效，请联系管理员。'
}

function localizeMessage(error, fallback = '操作未完成，请稍后重试。') {
  const raw = String(error?.message ?? error ?? '').trim()
  const code = String(error?.code ?? '').trim().toLowerCase()
  const candidates = [code, raw.toLowerCase()]
  for (const candidate of candidates) {
    if (SERVICE_MESSAGES[candidate]) return SERVICE_MESSAGES[candidate]
  }
  const matched = Object.entries(SERVICE_MESSAGES).find(([key]) => raw.toLowerCase().includes(key))
  if (matched) return matched[1]
  if (/[\u3400-\u9fff]/.test(raw) && !/[A-Za-z]{2,}/.test(raw)) return raw
  return fallback
}

const dialog = $('#auth-dialog'), form = $('#auth-form'), email = $('#auth-email'), password = $('#auth-password'), passwordConfirm = $('#auth-password-confirm'), passwordWrap = $('#password-wrap'), confirmPasswordWrap = $('#confirm-password-wrap')
let mode = 'login', pendingEmail = '', busy = false, currentUser = null, profiles = [], linkVerification = false, verifyingWithOtp = false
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
const otp = $('#auth-otp'), resend = $('#resend-code'), forgot = $('#forgot-button')
let recoveryAuth = null, recoveryAddress = '', resendAfter = 0, countdown
function discardRecovery() {
  const auth = recoveryAuth
  recoveryAuth = null
  // Dropping the isolated in-memory client also removes access if logout is offline.
  if (auth) auth.signOut({ scope: 'local' }).finally(() => auth.dispose()).catch(() => {})
}
function updateCountdown() {
  clearTimeout(countdown)
  if (mode !== 'recover') return
  const seconds = Math.max(0, Math.ceil((resendAfter - Date.now()) / 1000))
  resend.disabled = busy || seconds > 0
  resend.textContent = seconds ? `${seconds} 秒后重发` : '重新发送'
  if (seconds) countdown = setTimeout(updateCountdown, 1000)
}
function authMode(next, link = false) {
  mode = next
  linkVerification = next === 'verify' && link
  const recovering = ['forgot', 'recover', 'reset'].includes(next)
  const needsOtp = next === 'recover' || (next === 'verify' && !linkVerification)
  const needsPassword = ['login', 'verify', 'reset'].includes(next)
  const needsConfirm = next === 'verify' || next === 'reset'
  if (next !== 'reset') discardRecovery()
  dialog.dataset.mode = next
  $('.auth-tabs').hidden = recovering
  document.querySelectorAll('.auth-tab').forEach(button => button.classList.toggle('active', button.dataset.authMode === (next === 'verify' ? 'signup' : next)))
  forgot.hidden = !recovering && next !== 'login'
  forgot.textContent = recovering ? '返回登录' : '忘记密码？'
  $('#change-email').hidden = next !== 'recover'
  email.disabled = next === 'recover' || next === 'reset' || next === 'verify'
  if (next === 'reset' || next === 'recover') email.value = recoveryAddress
  if (next === 'verify') email.value = pendingEmail
  otp.value = password.value = passwordConfirm.value = ''
  otp.required = needsOtp
  otp.disabled = $('#otp-wrap').hidden = !needsOtp
  otp.placeholder = next === 'recover' ? '6 位验证码' : '输入邮件中的验证码'
  otp.maxLength = next === 'recover' ? 6 : 8
  $('#otp-hint').textContent = next === 'recover' ? '请使用最新邮件中的验证码，也可点击邮件中的重置链接。' : '邮件提供验证链接时，也可直接点击链接完成邮箱验证。'
  resend.hidden = next !== 'recover'
  updateCountdown()
  password.disabled = passwordWrap.hidden = !needsPassword
  password.required = needsPassword
  passwordConfirm.disabled = confirmPasswordWrap.hidden = !needsConfirm
  passwordConfirm.required = needsConfirm
  password.autocomplete = next === 'login' ? 'current-password' : 'new-password'
  $('label[for="auth-password"]').textContent = next === 'reset' ? '新密码' : '密码'
  const [title, subtitle, action] = {
    login: ['欢迎回来。', '登录后，在你的表格旁继续工作。', '登录'],
    signup: ['创建你的账号。', '先填写邮箱，我们会发送邮箱验证码。', '发送邮箱验证码'],
    verify: ['设置你的登录密码。', linkVerification ? '邮箱已验证，请设置登录密码。' : '请填写邮件中的验证码并设置登录密码。', '验证并完成注册'],
    forgot: ['找回密码', '请输入注册时使用的邮箱，我们会发送一封验证邮件。', '发送验证码'],
    recover: ['验证邮箱', '如果该邮箱已注册，请查收邮件并输入六位验证码。', '验证并继续'],
    reset: ['设置新密码', '邮箱已验证。保存后，请使用新密码登录。', '保存新密码'],
  }[next]
  $('#auth-title').textContent = title
  $('#auth-subtitle').textContent = subtitle
  $('#auth-submit').innerHTML = `${action} <span>↗</span>`
  resetPasswordVisibility()
  message('')
  if (dialog.open) (needsOtp ? otp : email.disabled ? password : email).focus()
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
forgot.addEventListener('click', () => {
  if (busy) return
  if (mode !== 'login') return authMode('login')
  const resume = recoveryAddress && email.value.trim() === recoveryAddress && Date.now() < resendAfter
  authMode(resume ? 'recover' : 'forgot')
})
$('#change-email').addEventListener('click', () => { if (!busy) authMode('forgot') })
resend.addEventListener('click', () => { if (!busy && Date.now() >= resendAfter) submitAuth(true) })
dialog.addEventListener('cancel', event => {
  if (busy) { event.preventDefault(); event.stopImmediatePropagation() }
}, true)
dialog.addEventListener('close', () => {
  clearTimeout(countdown)
  discardRecovery()
  otp.value = password.value = passwordConfirm.value = ''
  resetPasswordVisibility()
})
async function sendRecoveryCode(address) {
  if (address !== recoveryAddress || Date.now() >= resendAfter) {
    const { error } = await supabase.auth.resetPasswordForEmail(address, { redirectTo: location.origin + location.pathname })
    // Do not disclose whether an address is registered.
    if (error && error.code !== 'user_not_found') throw error
    recoveryAddress = address
    resendAfter = Date.now() + 60000
  }
  authMode('recover')
}
form.noValidate = true
form.addEventListener('submit', event => { event.preventDefault(); submitAuth(false) })
async function submitAuth(resending) {
  if (busy) return
  if (!configured) return message('账号服务尚未完成配置，请联系管理员。', true)
  const address = email.value.trim(), secret = password.value
  if (!email.disabled && !address) return message('请填写邮箱地址。', true)
  if (!email.disabled && !email.validity.valid) return message('邮箱地址格式不正确，请检查后重试。', true)
  if (password.required && !secret) return message('请填写密码。', true)
  if (mode === 'login' && secret.length < 8) return message('密码至少需要 8 位字符。', true)
  if (passwordConfirm.required) {
    const problem = passwordProblem(secret, passwordConfirm.value)
    if (problem) return message(problem, true)
  }
  if (!resending && otp.required && !otp.value.trim()) return message('请输入邮件中的验证码。', true)
  if (mode === 'recover' && !resending && !/^\d{6}$/.test(otp.value.trim())) return message('请输入六位数字验证码。', true)
  const controls = dialog.querySelectorAll('button')
  busy = true
  controls.forEach(button => { button.disabled = true })
  otp.readOnly = email.readOnly = true
  message('正在处理…')
  try {
    if (mode === 'forgot' || resending) {
      await sendRecoveryCode(resending ? recoveryAddress : address)
    } else if (mode === 'recover') {
      recoveryAuth ??= createRecoveryAuth()
      const { data, error } = await recoveryAuth.verifyOtp({ email: recoveryAddress, token: otp.value.trim(), type: 'recovery' })
      if (error) throw error
      if (!data.session || data.user?.email?.toLowerCase() !== recoveryAddress.toLowerCase()) {
        discardRecovery()
        throw new Error('邮箱验证失败，请重新获取验证码。')
      }
      resendAfter = 0
      authMode('reset')
    } else if (mode === 'signup') {
      const signupPassword = `${crypto.randomUUID()}-SheetMind!`
      const { data, error } = await supabase.auth.signUp({ email: address, password: signupPassword, options: { data: { sheetmind_password_pending: true } } })
      if (error) {
        if (isAlreadyRegisteredError(error)) throw new Error('该帐户已被注册，请直接登录。')
        throw error
      }
      if (data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) throw new Error('该帐户已被注册，请直接登录。')
      pendingEmail = address
      localStorage.setItem('sheetmind.pending-signup-email', address)
      password.value = ''; authMode('verify'); message('验证邮件已发送，请填写邮件中的验证码或点击邮件中的验证链接。')
    } else if (mode === 'verify') {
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
      currentUser = updated.data?.user || verifiedUser; password.value = ''; passwordConfirm.value = ''; localStorage.removeItem('sheetmind.pending-signup-email'); await refreshAccount(); dialog.close(); $('#account-dialog').showModal()
    } else if (mode === 'reset') {
      if (!recoveryAuth) throw new Error('请重新验证邮箱。')
      const { error } = await recoveryAuth.updateUser({ password: secret })
      if (error) throw error
      authMode('login'); message('密码已更新，请使用新密码登录。')
    } else {
      const { data, error } = await supabase.auth.signInWithPassword({ email: address, password: secret })
      if (error) throw error
      currentUser = data.user
      if (!data.user.email_confirmed_at) { pendingEmail = address; authMode('verify'); message('请先验证邮箱。') }
      else { password.value = ''; await refreshAccount(); dialog.close(); $('#account-dialog').showModal() }
    }
  } catch (error) {
    if (mode === 'reset' && (error?.status === 401 || ['session_not_found', 'refresh_token_not_found'].includes(error?.code))) {
      authMode('forgot')
      message('验证已失效，请重新获取验证码。', true)
    } else message(localizeMessage(error, '操作未完成，请检查邮箱、密码或验证码后重试。'), true)
  }
  finally {
    busy = false
    verifyingWithOtp = false
    otp.readOnly = email.readOnly = false
    controls.forEach(button => { button.disabled = false })
    updateCountdown()
  }
}
$('#account-logout').addEventListener('click', async () => {
  const { error } = await supabase?.auth.signOut() || { error: null }
  if (error) { renderAccountError(`退出失败，${localizeMessage(error, '请稍后重试。')}`); return }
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
async function refreshAccount({ claimSession = false } = {}) {
  const { data: { user } } = await supabase.auth.getUser(); if (!user) return
  currentUser = user; renderHeaderAccount(); $('#account-email').textContent = user.email
  const status = await callFunction('account-status', claimSession ? { claim_session: true } : {})
  renderAccountStatus(status)
}
supabase?.auth.onAuthStateChange((event, session) => {
  currentUser = session?.user || null
  renderHeaderAccount()
  if (event === 'SIGNED_IN' && !recoveryAuth && !verifyingWithOtp && session?.user?.user_metadata?.sheetmind_password_pending) openPasswordSetup()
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

const openAdminPassword = bindAdminPasswordDialog(callFunction, localizeMessage, setAdminMessage)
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
  if (button.dataset.action === 'password') return openAdminPassword(user)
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
    const detail = localizeMessage(error, fallback)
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
    status.textContent = localizeMessage(error, '账号列表读取失败，请稍后刷新。')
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
        <button type="button" data-action="password" data-id="${id}" aria-label="为 ${email} 重置密码">重置密码</button>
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
  if (configured && recoveryLink) {
    const auth = createRecoveryAuth(true)
    const { data: { session } } = await auth.getSession()
    if (session?.user?.email) {
      recoveryAddress = session.user.email
      recoveryAuth = auth
      openAuth('reset')
    } else {
      await auth.dispose()
      openAuth('forgot')
      message('重置链接已失效，请重新获取验证码。', true)
    }
    return
  }
  const { data: { session } } = configured ? await supabase.auth.getSession() : { data:{session:null} }
  if (!session?.user) return
  currentUser = session.user
  if (session.user.user_metadata?.sheetmind_password_pending) { openPasswordSetup(); return }
  try {
    await refreshAccount()
    renderHeaderAccount()
  } catch {
    renderAccountError()
    renderHeaderAccount()
  }
})()

bindReleases(callFunction,()=>profiles)
bindHealth(callFunction)
