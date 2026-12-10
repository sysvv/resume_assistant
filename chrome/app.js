import { BOSS_DELIVERY_KEY, localDay, TASK_KEY, TASK_LOG_KEY } from './task-runtime.js';
import { isFeishuWebhook, sendFeishuNotification } from './feishu.js';
import { t, getLanguage, loadLanguage, saveLanguage, translatePage } from './i18n.js';
import { bossTimings, defaults, recruiterActivityOptions, loadSettings, saveSettings, validateSettings, enabledPlatformIds, STORAGE_KEY, LEGACY_STORAGE_KEY } from './settings.js';

const $ = (selector) => document.querySelector(selector);
let settings = structuredClone(defaults);
let currentPage = 'console';
let dirty = false;
let toastTimer;

const input = (section, key, label, placeholder, options = '') => `<label class="field" for="${section}-${key}"><span>${label}</span><input id="${section}-${key}" data-section="${section}" data-key="${key}" placeholder="${placeholder}" ${options}></label>`;
const toggle = (section, key, title, description) => `<label class="toggle-row"><span><strong>${title}</strong><small>${description}</small></span><input type="checkbox" role="switch" data-section="${section}" data-key="${key}" id="${section}-${key}"><span class="switch" aria-hidden="true"></span></label>`;
const card = (number, title, description, content) => `<article class="card"><div class="card-heading"><span class="section-number">${number}</span><div><h2>${title}</h2><p>${description}</p></div></div>${content}</article>`;

function preferenceFields() {
  return `<div class="filter-url-row">
    ${input('boss', 'filterUrl', t('筛选链接'), 'https://www.zhipin.com/web/geek/jobs?…', 'type="url" spellcheck="false"')}
    <button type="button" class="filter-help-button" id="boss-filter-help-button" aria-label="${t('如何获取筛选链接')}" aria-expanded="false" aria-controls="boss-filter-help">?</button>
    <a class="filter-search-link" href="https://www.zhipin.com/web/geek/jobs?query=" target="_blank" rel="noopener noreferrer">${t('打开 BOSS 职位搜索')}</a>
  </div>
  <div id="boss-filter-help" class="filter-help" hidden>
    <ol>
      <li>${t('在 BOSS 直聘的职位搜索页设置关键词、城市和其他筛选条件。')}</li>
      <li>${t('复制浏览器地址栏里的完整链接，包含问号后的筛选参数，然后粘贴到输入框。')}</li>
    </ol>
    <img src="images/boss-filter-guide.png" alt="${t('示意图中红框标出了职位筛选栏和浏览器地址栏')}">
  </div>`;
}

function copyableExamples(examples) {
  return `<ul class="copyable-examples">
    ${examples.map(([label, example]) => `
      <li><span>${t(label)}</span><code>${t(example)}</code>
        <button type="button" data-copy-example aria-label="${t('复制示例')} · ${t(label)}">${t('复制示例')}</button>
      </li>`).join('')}
  </ul>`;
}

const recruiterActivityLabels = { today: '今日或在线', threeDays: '3日内活跃', weekRest: '近一周', month: '近一月', older: '更早', unknown: '未显示或无法识别' };

function recruiterActivityFields() {
  return `<fieldset class="weekday-fields">
    <legend class="field-label">${t('HR 活跃状态')}</legend>
    <div class="weekday-options">${recruiterActivityOptions.map(status =>
      `<label class="weekday-option"><input type="checkbox" data-section="boss" data-key="recruiterActivity" data-activity="${status}"><span>${t(recruiterActivityLabels[status])}</span></label>`).join('')}</div>
    <p class="field-hint">${t('默认勾选今日或在线、3日内活跃。只处理勾选的活跃状态。')}</p>
  </fieldset>`;
}

const timingInputScale = (section, key) =>
  section === 'boss' && Object.hasOwn(bossTimings, key) && key.endsWith('Ms') ? 1000 : 1;

function bossTimingFields() {
  const fields = Object.entries(bossTimings).map(([key, { value, min, max, label }]) => {
    const scale = timingInputScale('boss', key);
    return input('boss', key, t(label), String(value / scale),
      `type="number" min="${min / scale}" max="${max / scale}" step="1" required`);
  });
  return `<div class="divider"></div><div class="grid">${fields.slice(0, 4).join('')}</div>
    <details class="boss-timing-details"><summary>${t('高级等待设置')}</summary>
      <div class="grid">${fields.slice(4).join('')}</div>
    </details>`;
}

function frequencyFields(section) {
  return `<div class="grid">${input(section, 'perRoundMin', t('每个关键词每轮最少跳转（次）'), String(defaults.boss.perRoundMin), 'type="number" min="1" max="100000" step="1" required')}${input(section, 'perRoundMax', t('每个关键词每轮最多跳转（次）'), String(defaults.boss.perRoundMax), 'type="number" min="1" max="100000" step="1" required')}</div><p class="field-hint">${t('每轮为每个标题职位关键词独立抽取跳转次数。每次打开筛选页后，逐个点击岗位，按设置随机等待后再检查条件。点击发送后计入每日投递上限。')}</p><div class="divider"></div>${input(section, 'dailyLimit', t('每日投递上限（个）'), String(defaults.boss.dailyLimit), 'type="number" min="1" max="100000" step="1" required')}<p class="field-hint">${t('按电脑本地日期累计点击发送的次数。每天达到上限后停止发送。')}</p><p id="boss-daily-count" class="field-hint" role="status"></p><div class="divider"></div><span class="field-label">${t('随机投递间隔（秒）')}</span><div class="interval-inputs">${input(section, 'intervalMin', t('最小间隔'), '30', 'type="number" min="5" max="3600" required')}<span class="range-dash">—</span>${input(section, 'intervalMax', t('最大间隔'), '60', 'type="number" min="5" max="3600" required')}</div><p class="field-hint">${t('进入沟通页后，按此间隔随机等待，再继续处理岗位。')}</p>${bossTimingFields()}`;
}

function greetingField(section) {
  return `<label class="field"><span>${t("打招呼内容")}</span><textarea data-section="${section}" data-key="greeting" maxlength="500" rows="4" placeholder="${t('输入你希望发送给招聘方的开场白')}"></textarea></label><p class="field-hint">${t("最多 500 字。")}${section === 'boss' ? t('独立配置下留空表示不设置自定义招呼语。') : t('简洁介绍自己，表达对岗位的兴趣。')}</p>`;
}

const taskSelect = (key, label, choices) => `<label class="field" for="global-${key}"><span>${t(label)}</span><select id="global-${key}" data-section="global" data-key="${key}">${choices.map(([value, text]) => `<option value="${value}">${t(text)}</option>`).join('')}</select></label>`;

function renderPanels() {
  $('#notifications-panel').innerHTML = `
    <article class="card">
      ${toggle('notifications', 'feishuEnabled', t('飞书'), t('通过飞书群自定义机器人推送任务通知。'))}
      <div class="filter-fields">
        ${input('notifications', 'feishuWebhook', t('飞书机器人 Webhook'), '', 'type="password" autocomplete="off" maxlength="512"')}
      </div>
      <div class="notification-test-actions">
        <p class="field-hint" id="feishu-test-hint">${t('用当前填写的配置发送一条测试通知。')}</p>
        <button type="button" id="test-feishu-notification" class="button secondary notification-test-button" aria-describedby="feishu-test-hint">
          <span data-test-label>${t('测试推送')}</span><span aria-hidden="true">↗</span>
        </button>
      </div>
      <details class="feishu-setup">
        <summary>${t('如何配置飞书机器人')}</summary>
        <ol>
          <li>${t('打开接收通知的飞书群，在「群设置 → 群机器人 → 添加机器人」中选择「自定义机器人」，输入名称并创建。')}</li>
          <li>${t('在机器人安全设置中选择「自定义关键词」，添加「简历助手」，并关闭签名校验。')}</li>
          <li>${t('复制机器人的 Webhook 地址，粘贴到上方输入框，再点击「测试推送」，确认群里收到消息。')}</li>
          <li>${t('开启飞书通知并保存配置，之后新启动的任务会自动推送。')}</li>
        </ol>
        <a href="https://open.feishu.cn/document/client-docs/bot-v3/add-custom-bot?lang=zh-CN" target="_blank" rel="noopener noreferrer">${t('飞书官方配置指南')}</a>
      </details>
    </article>
    <article class="card">
      ${['企业微信', '钉钉', 'Telegram', 'Slack'].map(channel =>
        `<div class="toggle-row"><strong>${t(channel)}</strong><small>${t('即将支持')}</small></div>`).join('')}
    </article>`;

  $('#global-panel').innerHTML =
    card('01', t('循环执行'), t('设置任务的重复次数与每轮等待时间'),
      '<div class="grid">' + taskSelect('loopMode', '循环方式', [['infinite', '无限循环'], ['count', '指定次数']]) +
      '<fieldset id="loop-count-fields">' + input('global', 'loopCount', t('循环次数'), '10', 'type="number" min="1" max="100000" step="1" required') + '</fieldset></div>' +
      '<p class="field-hint">' + t('每轮访问已启用平台的职位筛选页，完成后进入轮间等待。指定次数包含第一轮。') + '</p><div class="divider"></div>' +
      '<p class="field-label">' + t('每轮完成后随机等待（秒）') + '</p><div class="grid">' +
      input('global', 'waitMinSeconds', t('最短等待（秒）'), String(defaults.global.waitMinSeconds), 'type="number" min="0" max="86400" step="1" required') +
      input('global', 'waitMaxSeconds', t('最长等待（秒）'), String(defaults.global.waitMaxSeconds), 'type="number" min="0" max="86400" step="1" required') + '</div>' +
      '<p class="field-hint">' + t('每轮完成后在此范围内重新随机等待，再开始下一轮；最后一轮直接停止。两值相同表示固定等待，均为 0 表示不额外等待。') + '</p>') +
    card('02', t('执行时间'), t('选择全天执行或每天固定时间段'),
      '<fieldset class="weekday-fields"><legend class="field-label">' + t('执行星期') + '</legend><div class="weekday-options">' +
      ['周一', '周二', '周三', '周四', '周五', '周六', '周日'].map((label, index) => `<label class="weekday-option"><input type="checkbox" id="${index === 0 ? 'global-weekdays' : `global-weekday-${index}`}" data-section="global" data-key="weekdays" data-day="${(index + 1) % 7}"><span>${t(label)}</span></label>`).join('') +
      '</div><p class="field-hint">' + t('默认勾选周一至周五，至少选择一天。全天和指定时段均只在所选星期执行；跨天时段归属开始当天。') + '</p></fieldset><div class="divider"></div>' +
      taskSelect('scheduleMode', '执行时段', [['allDay', '全天执行'], ['window', '指定时间段']]) +
      '<fieldset id="time-window-fields"><div class="grid filter-fields">' +
      input('global', 'startTime', t('开始时间'), '', 'type="time" required') +
      input('global', 'endTime', t('结束时间'), '', 'type="time" required') + '</div></fieldset>' +
      '<p class="field-hint">' + t('按设备本地时间每天重复。结束时间早于开始时间表示跨天，例如 22:00–06:00。') + '</p>' +
      '<p class="field-hint">' + t('时段外暂停发起新操作，已发出的请求允许完成；等待结束仍不在时段内时，继续等待下一执行时段。') + '</p>');

  $('#boss-panel').innerHTML =
    '<article class="card">' + toggle('boss', 'enabled', t('启用此平台'), t('开启后，全局任务每轮会执行此平台；关闭则跳过，已填写的配置仍会保留。保存后生效。')) + '</article>' +
    card('01', t('求职偏好'), t('筛选适合你的机会'), preferenceFields() + '<div class="divider"></div>' +
      input('boss', 'keywords', t('标题职位关键词'), t('例如：前端开发，Web 开发'), 'maxlength="200"') +
      '<p class="field-hint">' + t('必填，多个关键词用逗号分隔。依次搜索各关键词，职位标题须包含当前搜索的关键词。') + '</p>' +
      copyableExamples([['标题职位关键词', '前端开发, Web 开发']]) + '<div class="divider"></div>' +
      input('boss', 'descriptionKeywords', t('描述职位关键词'), t('例如：React，Vue'), 'maxlength="500"') +
      '<p class="field-hint">' + t('选填，多个关键词用逗号分隔。职位描述包含其中一个即可；留空时不限制。') + '</p>' +
      copyableExamples([['描述职位关键词', 'React, Vue']]) + '<div class="divider"></div>' +
      '<div class="grid filter-fields">' + input('boss', 'excludedCompanies', t('屏蔽公司'), t('例如：某某公司，某某集团'), 'maxlength="500"') +
      input('boss', 'excludedKeywords', t('屏蔽职位关键词'), t('例如：销售，实习'), 'maxlength="500"') + '</div><p class="field-hint">' + t('多个屏蔽项请用逗号分隔，仅对 BOSS 直聘生效。') + '</p>' + copyableExamples([['屏蔽公司', '某某公司, 某某集团'], ['屏蔽职位关键词', '销售, 实习']]) +
      '<div class="divider"></div>' +
      toggle('boss', 'skipHeadhunters', t('跳过猎头顾问'), t('招聘者身份显示为「猎头顾问」时，跳过该岗位。')) +
      '<div class="divider"></div>' + recruiterActivityFields()) +
    card('02', t('投递规则'), t('设置投递节奏'), frequencyFields('boss')) +
    card('03', t('默认招呼语'), t('让沟通从一句合适的问候开始'), greetingField('boss'));
}

function showToast(message, error = false) {
  clearTimeout(toastTimer);
  $('#toast').textContent = message;
  $('#toast').classList.toggle('error', error);
  $('#toast').hidden = false;
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 4000);
}

function updateTaskControls() {
  $('#loop-count-fields').disabled = settings.global.loopMode !== 'count';
  $('#time-window-fields').disabled = settings.global.scheduleMode !== 'window';
}

function updatePlatformStatus() {
  const dot = $('.platform-status-dot');
  const enabled = settings.boss.enabled;
  dot.classList.toggle('enabled', enabled);
  dot.title = t(enabled ? '平台已启用' : '平台已关闭');
  dot.setAttribute('aria-label', dot.title);
  dot.hidden = false;
}

function fillForm() {
  document.querySelectorAll('[data-key]').forEach(element => {
    const value = settings[element.dataset.section][element.dataset.key];
    if (element.dataset.day !== undefined) element.checked = value.includes(Number(element.dataset.day));
    else if (element.dataset.activity !== undefined) element.checked = value.includes(element.dataset.activity);
    else if (element.type === 'checkbox') element.checked = value;
    else element.value = typeof value === 'number'
      ? value / timingInputScale(element.dataset.section, element.dataset.key) : value;
  });
  updateTaskControls();
  updatePlatformStatus();
}

function setDirty(value) {
  dirty = value;
  $('#save-state').dataset.state = value ? 'dirty' : 'saved';
  $('#save-state').textContent = value ? t('有未保存的修改') : t('配置已保存在本地');
  $('#save-dot').classList.toggle('unsaved', value);
}

function switchPage(page) {
  if (!['console', 'logs', 'global', 'boss', 'notifications'].includes(page)) return;
  if (page === 'logs' && currentPage !== 'logs' && taskView) refreshLogs();
  currentPage = page;
  if (window.location.hash !== `#${page}`) {
    window.history.replaceState(null, '', `#${page}`);
  }
  const global = page === 'global';
  const notifications = page === 'notifications';
  const configuration = global || page === 'boss' || notifications;
  $('#console-panel').hidden = page !== 'console';
  $('#logs-panel').hidden = page !== 'logs';
  $('#settings-form').hidden = !configuration;
  $('.notice').hidden = !configuration || notifications;
  $('.eyebrow').textContent = configuration ? 'PREFERENCES' : 'WORKSPACE';
  $('.heading-symbol').textContent = configuration ? '⚙' : page === 'console' ? '▦' : '≡';
  $('#global-panel').hidden = !global;
  $('#boss-panel').hidden = page !== 'boss';
  $('#notifications-panel').hidden = !notifications;
  $('#page-title').textContent = $('#breadcrumb').textContent = global ? t('全局设置') : t('BOSS 直聘');
  $('#page-description').textContent = global ? t('设置任务循环、等待时间和每日执行时段。') : t('为 BOSS 直聘定制规则，找到更适合你的机会。');
  $('#notice-title').textContent = global ? t('全局只管理任务执行') : t('BOSS 直聘 · 平台配置');
  $('#notice-text').textContent = global ? t('全局设置决定任务循环、轮间等待和执行时段。') : t('BOSS 任务使用已保存的筛选链接和标题职位关键词打开职位搜索页。');
  if (notifications) {
    $('#page-title').textContent = $('#breadcrumb').textContent = t('通知设置');
    $('#page-description').textContent = t('配置通知渠道，接收任务开始、轮次完成和退出消息。');
  }
  if (!configuration) {
    $('#page-title').textContent = $('#breadcrumb').textContent = t(page === 'console' ? '控制台' : '运行日志');
    $('#page-description').textContent = t(page === 'console' ? '管理任务执行与查看运行状态' : '查看任务的执行过程与结果。');
  }
  document.querySelectorAll('nav [data-page]').forEach(button => {
    button.classList.toggle('selected', button.dataset.page === page);
    if (button.dataset.page === page) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
}

document.querySelectorAll('[data-page]').forEach(button => button.addEventListener('click', () => switchPage(button.dataset.page)));
function restorePageFromUrl() {
  const page = window.location.hash.slice(1);
  switchPage(['console', 'logs', 'global', 'boss', 'notifications'].includes(page) ? page : 'console');
}
window.addEventListener('hashchange', restorePageFromUrl);
restorePageFromUrl();
$('#notifications-panel').addEventListener('click', async event => {
  const button = event.target.closest('#test-feishu-notification');
  if (!button || button.disabled) return;
  const { feishuWebhook: webhook } = settings.notifications;
  if (!isFeishuWebhook(webhook)) {
    $('#notifications-feishuWebhook').focus();
    showToast(t('feishuWebhookError'), true);
    return;
  }
  const label = button.querySelector('[data-test-label]');
  button.disabled = true;
  label.textContent = t('正在推送…');
  try {
    await sendFeishuNotification(webhook, t('飞书测试通知'));
    showToast(t('测试通知已发送'));
  } catch (error) {
    showToast(t('飞书通知发送失败：{error}。', { error: error.message }), true);
  } finally {
    button.disabled = false;
    label.textContent = t('测试推送');
  }
});
$('#boss-panel').addEventListener('click', async event => {
  if (event.target.matches('[data-copy-example]')) {
    try {
      await navigator.clipboard.writeText(event.target.previousElementSibling.textContent);
      showToast(t('已复制示例'));
    } catch {
      showToast(t('复制失败，请手动选择示例文本复制'), true);
    }
    return;
  }
  if (event.target.id !== 'boss-filter-help-button') return;
  const help = $('#boss-filter-help');
  help.hidden = !help.hidden;
  event.target.setAttribute('aria-expanded', String(!help.hidden));
});

$('#settings-form').addEventListener('input', event => {
  const element = event.target;
  if (!element.dataset.key) return;
  if (element.dataset.day !== undefined) {
    settings.global.weekdays = [...document.querySelectorAll('[data-day]:checked')].map(input => Number(input.dataset.day));
    setDirty(true);
    return;
  }
  if (element.dataset.activity !== undefined) {
    settings.boss.recruiterActivity = [...document.querySelectorAll('[data-activity]:checked')].map(input => input.dataset.activity);
    setDirty(true);
    return;
  }
  const { section, key } = element.dataset;
  const scale = timingInputScale(section, key);
  const numericValue = Number(element.value) * scale;
  settings[section][key] = element.type === 'checkbox' ? element.checked
    : typeof defaults[section][key] === 'number' ? numericValue : element.value;
  updateTaskControls();
  if (element.id === 'boss-enabled') updatePlatformStatus();
  setDirty(true);
});

// 手动验证可将隐藏页面中的错误字段切换到可见状态。
$('#settings-form').noValidate = true;
$('#settings-form').addEventListener('submit', async event => {
  event.preventDefault();
  const invalid = [...document.querySelectorAll('[data-key]')].find(element => !element.checkValidity());
  if (invalid) {
    switchPage(invalid.dataset.section);
    const details = invalid.closest('details');
    if (details) details.open = true;
    invalid.reportValidity();
    return;
  }
  const error = validateSettings(settings);
  if (error) {
    switchPage(error.section);
    const field = $(`#${error.section}-${error.field}`);
    const details = field.closest('details');
    if (details) details.open = true;
    field.focus();
    showToast(t(error.messageKey, { section: t({ global: '全局设置', boss: 'BOSS 设置', notifications: '通知设置' }[error.section]) }), true);
    return;
  }
  $('#language-select').disabled = true;
  $('#save-button').disabled = true;
  $('#reset-button').disabled = true;
  $('#settings-fields').disabled = true;
  try {
    await saveSettings(structuredClone(settings));
    setDirty(false);
    showToast(t('配置已保存到当前浏览器'));
  } catch (error) {
    showToast(t('saveError', { error: error.message }), true);
  } finally {
    $('#language-select').disabled = false;
    $('#save-button').disabled = false;
    $('#reset-button').disabled = false;
    $('#settings-fields').disabled = false;
  }
});

$('#reset-button').addEventListener('click', () => {
  if (!window.confirm(t('resetConfirm', { section: t({ global: '全局设置', boss: 'BOSS 设置', notifications: '通知设置' }[currentPage]) }))) return;
  settings[currentPage] = structuredClone(defaults[currentPage]);
  fillForm();
  setDirty(true);
  showToast(t('已恢复当前页默认值，请保存配置'));
});

window.addEventListener('beforeunload', event => {
  if (!dirty) return;
  event.preventDefault();
  event.returnValue = '';
});

let taskView;
let taskRequestPending = false;
let taskRefreshVersion = 0;
let logSnapshot = null;
let logPage = 0;
const logsPerPage = 20;
let renderedLogsKey = '';

function refreshLogs() {
  logSnapshot = taskView?.entries.slice() ?? [];
  logPage = 0;
  renderTaskView();
}

function newLogCount(entries, snapshot) {
  if (!snapshot.length) return entries.length;
  const current = entries.map(entry => JSON.stringify(entry));
  const previous = snapshot.map(entry => JSON.stringify(entry));
  for (let offset = 0; offset < current.length; offset++) {
    const overlap = Math.min(current.length - offset, previous.length);
    if (overlap && current.slice(offset, offset + overlap).every((value, index) => value === previous[index])) return offset;
  }
  return entries.length;
}

function renderBossDailyCount() {
  const output = $('#boss-daily-count');
  if (!output || !taskView) return;
  const delivery = taskView.delivery;
  const count = delivery?.day === localDay() ? delivery.count : 0;
  const summary = t('今日已投递 {count} 次', { count });
  if (output.textContent !== summary) output.textContent = summary;
}

function renderTaskView() {
  if (!taskView) return;
  renderBossDailyCount();
  const { task, platforms, entries } = taskView;
  $('#task-status').textContent = t(task ? '任务运行中' : '任务未运行');
  $('#task-platforms').textContent = platforms.length
    ? t('已启用平台：{platforms}', { platforms: platforms.map(() => t('BOSS 直聘')).join(', ') })
    : t('暂无已启用平台');
  $('#start-task').disabled = taskRequestPending || Boolean(task) || !platforms.length;
  $('#stop-task').disabled = taskRequestPending || !task;
  $('#clear-task-logs').disabled = taskRequestPending || !entries.length;
  $('#empty-task-logs').hidden = entries.length > 0;
  if (logSnapshot === null || !entries.length || !logSnapshot.length) logSnapshot = entries.slice();
  const visibleEntries = logSnapshot;
  const count = newLogCount(entries, logSnapshot);
  $('#task-log-new').textContent = count ? t('有 {count} 条新日志', { count }) : '';
  $('#refresh-task-logs').disabled = !entries.length;
  const filter = $('#task-log-search').value.trim().toLocaleLowerCase();
  const renderKey = JSON.stringify([visibleEntries, filter, logPage, getLanguage()]);
  if (renderKey === renderedLogsKey) return;
  renderedLogsKey = renderKey;
  const list = $('#task-logs');
  const items = visibleEntries.map(entry => {
    const item = document.createElement('li');
    const time = document.createElement('time');
    time.dateTime = new Date(entry.time).toISOString();
    const locale = getLanguage() === 'zh_CN' ? 'zh-CN' : 'en';
    time.textContent = new Date(entry.time).toLocaleString(locale);
    const params = { ...entry.params };
    if (params.resumeAt) params.resumeTime = new Date(params.resumeAt).toLocaleString(locale);
    if (params.weekdays) {
      const labels = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
      params.days = params.weekdays.map(day => t(labels[day])).join(getLanguage() === 'zh_CN' ? '、' : ', ');
    }
    if (params.selectedActivities) {
      const group = recruiterActivityLabels[params.activityGroup];
      params.currentActivity = params.activity
        ? (group ? `${params.activity}（${t(group)}）` : params.activity)
        : t('页面未显示活跃状态');
      params.selectedActivities = params.selectedActivities
        .map(status => t(recruiterActivityLabels[status]))
        .join(getLanguage() === 'zh_CN' ? '、' : ', ') || t('未勾选任何状态');
    }
    const message = document.createElement('span');
    message.textContent = t(entry.message, params);
    item.append(time, message);
    return item;
  }).filter(item => !filter || item.textContent.toLocaleLowerCase().includes(filter));
  const pages = Math.max(1, Math.ceil(items.length / logsPerPage));
  logPage = Math.min(logPage, pages - 1);
  list.replaceChildren(...items.slice(logPage * logsPerPage, (logPage + 1) * logsPerPage));
  $('#task-log-count').textContent = t('显示 {shown} / {total} 条', { shown: items.length, total: visibleEntries.length });
  $('#task-log-no-results').hidden = !visibleEntries.length || items.length > 0;
  document.querySelectorAll('[data-log-page]').forEach(element => { element.textContent = t('第 {page} / {pages} 页', { page: logPage + 1, pages }); });
  document.querySelectorAll('[data-log-prev]').forEach(button => { button.disabled = logPage === 0; });
  document.querySelectorAll('[data-log-next]').forEach(button => { button.disabled = logPage >= pages - 1; });
}

async function refreshTaskView() {
  const version = ++taskRefreshVersion;
  const [saved, session, logs] = await Promise.all([
    loadSettings(), chrome.storage.session.get(TASK_KEY), chrome.storage.local.get([TASK_LOG_KEY, BOSS_DELIVERY_KEY]),
  ]);
  if (version !== taskRefreshVersion) return;
  taskView = { task: session[TASK_KEY], platforms: enabledPlatformIds(saved), entries: logs[TASK_LOG_KEY] ?? [], delivery: logs[BOSS_DELIVERY_KEY] };
  renderTaskView();
}

async function requestTask(type) {
  taskRequestPending = true;
  renderTaskView();
  try {
    const result = await chrome.runtime.sendMessage({ type });
    if (!result?.ok) throw new Error(result?.error ?? '任务请求失败。');
    if (type === 'clearTaskLogs') showToast(t('运行日志已清空'));
  } catch (error) {
    const disconnected = /Receiving end does not exist|Extension context invalidated/i.test(error.message);
    showToast(t(disconnected ? '无法连接扩展后台。请在 chrome://extensions 重新加载扩展，再从扩展图标打开控制台。' : error.message), true);
  } finally {
    taskRequestPending = false;
    renderTaskView();
    await refreshTaskView().catch(console.error);
  }
}

$('#start-task').addEventListener('click', () => requestTask('startTask'));
$('#stop-task').addEventListener('click', () => requestTask('stopTask'));
$('#task-log-search').addEventListener('input', () => { logPage = 0; renderTaskView(); });
$('#refresh-task-logs').addEventListener('click', refreshLogs);
function changeLogPage(delta) {
  logPage += delta;
  renderTaskView();
  $('#task-log-viewport').scrollIntoView({ block: 'start' });
}
document.querySelectorAll('[data-log-prev]').forEach(button => button.addEventListener('click', () => changeLogPage(-1)));
document.querySelectorAll('[data-log-next]').forEach(button => button.addEventListener('click', () => changeLogPage(1)));
$('#clear-task-logs').addEventListener('click', () => {
  if (window.confirm(t('确定清空所有运行日志？'))) requestTask('clearTaskLogs');
});
setInterval(renderBossDailyCount, 60000);
chrome.storage.onChanged.addListener(changes => {
  if ([TASK_KEY, TASK_LOG_KEY, BOSS_DELIVERY_KEY, STORAGE_KEY, LEGACY_STORAGE_KEY].some(key => key in changes)) {
    refreshTaskView().catch(console.error);
  }
});

try {
  await loadLanguage();
  translatePage();
  $('#language-select').value = getLanguage();
  renderPanels();
  switchPage(currentPage);
  settings = await loadSettings();
  fillForm();
  await refreshTaskView();
  $('#settings-fields').disabled = false;
  $('#language-select').disabled = false;
  $('#save-button').disabled = false;
  $('#reset-button').disabled = false;
  $('#save-state').textContent = t('配置已就绪 · 仅本地保存');
  $('#save-state').dataset.state = 'ready';
} catch (error) {
  $('#save-state').textContent = t('配置读取失败，请重新打开插件');
  $('#save-state').dataset.state = 'failed';
  showToast(t('loadError', { error: error.message }), true);
}


$('#language-select').addEventListener('change', async event => {
  const selector = event.target;
  selector.disabled = true;
  // Block edits while the preference is persisted, preserving all current input.
  const fields = [...document.querySelectorAll('[data-key]')].map(element => ({
    section: element.dataset.section, key: element.dataset.key, day: element.dataset.day, activity: element.dataset.activity,
    value: element.value, checked: element.checked,
  }));
  $('#settings-fields').disabled = true;
  $('#save-button').disabled = true;
  $('#reset-button').disabled = true;
  try {
    await saveLanguage(selector.value);
    translatePage();
    const state = $('#save-state').dataset.state;
    renderPanels();
    renderTaskView();
    fillForm();
    fields.forEach(field => {
      const element = document.querySelector('[data-section="' + field.section + '"][data-key="' + field.key + '"]' + (field.day !== undefined ? '[data-day="' + field.day + '"]' : '') + (field.activity !== undefined ? '[data-activity="' + field.activity + '"]' : ''));
      element.value = field.value;
      element.checked = field.checked;
    });
    switchPage(currentPage);
    setDirty(dirty);
    if (state === 'ready') $('#save-state').textContent = t('配置已就绪 · 仅本地保存');
    $('#save-state').dataset.state = state;
    $('#toast').hidden = true;
  } catch (error) {
    selector.value = getLanguage();
    showToast(t('languageError', { error: error.message }), true);
  } finally {
    selector.disabled = false;
    $('#settings-fields').disabled = false;
    $('#save-button').disabled = false;
    $('#reset-button').disabled = false;
  }
});
