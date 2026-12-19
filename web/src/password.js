// Keep policy and confirmation feedback identical across both password forms.
export function passwordProblem(value, confirmation) {
  if (!value.trim() || Array.from(value).length < 8) return '新密码至少需要 8 个字符。'
  if (new TextEncoder().encode(value).length > 72) return '新密码过长，请缩短至 72 字节以内。'
  if (value !== confirmation) return '两次输入的密码不一致，请重新输入。'
  return ''
}

export function bindAdminPasswordDialog(callFunction, userFacingError, notify) {
  const dialog = document.querySelector('#admin-password-dialog')
  const form = dialog.querySelector('form')
  const password = form.querySelector('#admin-password')
  const confirm = form.querySelector('#admin-password-confirm')
  const email = form.querySelector('#admin-password-email')
  const message = form.querySelector('#admin-password-message')
  const submit = form.querySelector('#admin-password-submit')
  let target = null

  function clearAndClose() {
    form.reset()
    target = null
    email.textContent = message.textContent = ''
    dialog.close()
  }
  form.querySelector('#admin-password-cancel').addEventListener('click', clearAndClose)
  dialog.addEventListener('cancel', event => {
    event.preventDefault()
    event.stopImmediatePropagation()
    if (!submit.disabled) clearAndClose()
  }, true)
  form.addEventListener('submit', async event => {
    event.preventDefault()
    if (!target || submit.disabled || !dialog.open) return
    message.textContent = passwordProblem(password.value, confirm.value)
    if (message.textContent) return
    const payload = { action: 'reset_password', user_id: target.id, email: target.email, password: password.value }
    for (const element of form.elements) element.disabled = true
    submit.textContent = '正在重置…'
    try {
      const result = await callFunction('admin-users', payload)
      if (result.ok !== true) throw new Error('password_reset_failed')
      notify(`已重置 ${target.email} 的登录密码。`)
      clearAndClose()
    } catch (error) {
      message.textContent = userFacingError(error, '重置密码失败，请稍后重试。')
    } finally {
      for (const element of form.elements) element.disabled = false
      submit.textContent = '确认重置'
    }
  })
  return user => {
    if (user.is_admin || dialog.open) return
    target = user
    email.textContent = user.email
    dialog.showModal()
  }
}
