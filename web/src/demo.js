// All examples run locally. Only the fixed workbook below is rendered as HTML.
const data = [
  ['华东', 1284600, 18.6, 91],
  ['华南', 968200, 12.3, 78],
  ['华北', 756800, 6.8, 64],
  ['西南', 542100, 22.1, 96],
  ['东北', 386400, null, 49]
]
const $ = selector => document.querySelector(selector)
const all = selector => [...document.querySelectorAll(selector)]
const money = number => '¥' + number.toLocaleString('en-US')
const metric = (row, col) => row[col] == null ? '—' : col === 1 ? money(row[col]) : (col === 2 ? '+' : '') + row[col] + '%'
const sum = rows => rows.reduce((total, row) => total + row[1], 0)
const names = ['', '销售额', '环比增长率', '目标完成率']
const sales = $('.sales tbody')
const input = $('#question')
const answer = $('#answer')
const phase = $('#phase')
const suggestions = all('.suggestions button')
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)')

sales.innerHTML = data.map((row, i) =>   '<tr><td>' + (i + 2) + '</td><th scope="row"><button aria-label="查看' + row[0] + '销售表现">' + row[0] + '</button></th>' +
  '<td>' + metric(row, 1) + '</td><td>' + metric(row, 2) + '</td><td>' + metric(row, 3) +
  '<i style="--amount:' + row[3] + '%"></i></td></tr>'
).join('')

function analyze(question) {
  const regions = data.filter(row => question.includes(row[0]))
  const rows = regions.length ? regions : data
  const col = /增长|增速|环比|涨幅|增幅/.test(question) ? 2 : /目标|完成|达标/.test(question) ? 3 : 1
  const available = rows.filter(row => row[col] != null)
  const low = /最低|最慢|最少|最差|最远|倒数|垫底|落后/.test(question)
  const ordered = [...available].sort((a, b) => low ? a[col] - b[col] : b[col] - a[col])
  const first = ordered[0]
  const result = (text, highlight = rows, column = col) => ({ text, highlight, column })
  if (/原因|为什么|预测|利润|去年|上季|同比|成本|订单/.test(question)) {
    return result('这张表只有本季销售额、环比增长和目标完成率。可以试试问「哪个区域销售额最高？」', [], 0)
  }
  if (regions.length === 1) {
    const row = regions[0]
    return result(row[0] + '本季销售额 ' + money(row[1]) + '，' + (row[2] == null ? '暂无环比数据' : '环比增长 ' + row[2] + '%') + '，目标完成率 ' + row[3] + '%。', rows, 0)
  }
  if (col > 1 && /平均/.test(question)) {
    const mean = available.reduce((total, row) => total + row[col], 0) / available.length
    return result(available.length + ' 个有数据区域的平均' + names[col] + '为 ' + Number(mean.toFixed(2)) + '%。', available)
  }
  if (col === 1 && /合计|总计|总额|总销售|一共|求和|总共|平均|公式|总和/.test(question)) {
    const avg = question.includes('平均')
    const formula = regions.length ? '' : '对应公式为 =' + (avg ? 'AVERAGE' : 'SUM') + '(B2:B6)。'
    return result(rows.length + ' 个区域的' + (avg ? '平均销售额为 ' : '销售额合计 ') + money(sum(rows) / (avg ? rows.length : 1)) + '。' + formula)
  }
  if (col === 3 && /低于|不到|小于|未达|没达/.test(question)) {
    const limit = Number(question.match(/\d+(?:\.\d+)?/)?.[0] ?? 100)
    const below = rows.filter(row => row[3] < limit)
    return result((below.length ? below.map(row => row[0]).join('、') + '的' : '没有区域的') + '完成率低于 ' + limit + '%。', below)
  }
  if (!first) return result('选区暂无对应数据。', [], 0)
  if (regions.length > 1 || col !== 1 || /销售|业绩|卖得|营收/.test(question)) {
    const next = ordered[1]
    const note = next ? (low ? '倒数第二是' : '其次是') + next[0] + '（' + metric(next, col) + '）。' : ''
    return result(first[0] + '的' + names[col] + (low ? '最低' : '最高') + '，为 ' + metric(first, col) + '。' + note + (available.length < rows.length ? '东北暂无环比数据。' : ''), [first])
  }
  return result('试试输入「华东表现如何」「哪个区域增长最快」或「平均销售额」，也可以直接点击表格中的区域。', [], 0)
}

let timer, lastQuestion = suggestions[0].textContent
let started = false
function clearDemo() {
  started = true
  clearTimeout(timer)
  $('.book').removeAttribute('data-stage')
  answer.textContent = $('#spoken').textContent = ''
  all('.sales .marked').forEach(cell => cell.classList.remove('marked'))
  suggestions.forEach(button => button.setAttribute('aria-pressed', 'false'))
}
function play(question, animateInput = true) {
  clearDemo()
  lastQuestion = question
  const { text, highlight, column } = analyze(question)
  const emphasis = /(?:¥[\d,]+(?:\.\d+)?|[+-]?\d+(?:\.\d+)?%|=(?:SUM|AVERAGE)\(B2:B6\))/.exec(text)
  const book = $('.book')
  suggestions.forEach(button => button.setAttribute('aria-pressed', button.textContent === question))
  function later(fn, ms) {
    if (reduceMotion.matches) fn()
    else timer = setTimeout(fn, ms)
  }
  function type(value, write, speed, done) {
    const chars = Array.from(value)
    let count = 0
    function tick() {
      count = reduceMotion.matches ? chars.length : count + 1
      write(chars.slice(0, count).join(''))
      if (count < chars.length) later(tick, speed)
      else done()
    }
    tick()
  }
  function scan() {
    phase.textContent = '正在分析选区'
    book.dataset.stage = 'scan'
    later(() => {
      highlight.forEach(row => {
        const tr = sales.rows[data.indexOf(row)]
        if (column) tr.cells[column + 1].classList.add('marked')
        else tr.classList.add('marked')
      })
      phase.textContent = '正在回复'
      book.dataset.stage = 'reply'
      type(text, value => { answer.textContent = value }, 33, () => {
        book.dataset.stage = 'done'
        if (emphasis) {
          const strong = document.createElement('strong')
          strong.textContent = emphasis[0]
          answer.replaceChildren(text.slice(0, emphasis.index), strong, text.slice(emphasis.index + emphasis[0].length))
        }
        phase.textContent = '已完成'
        $('#spoken').textContent = text
      })
    }, 680)
  }
  if (!animateInput) input.value = question
  if (animateInput) {
    book.dataset.stage = 'typing'
    phase.textContent = '输入问题中'
    type(question, value => { input.value = value }, 84, () => later(scan, 240))
  } else scan()
}

// Do not overwrite a draft, including during IME composition or a delayed first view.
function edit() {
  clearDemo()
  phase.textContent = '等待提问'
  answer.textContent = '可询问区域表现、销售额合计、增长率或目标完成率。'
}
input.addEventListener('focus', () => { edit(); input.select() })
input.addEventListener('input', edit)
$('.ask').addEventListener('submit', event => {
  event.preventDefault()
  if (input.value.trim()) play(input.value.trim(), false)
  else { input.focus(); edit() }
})
$('#replay').onclick = () => play(lastQuestion)
suggestions.forEach(button => { button.onclick = () => play(button.textContent) })
all('.sales tbody tr').forEach((tr, i) => { tr.onclick = () => play(data[i][0] + '本季表现如何？') })
$('.hero-actions .text-link').onclick = () => input.focus({ preventScroll: true })
const observer = new IntersectionObserver(entries => {
  if (entries[0].isIntersecting) {
    observer.disconnect()
    if (!started) play(lastQuestion)
  }
}, { threshold: 0.35 })
observer.observe($('.ask'))

function switches(selector, update) {
  const buttons = all(selector + ' button')
  buttons.forEach((button, index) => {
    button.onclick = () => {
      buttons.forEach(item => item.setAttribute('aria-pressed', item === button))
      update(index, button)
    }
  })
  update(0, buttons[0])
}
switches('.tools', (_, button) => {
  all('.studio article').forEach(panel => { panel.hidden = panel.id !== button.getAttribute('aria-controls') })
})
switches('#trend .switch', index => {
  const col = index + 1
  const max = Math.max(...data.map(row => row[col]))
  $('#chart').innerHTML = data.map(row => '<div><span>' + row[0] + '</span><i><b style="width:' + (100 * row[col] / max) + '%"></b></i><strong>' + metric(row, col) + '</strong></div>').join('')
})
switches('#formula .switch', index => {
  const formulas = [['=SUM(B2:B6)', money(sum(data))], ['=AVERAGE(B2:B6)', money(sum(data) / data.length)], ['=MAX(C2:C6)', Math.max(...data.map(row => row[2])) + '%']]
  $('.calc code').textContent = formulas[index][0]
  $('.calc strong').textContent = formulas[index][1]
  $('#copy').textContent = '复制公式'
})
$('#copy').onclick = async () => {
  const formula = $('.calc code').textContent
  try {
    await navigator.clipboard.writeText(formula)
    if (formula === $('.calc code').textContent) $('#copy').textContent = '已复制 ✓'
  } catch {
    window.getSelection().selectAllChildren($('.calc code'))
    $('#copy').textContent = '请手动复制选中内容'
  }
}
switches('#research .switch', index => {
  $('.weather p').hidden = index === 1
  $('.weather table').hidden = index === 0
})
$('.changes tbody').innerHTML = data.filter(row => row[3] < 70).map(row => '<tr><td>' + row[0] + '</td><td>' + metric(row, 3) + '</td><td>需跟进</td></tr>').join('')
$('#apply').onclick = () => {
  const applied = $('.changes').classList.toggle('applied')
  $('.changes span').textContent = (applied ? '已写入' : '已撤销，待写入') + ' · E4、E6'
  $('#apply').textContent = applied ? '撤销写入' : '确认写入'
}
