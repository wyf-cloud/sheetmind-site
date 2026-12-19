const $ = selector => document.querySelector(selector)

export function renderAccountStatus(status) {
  const state = status.active ? 'active'
    : status.reason === 'pending_approval' ? 'pending'
    : status.reason === 'expired' ? 'expired' : 'suspended'
  $('#account-dialog').dataset.state = state
  $('#account-state').textContent = {
    active: '正常使用', pending: '待管理员授权', expired: '已到期', suspended: '已暂停'
  }[state]
  $('#account-role').textContent = status.is_admin ? '管理员' : '普通账号'
  $('#account-expiry').textContent = status.expires_at
    ? new Date(status.expires_at).toLocaleString('zh-CN')
    : status.is_admin ? '管理员账号' : '尚未设置，请联系管理员'
  $('#account-hint').textContent = state === 'pending' ? '请联系管理员设置使用期限，授权后即可在插件中使用。'
    : state === 'expired' ? '使用期限已到，请联系管理员续期后继续使用插件。'
    : state === 'suspended' ? '账号已暂停使用，请联系管理员了解详情。'
    : status.is_admin ? '你拥有管理权限，可管理用户账号与使用期限。'
    : '可在 Excel 或 WPS 插件中使用此账号登录。'
  $('#open-admin').hidden = !status.is_admin
}

export function renderAccountError(message = '状态暂时不可用') {
  $('#account-dialog').dataset.state = 'error'
  $('#account-state').textContent = message
  $('#account-expiry').textContent = '请稍后重试'
  $('#account-hint').textContent = '登录状态已保存，请稍后重新打开账号页面。'
  $('#open-admin').hidden = true
}
