import './health.css'
const fmt = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23' })
const sources = {schedule:'定时', push:'部署', workflow_dispatch:'工作流',manual:'手动'}
const time = value => value ? fmt.format(new Date(value)) : '—'
function nextCheck(now) {
  const slot = 6 * 3600000, offset = (4 * 60 + 17) * 60000
  return (Math.floor((now-offset)/slot)+1)*slot+offset
}
export function bindHealth(call) {
  const launch = document.createElement('button')
  launch.type = 'button'; launch.id = 'open-health'; launch.textContent = '系统监控'
  document.querySelector('#open-releases').after(launch)
  const panel = document.createElement('dialog')
  panel.id = 'health-dialog'; panel.setAttribute('aria-labelledby','health-title')
  panel.innerHTML = `<header><h2 id="health-title" tabindex="-1">系统监控</h2><button type="button" data-close>关闭</button></header>
    <p role="status" aria-live="polite"></p>
    <section hidden><div class="health-summary"><strong></strong><span></span></div>
    <dl></dl><h3>检查记录 <small>北京时间 · 近 30 天（手动最多显示 100 条）</small></h3>
    <div class="health-history" tabindex="0" aria-label="检查历史"><table><thead><tr><th>时间</th><th>来源</th><th>结果</th><th>耗时</th></tr></thead><tbody></tbody></table></div></section>
    <p>每 6 小时检查一次。成功率仅统计已记录的定时检查尝试；数据库离线时可能缺少记录，请同时核对 GitHub Actions 故障通知。</p>
    <footer><button type="button" data-refresh>刷新状态</button><button type="button" data-check>立即检查</button></footer>`
  document.body.append(panel)
  const $ = selector => panel.querySelector(selector)
  const status = $('[role=status]')
  function cell(parent, tag, text) {
    const el = document.createElement(tag); el.textContent = text; parent.append(el); return el
  }
  function render(checks) {
    const now = Date.now(), last = checks[0], scheduled = checks.filter(c => c.source === 'schedule')
    const recent = scheduled[0]
    // Manual checks must not reset the timeout, even before the first scheduled run.
    const baseline = recent ?? checks.at(-1)
    const stale = !!baseline && now - Date.parse(baseline.checked_at) > 7 * 3600000
    const success = scheduled.filter(c=>c.ok).length
    const failed = scheduled.findIndex(c=>!c.ok)
    const attention = !last?.ok || stale || !recent?.ok
    $('.health-summary').classList.toggle('attention', attention)
    $('.health-summary strong').textContent = !last ? '等待首次检查' : !last.ok ? '最近检查异常' : stale ? '定时检查已超时' : !recent ? '等待首次定时检查' : !recent.ok ? '上次定时检查异常' : '检查正常'
    $('.health-summary span').textContent = last ? `最近${sources[last.source]}检查 · ${time(last.checked_at)}` : '暂无记录'
    const state = key => last ? last[key] ? '正常' : '异常' : '—'
    const metrics = [ ['账号表 / 会话表',`${state('profiles_ok')} / ${state('sessions_ok')}`], ['正式版查询',last?.stable_version ? `v${last.stable_version}` : state('releases_ok')],
      ['数据库请求耗时',last ? `${last.duration_ms} ms` : '—'], ['上次定时检查',time(recent?.checked_at)], ['下次计划（北京）',time(nextCheck(now))],
      ['连续定时成功',`${failed < 0 ? scheduled.length : failed} 次`], ['定时检查成功率',recent ? `${(100*success/scheduled.length).toFixed(1)}% · ${success}/${scheduled.length}` : '暂无样本'] ]
    $('dl').replaceChildren(); $('tbody').replaceChildren()
    for (const [name,value] of metrics) { const item=cell($('dl'),'div','');cell(item,'dt',name);cell(item,'dd',value) }
    for (const record of checks) {
      const row = cell($('tbody'),'tr','')
      for (const value of [time(record.checked_at),sources[record.source],record.ok?'正常':'异常',`${record.duration_ms} ms`]) cell(row,'td',value)
      if (!record.ok) row.className='attention'
    }
    $('section').hidden = false
  }
  let requestId = 0
  async function load(run) {
    const id = ++requestId
    $('section').hidden = true
    status.textContent = run ? '正在检查…' : '正在读取记录…'
    $('[data-check]').disabled = $('[data-refresh]').disabled = true
    try {
      if (run) await call('system-health',{action:'check'})
      const { checks } = await call('system-health',{action:'history'})
      if (id !== requestId) return
      render(checks); status.textContent = ''
    } catch {
      if (id === requestId) { $('section').hidden=true; status.textContent = '暂时无法确认系统状态。请检查网络、管理员权限和云端服务。' }
    } finally {
      if (id === requestId) $('[data-check]').disabled = $('[data-refresh]').disabled = false
    }
  }
  launch.onclick = () => { panel.showModal(); $('h2').focus(); load(false) }
  $('[data-close]').onclick = () => panel.close()
  panel.onclose = () => { ++requestId; $('section').hidden=true; $('tbody').replaceChildren(); $('dl').replaceChildren() }
  $('[data-refresh]').onclick = () => load(false)
  $('[data-check]').onclick = () => load(true)
}
