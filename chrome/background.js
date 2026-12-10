import { sendFeishuNotification } from './feishu.js';
import { deliverBossGreeting } from './boss-delivery.js';
import { enabledPlatformIds, isWithinExecutionWindow, loadSettings, mergeSettings, randomWaitSeconds, validateSettings } from './settings.js';
import { taskConfig } from './task-config.js';
import { BOSS_DELIVERY_KEY, BOSS_LOGIN_CHECK_URL, localDay, bossLoginState, bossSearches, nextBossVisit, randomBossVisits, TASK_KEY, TASK_LOG_KEY } from './task-runtime.js';

const alarmName = 'resumeAssistant.taskStep';
const windowAlarmName = 'resumeAssistant.windowEnd';
const notificationAlarmPrefix = 'resumeAssistant.notification:';
const notificationKey = 'resumeAssistant.pendingNotifications';
const notificationRetryDelays = [2000, 5000, 10000];
let notificationQueue = Promise.resolve();
const sendingNotifications = new Set();
const conversationWaitMessage = '下次处理岗位前至少等待 {seconds} 秒，预计时间：{resumeTime}。';
let queue = Promise.resolve();
let pendingStopRequests = 0;

function enqueue(work) {
  const result = queue.then(work);
  queue = result.catch(console.error);
  return result;
}

async function log(message, params = {}) {
  const stored = await chrome.storage.local.get(TASK_LOG_KEY);
  const entries = stored[TASK_LOG_KEY] ?? [];
  await chrome.storage.local.set({ [TASK_LOG_KEY]: [{ time: Date.now(), message, params }, ...entries].slice(0, 300) });
}

async function getTask() {
  const task = (await chrome.storage.session.get(TASK_KEY))[TASK_KEY];
  return task ? { ...task, settings: mergeSettings(task.settings) } : task;
}

async function saveTask(task) {
  await chrome.storage.session.set({ [TASK_KEY]: task });
}

async function showTaskShield(task) {
  if (task.debugMode) return;
  await chrome.scripting.executeScript({
    target: { tabId: task.tabId },
    injectImmediately: true,
    func: () => {
      const path = location.pathname.replace(/\/$/, '');
      if (!['/web/geek/recommend', '/web/geek/jobs', '/web/geek/chat', '/web/user'].includes(path) ||
          !document.documentElement || document.getElementById('resume-assistant-task-shield')) return;
      const shield = document.createElement('div');
      shield.id = 'resume-assistant-task-shield';
      shield.textContent = '请勿触碰 · Task running';
      shield.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#0009;color:white;display:grid;place-items:center;font:600 20px system-ui;pointer-events:auto';
      document.documentElement.append(shield);
    },
  }).catch(() => {});
}

async function closeTaskTab(task) {
  if (!task.tabId || task.debugMode) return;
  try {
    await chrome.tabs.remove(task.tabId);
  } catch (error) {
    if (await chrome.tabs.get(task.tabId).catch(() => null)) {
      await chrome.scripting.executeScript({
        target: { tabId: task.tabId },
        func: () => document.getElementById('resume-assistant-task-shield')?.remove(),
      }).catch(() => {});
      await log('关闭任务标签页失败：{error}', { error: error.message });
    }
  }
}

async function notifyTask(task, message, scope = 'BOSS 直聘') {
  const notifications = task.settings.notifications;
  if (!notifications?.feishuEnabled) return;
  try {
    const id = crypto.randomUUID();
    const item = { id, webhook: notifications.feishuWebhook, text: `【${scope}】${message}`, attempts: 0, nextAt: Date.now() };
    await updateNotifications(items => { items[id] = item; });
    await chrome.alarms.create(`${notificationAlarmPrefix}${id}`, { when: item.nextAt });
    void sendPendingNotification(id);
  } catch (error) {
    await log('飞书通知发送失败：{error}。', { error: error.message }).catch(console.error);
  }
}

function updateNotifications(update) {
  const result = notificationQueue.then(async () => {
    const items = (await chrome.storage.session.get(notificationKey))[notificationKey] ?? {};
    const value = update(items);
    await chrome.storage.session.set({ [notificationKey]: items });
    return value;
  });
  notificationQueue = result.catch(console.error);
  return result;
}

async function sendPendingNotification(id) {
  if (sendingNotifications.has(id)) return;
  sendingNotifications.add(id);
  try {
    const item = await updateNotifications(items => items[id]);
    if (!item) return;
    if (item.nextAt > Date.now()) {
      setTimeout(() => void sendPendingNotification(id), item.nextAt - Date.now());
      return;
    }
    try {
      await sendFeishuNotification(item.webhook, item.text);
      await updateNotifications(items => { delete items[id]; });
      await chrome.alarms.clear(`${notificationAlarmPrefix}${id}`);
    } catch (error) {
      const delay = notificationRetryDelays[item.attempts];
      if (delay === undefined) {
        await updateNotifications(items => { delete items[id]; });
        await chrome.alarms.clear(`${notificationAlarmPrefix}${id}`);
        await log('飞书通知发送失败：{error}。', { error: error.message });
      } else {
        item.attempts++;
        item.nextAt = Date.now() + delay;
        await updateNotifications(items => { items[id] = item; });
        await chrome.alarms.create(`${notificationAlarmPrefix}${id}`, { when: item.nextAt });
        setTimeout(() => void sendPendingNotification(id), delay);
      }
    }
  } catch (error) {
    console.error('Feishu notification queue failed', error);
  } finally {
    sendingNotifications.delete(id);
  }
}

function formatNotification(message, params) {
  return message.replace(/\{(\w+)\}/g, (placeholder, key) => String(params?.[key] ?? placeholder));
}

async function notifyRound(task, nextAt) {
  if (!task.settings.notifications?.feishuEnabled) return;
  const summary = `第 ${task.round} 轮执行完成\n本轮已投递：${task.roundSent ?? 0} 次`;
  if (nextAt === undefined) {
    await notifyTask(task, `${summary}\n等待时间：0 秒\n预计下一轮：无`);
    return;
  }
  const { global, boss } = task.settings;
  const recheckMs = boss.windowRecheckSeconds * 1000;
  const horizon = nextAt + 8 * 24 * 60 * 60 * 1000;
  let estimate = nextAt;
  while (estimate < horizon && !isWithinExecutionWindow(global, new Date(estimate))) {
    // Skip checks within the same minute, where the window result cannot change.
    estimate += Math.ceil((60000 - estimate % 60000) / recheckMs) * recheckMs;
  }
  const timing = estimate < horizon
    ? `等待时间：${Math.max(0, Math.ceil((estimate - Date.now()) / 1000))} 秒\n预计下一轮：${new Date(estimate).toLocaleString('zh-CN', { hour12: false })}`
    : '等待时间：待进入执行时段\n预计下一轮：暂无法确定';
  await notifyTask(task, `${summary}\n${timing}`);
}

async function finish(task, message, params, { normal = false, roundComplete = false } = {}) {
  if (task.nextAt) await chrome.alarms.clear(`${alarmName}:${task.nextAt}`);
  await chrome.alarms.clear(windowAlarmName);
  await closeTaskTab(task);
  await chrome.storage.session.remove(TASK_KEY);
  await log(message, params);
  if (roundComplete) await notifyRound(task);
  const reason = formatNotification(message, params);
  const progress = !roundComplete && task.roundSent ? `\n本轮已投递：${task.roundSent} 次` : '';
  await notifyTask(task, `${normal ? '正常退出' : '异常退出'}\n原因：${reason}${progress}`);
}

async function deliveryLedger() {
  const saved = (await chrome.storage.local.get(BOSS_DELIVERY_KEY))[BOSS_DELIVERY_KEY];
  const day = localDay();
  return saved?.day === day ? saved : { day, count: 0, nextSendAt: saved?.nextSendAt ?? 0 };
}

async function waitUntil(task, nextAt, phase) {
  await saveTask({ ...task, nextAt, phase });
  await chrome.alarms.create(`${alarmName}:${nextAt}`, { when: nextAt });
  const delay = nextAt - Date.now();
  if (delay < 30000) {
    setTimeout(() => enqueue(() => runStep(nextAt)).catch(console.error), Math.max(0, delay));
  }
}

// Find the first minute outside the current continuous execution window.
function windowEnd(schedule, now = Date.now()) {
  let at = Math.floor(now / 60000) * 60000 + 60000;
  const horizon = now + 8 * 24 * 60 * 60 * 1000;
  while (at <= horizon && isWithinExecutionWindow(schedule, new Date(at))) at += 60000;
  return at <= horizon ? at : null;
}

async function endRoundAtWindow(task) {
  if (task.nextAt) await chrome.alarms.clear(`${alarmName}:${task.nextAt}`);
  await chrome.alarms.clear(windowAlarmName);
  await closeTaskTab(task);
  await log('执行时段已结束，提前结束第 {round} 轮。', { round: task.round });
  const completedRounds = (task.completedRounds ?? task.round - 1) + 1;
  if (task.settings.global.loopMode === 'count' && completedRounds >= task.settings.global.loopCount) {
    await finish(task, '任务已完成。', undefined, { normal: true, roundComplete: true });
    return;
  }
  const nextAt = Date.now() + task.settings.boss.windowRecheckSeconds * 1000;
  const next = {
    ...task, tabId: task.debugMode ? task.tabId : null, round: 1, completedRounds,
    roundSent: 0, keywordIndex: 0, searchIndex: 0, roundVisits: null,
    scan: null, windowEnd: null, nextWindowResetAt: null,
    roundStarted: null, loginCheckedRound: null,
  };
  await waitUntil(next, nextAt, 'waiting');
  await notifyRound(task, nextAt);
  await openSearch(next);
}

async function openSearch(task) {
  if (!enabledPlatformIds(await loadSettings()).includes('boss')) {
    await finish(task, 'BOSS 直聘已关闭，任务已结束。', undefined, { normal: true });
    return;
  }
  const schedule = task.settings.global;
  const now = new Date();
  if (task.nextWindowResetAt && now.getTime() >= task.nextWindowResetAt) {
    task = { ...task, round: 1, roundSent: 0, roundStarted: null,
      loginCheckedRound: null, nextWindowResetAt: null };
  }
  if (!isWithinExecutionWindow(schedule, now)) {
    const nextAt = Date.now() + task.settings.boss.windowRecheckSeconds * 1000;
    await waitUntil(task, nextAt, 'window');
    if (task.phase !== 'window') {
      const weekdays = [1, 2, 3, 4, 5, 6, 0];
      const timeAllowed = isWithinExecutionWindow({ ...schedule, weekdays }, now);
      const message = schedule.scheduleMode === 'allDay'
        ? '等待进入全局执行时段：当前星期未勾选。已设置 {days}，全天执行。'
        : timeAllowed
          ? '等待进入全局执行时段：当前时段所属的星期未勾选。已设置 {days}，{start}–{end}。'
          : '等待进入全局执行时段：当前时间不在每日执行时段内。已设置 {days}，{start}–{end}。';
      const params = {
        weekdays: weekdays.filter(day => schedule.weekdays.includes(day)),
        start: schedule.startTime, end: schedule.endTime,
      };
      await log(message, params);
      const days = params.weekdays.map(day => `周${'日一二三四五六'[day]}`).join('、');
      await notifyTask(task, formatNotification(message, { ...params, days }), '全局设置');
    }
    return;
  }
  const ledger = await deliveryLedger();
  if (ledger.count >= task.settings.boss.dailyLimit) {
    await finish(task, 'BOSS 已达到每日投递上限，任务已结束。', undefined, { normal: true });
    return;
  }
  if (task.roundVisits == null) {
    task = { ...task, roundVisits: randomBossVisits(task.settings.boss) };
  }
  if (ledger.nextSendAt > Date.now()) {
    await waitUntil(task, ledger.nextSendAt, task.scan ? 'scanning' : 'waiting');
    return;
  }
  const checkingLogin = task.searchIndex === 0 && task.loginCheckedRound !== task.round;
  const { url, keyword } = task.searches[task.keywordIndex ?? 0];
  const destination = checkingLogin ? BOSS_LOGIN_CHECK_URL : task.scan?.url ?? url;
  const reusingTab = Boolean(task.tabId);
  task = { ...task, phase: checkingLogin ? 'checking-login' : 'loading', loginReadyAt: null };
  try {
    let tab;
    if (task.tabId) {
      tab = await chrome.tabs.get(task.tabId);
      if (tab.url === destination) {
        await chrome.tabs.reload(task.tabId);
      } else if (task.debugMode) {
        await chrome.scripting.executeScript({
          target: { tabId: task.tabId },
          func: url => { location.replace(url); },
          args: [destination],
        });
      } else {
        tab = await chrome.tabs.update(task.tabId, { url: destination });
      }
    } else {
      tab = await chrome.tabs.create({ url: destination, active: task.debugMode });
    }
    task.tabId = tab.id;
    task.nextAt = Date.now() + task.settings.boss.tabTimeoutSeconds * 1000;
    const roundStarted = checkingLogin && task.roundStarted !== task.round;
    if (roundStarted) {
      task.roundStarted = task.round;
      task.windowEnd = windowEnd(schedule);
      if (task.windowEnd) await chrome.alarms.create(windowAlarmName, { when: task.windowEnd });
    }
    await saveTask(task);
    if (!reusingTab) await showTaskShield(task);
    if (checkingLogin) {
      await log('第 {round} 轮：检测登录。', { round: task.round });
    } else if (!task.scan) {
      await log('第 {round} 轮：已打开 BOSS 筛选页（{current}/{total}），关键词：{keyword}。', {
        round: task.round, current: task.searchIndex + 1, total: task.roundVisits, keyword,
      });
    }
    await chrome.alarms.create(`${alarmName}:${task.nextAt}`, { when: task.nextAt });
    if (roundStarted) await notifyTask(task, `第 ${task.round} 轮开始`);
    if (!reusingTab) {
      const currentTab = await chrome.tabs.get(tab.id);
      if (currentTab.status === 'complete' && !currentTab.pendingUrl) await completeNavigation(task, currentTab);
    }
  } catch (error) {
    await finish(task, '任务执行失败：{error}', { error: error.message });
  }
}

async function completeNavigation(task, tab) {
  try {
    if (task.windowEnd && Date.now() >= task.windowEnd) {
      await endRoundAtWindow(task);
      return;
    }
    await showTaskShield(task);
    const login = bossLoginState(tab.url);
    if (login === 'login-required') {
      await finish({ ...task, debugMode: false }, '检测登录：BOSS 需要登录。请手动登录后重新开始任务。');
      return;
    }
    if (task.phase !== 'checking-login') {
      await completeSearch(task, tab);
      return;
    }
    if (login !== 'ready') {
      await finish(task, '检测登录：未到达 BOSS 推荐页或登录页，任务已结束。');
      return;
    }
    if (!task.loginReadyAt) {
      const loginReadyAt = Date.now() + task.settings.boss.loginRedirectWaitSeconds * 1000;
      await chrome.alarms.clear(`${alarmName}:${task.nextAt}`);
      await waitUntil({ ...task, loginReadyAt }, loginReadyAt, 'checking-login');
      return;
    }
    if (Date.now() < task.loginReadyAt) return;
    await chrome.alarms.clear(`${alarmName}:${task.nextAt}`);
    await log('检测登录：通过，继续打开 BOSS 筛选页。');
    await openSearch({ ...task, loginCheckedRound: task.round });
  } catch (error) {
    await finish(task, '任务执行失败：{error}', { error: error.message });
  }
}

async function completeSearch(task, tab) {
  try {
    if (task.windowEnd && Date.now() >= task.windowEnd) {
      await endRoundAtWindow(task);
      return;
    }
    const url = tab.url && new URL(tab.url);
    if (!url || url.protocol !== 'https:' || !['www.zhipin.com', 'zhipin.com'].includes(url.host) ||
        url.pathname !== '/web/geek/jobs') {
      await finish(task, 'BOSS 标签页未停留在职位筛选页，任务已结束。');
      return;
    }
    if (!task.scan && task.debugMode) {
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId: task.tabId },
        func: () => ({ title: document.title, state: document.readyState }),
      });
      await log('调试检查：{title}（{state}）。标签页已保留。', result);
    }
    if (!task.scan) {
      await log('第 {round} 轮：BOSS 筛选页已加载（{current}/{total}）。', {
        round: task.round, current: task.searchIndex + 1, total: task.roundVisits,
      });
    }
    const { global, boss } = task.settings;
    const ledger = await deliveryLedger();
    let nextSendAt = ledger.nextSendAt;
    let restoreSearch = false;
    if (ledger.count >= boss.dailyLimit) {
      await finish(task, 'BOSS 已达到每日投递上限，任务已结束。', undefined, { normal: true });
      return;
    }
    if (isWithinExecutionWindow(global)) {
      const current = await chrome.tabs.get(task.tabId);
      if (current.url !== tab.url || current.pendingUrl) {
        await finish(task, 'BOSS 标签页未停留在职位筛选页，任务已结束。');
        return;
      }
      if (pendingStopRequests) return;
      await saveTask({ ...task, phase: 'delivering' });
      const options = {
        greeting: boss.greeting.trim(),
        excludedCompanies: boss.excludedCompanies,
        excludedKeywords: boss.excludedKeywords,
        recruiterActivity: boss.recruiterActivity,
        skipHeadhunters: boss.skipHeadhunters ?? true,
        expectedKeywords: task.searches[task.keywordIndex ?? 0].keyword,
        descriptionKeywords: boss.descriptionKeywords,
      };
      const execute = async input => (await chrome.scripting.executeScript({
        target: { tabId: task.tabId },
        func: deliverBossGreeting,
        args: [{ ...input, timing: boss }],
      }))[0]?.result;
      const cards = await execute({ listCards: true });
      if (pendingStopRequests) return;
      const previousScan = task.scan;
      const scanned = previousScan?.scanned ?? previousScan?.cards?.slice(0, previousScan.index) ?? [];
      const visitSize = previousScan?.visitSize ?? previousScan?.cards?.length ?? cards?.length ?? 0;
      const remainingCards = (cards ?? []).filter(id => !scanned.includes(id));
      task = { ...task, scan: { scanned, visitSize, url: previousScan?.url ?? tab.url } };
      if (!cards?.length) await log('当前筛选页没有可识别的岗位卡片。');
      const cardId = remainingCards[0];
      if (cardId) {
        const detailWaitMs = randomWaitSeconds({
          waitMinSeconds: boss.detailMinSeconds,
          waitMaxSeconds: boss.detailMaxSeconds,
        }) * 1000;
        let result = await execute({ ...options, cardId, detailWaitMs });
        if (pendingStopRequests) return;
        if (result?.title) {
          if (result.recruiterRole) {
            await log('招聘者身份：{role}。{title} · {company}。', {
              role: result.recruiterRole, title: result.title, company: result.company,
            });
          }
          await log(result.activity
            ? '招聘者活跃状态：{activity}。{title} · {company}。'
            : '未读取到招聘者活跃状态：{title} · {company}。', {
            title: result.title, company: result.company, activity: result.activity,
          });
          await log(result.description
            ? '职位描述：{title} · {company}\n{description}'
            : '未读取到职位描述：{title} · {company}。', {
            title: result.title, company: result.company, description: result.description,
          });
          if (result.matchedTitleKeywords?.length) {
            await log('标题职位关键词命中：{keywords}。{title} · {company}。', {
              keywords: result.matchedTitleKeywords.join('、'), title: result.title, company: result.company,
            });
          }
          if (result.matchedDescriptionKeywords?.length) {
            await log('描述职位关键词命中：{keywords}。{title} · {company}。', {
              keywords: result.matchedDescriptionKeywords.join('、'), title: result.title, company: result.company,
            });
          }
        }
        if (result?.status === 'contact-opened') {
          restoreSearch = true;
          const openedJob = { title: result.title, company: result.company };
          // Allow a full-document transition or an in-page chat to initialize.
          const deadline = Date.now() + boss.contactClickDelayMs + boss.chatNavigationTimeoutSeconds * 1000;
          result = null;
          while (!result && Date.now() < deadline) {
            if (pendingStopRequests) return;
            await new Promise(resolve => setTimeout(resolve, Math.min(boss.chatPollMs, Math.max(0, deadline - Date.now()))));
            if (pendingStopRequests) return;
            const current = await chrome.tabs.get(task.tabId);
            if (current.status !== 'complete' || current.pendingUrl) continue;
            const currentUrl = new URL(current.url);
            if (currentUrl.origin !== url.origin || !['/web/geek/jobs', '/web/geek/chat'].includes(currentUrl.pathname.replace(/\/$/, ''))) break;
            if (currentUrl.pathname === '/web/geek/jobs') {
              const [probe] = await chrome.scripting.executeScript({
                target: { tabId: task.tabId },
                func: () => Boolean(document.querySelector(
                  '.chat-container, .chat-dialog, .chat-window, .chat-conversation, .zp-start-chat-greet-dialog, .zp-start-chat-block-dialog, [role="dialog"] [contenteditable="true"]',
                )),
              }).catch(() => []);
              if (!probe?.result) continue;
            }
            const onChatPage = currentUrl.pathname.replace(/\/$/, '') === '/web/geek/chat';
            if (onChatPage) await showTaskShield(task);
            // After this script is dispatched, a lost response could mean it clicked Send.
            if (pendingStopRequests) return;
            result = await execute({ ...options, openedJob }).catch(() => ({
              ...openedJob, status: 'send-click-unknown', enteredChat: onChatPage,
            }));
            if (result && onChatPage) result.enteredChat = true;
          }
          result ??= { ...openedJob, status: Date.now() >= deadline ? 'chat-navigation-timeout' : 'chat-unknown' };
        }
        const { status, title, company } = result ?? {};
        const messages = {
          'activity-excluded': 'HR 活跃状态未勾选，已跳过：{title} · {company}。\n当前状态：{currentActivity}。已勾选：{selectedActivities}。',
          'title-keyword-not-matched': '职位标题未命中标题职位关键词，已跳过：{title} · {company}。标题关键词：{keywords}。',
          'description-keyword-not-matched': '职位描述未命中描述职位关键词，已跳过：{title} · {company}。描述关键词：{keywords}。',
          'headhunter-excluded': '招聘者身份为猎头顾问，已跳过：{title} · {company}。',
          excluded: '已跳过屏蔽岗位：{title} · {company}。',
          existing: '已跳过已有发出消息的会话：{title} · {company}。',
          unsupported: '当前页面或控件不可操作，已跳过。',
          'contact-missing': '未找到唯一可用的「立即沟通」按钮，已跳过。',
          'title-missing': '已找到「立即沟通」，但无法确认详情区的职位名称，已跳过。',
          'card-unavailable': '准备点击时未找到该岗位卡片，已跳过。',
          'detail-mismatch': '等待岗位详情超时，无法确认详情与所点岗位一致，已跳过。',
          'company-missing': '已匹配岗位卡片，但卡片中未读到公司名称，已跳过。',
          'chat-navigation-timeout': '等待沟通页加载超时，已跳过：{title} · {company}。',
          'chat-not-loaded': '未识别到聊天页，已跳过：{title} · {company}。',
          'conversation-missing': '聊天页未找到唯一选中的会话，已跳过：{title} · {company}。',
          'conversation-company-mismatch': '选中会话的公司与岗位公司无法核对，已跳过：{title} · {company}。',
          'history-unknown': '无法确认当前会话没有发过消息，已跳过：{title} · {company}。',
          'editor-unavailable': '未找到可编辑的聊天输入框，已跳过：{title} · {company}。',
          'editor-has-draft': '聊天输入框已有草稿，已跳过：{title} · {company}。',
          'editor-fill-failed': '未能确认招呼语已填入聊天输入框，已跳过：{title} · {company}。',
          'send-control-unavailable': '发送按钮缺失、禁用或被遮挡，已跳过：{title} · {company}。',
          'chat-unknown': '无法确认聊天历史或发送控件，已跳过：{title} · {company}。',
          'no-greeting': '招呼语为空，已跳过发送。',
        };
        let count = ledger.count;
        const enteredChat = Boolean(result?.enteredChat || status === 'sent');
        if (enteredChat) {
          await log('已进入沟通页。');
          const seconds = randomWaitSeconds({ waitMinSeconds: boss.intervalMin, waitMaxSeconds: boss.intervalMax });
          nextSendAt = Date.now() + seconds * 1000;
          const latest = await deliveryLedger();
          count = latest.count + Number(status === 'sent');
          await chrome.storage.local.set({ [BOSS_DELIVERY_KEY]: { day: latest.day, count, nextSendAt } });
        }
        if (status === 'sent') {
          task = { ...task, roundSent: (task.roundSent ?? 0) + 1 };
          await saveTask({ ...task, phase: 'delivering' });
          await log('已点击发送：{title} · {company}。今日已投递 {count} 次。', { title, company, count });
          if (count >= boss.dailyLimit) {
            const roundComplete = (scanned.length + 1 >= visitSize || remainingCards.length === 1) &&
              !nextBossVisit(task);
            await finish(task, 'BOSS 已达到每日投递上限，任务已结束。', undefined, { normal: true, roundComplete });
            return;
          }
        } else if (status === 'send-click-unknown') {
          await finish(task, '无法确认是否点击了发送，任务已结束。');
          return;
        } else {
          const params = { title, company };
          if (status === 'title-keyword-not-matched') params.keywords = options.expectedKeywords;
          if (status === 'description-keyword-not-matched') params.keywords = options.descriptionKeywords;
          if (status === 'activity-excluded') {
            params.activity = result.activity;
            params.activityGroup = result.activityGroup;
            params.selectedActivities = boss.recruiterActivity;
          }
          await log(messages[status] ?? messages.unsupported, params);
        }
        const nextScanned = [...scanned, cardId];
        if (nextScanned.length < visitSize && (remainingCards.length > 1 || status === 'card-unavailable')) {
          await chrome.alarms.clear(`${alarmName}:${task.nextAt}`);
          const nextAt = Math.max(Date.now() + boss.nextCardDelayMs, nextSendAt);
          if (enteredChat) {
            await log(conversationWaitMessage, { seconds: Math.ceil((nextAt - Date.now()) / 1000), resumeAt: nextAt });
          }
          await waitUntil({
            ...task, scan: { ...task.scan, scanned: nextScanned, restoreSearch },
          }, nextAt, 'scanning');
          return;
        }
      }
    } else {
      await chrome.alarms.clear(`${alarmName}:${task.nextAt}`);
      await openSearch(task);
      return;
    }
    const nextVisit = nextBossVisit(task);
    const moreSearches = Boolean(nextVisit);
    const completedRounds = (task.completedRounds ?? task.round - 1) + 1;
    if (!moreSearches && global.loopMode === 'count' && completedRounds >= global.loopCount) {
      await finish(task, '任务已完成。', undefined, { normal: true, roundComplete: true });
      return;
    }
    await chrome.alarms.clear(`${alarmName}:${task.nextAt}`);
    if (!moreSearches && !task.debugMode) {
      await closeTaskTab(task);
      task = { ...task, tabId: null };
    }
    if (!moreSearches) await chrome.alarms.clear(windowAlarmName);
    const seconds = randomWaitSeconds(moreSearches ? {
      waitMinSeconds: boss.navigationMinSeconds,
      waitMaxSeconds: boss.navigationMaxSeconds,
    } : global);
    const navigationAt = Date.now() + seconds * 1000;
    const nextAt = moreSearches && restoreSearch && nextSendAt > Date.now() ? nextSendAt : Math.max(navigationAt, nextSendAt);
    const waitMessage = restoreSearch && nextSendAt > Date.now() ? conversationWaitMessage : moreSearches
      ? nextSendAt > navigationAt
        ? '投递间隔：等待 {seconds} 秒后再次打开 BOSS 筛选页。'
        : '筛选页跳转间隔：等待 {seconds} 秒后再次打开 BOSS 筛选页。'
      : '本轮任务结束，等待 {seconds} 秒后开始下一轮。';
    await log(waitMessage, {
      seconds: Math.max(0, Math.ceil((nextAt - Date.now()) / 1000)),
      resumeAt: nextAt,
    });
    await waitUntil({
      ...task,
      round: moreSearches ? task.round : task.round + 1,
      roundSent: moreSearches ? task.roundSent : 0,
      windowEnd: moreSearches ? task.windowEnd : null,
      completedRounds: moreSearches ? task.completedRounds : completedRounds,
      nextWindowResetAt: moreSearches ? task.nextWindowResetAt : task.windowEnd,
      ...(nextVisit ?? { keywordIndex: 0, searchIndex: 0, roundVisits: null }),
      scan: null,
    }, nextAt, 'waiting');
    if (!moreSearches) await notifyRound(task, nextAt);
  } catch (error) {
    await finish(task, '任务执行失败：{error}', { error: error.message });
  }
}

chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!['startTask', 'stopTask', 'clearTaskLogs'].includes(message?.type)) return;
  if (sender.id !== chrome.runtime.id || !sender.url) return;
  const page = new URL(sender.url);
  if (page.protocol !== 'chrome-extension:' || page.host !== chrome.runtime.id || page.pathname !== '/index.html') return;
  if (message.type === 'stopTask') pendingStopRequests++;
  enqueue(async () => {
    if (message.type === 'clearTaskLogs') {
      await chrome.storage.local.remove(TASK_LOG_KEY);
      return;
    }
    if (message.type === 'stopTask') {
      try {
        const running = await getTask();
        if (running) await finish(running, '任务已手动结束。', undefined, { normal: true });
      } finally {
        pendingStopRequests--;
      }
      return;
    }
    if (await getTask()) throw new Error('已有任务正在执行。');
    const settings = await loadSettings();
    const platforms = enabledPlatformIds(settings);
    if (!platforms.length) throw new Error('请先启用并保存至少一个招聘平台。');
    const task = { settings, round: 1, roundSent: 0, completedRounds: 0, searchIndex: 0, debugMode: taskConfig.debugMode };
    let searches;
    try {
      searches = bossSearches(settings.boss);
      if (validateSettings(settings)) throw new Error('请检查已保存的任务配置。');
    } catch (error) {
      await notifyTask(task, `异常退出\n原因：${error.message}`);
      throw error;
    }
    await log('任务已开始，已读取全局设置和已启用平台。');
    await notifyTask(task, '开始任务');
    await openSearch({ ...task, searches }).catch(error =>
      finish(task, '任务执行失败：{error}', { error: error.message }));
  }).then(() => sendResponse({ ok: true }), async error => {
    if (message.type === 'startTask') await enqueue(() => log(error.message)).catch(console.error);
    sendResponse({ ok: false, error: error.message });
  });
  return true;
});

chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (!['loading', 'complete'].includes(change.status)) return;
  enqueue(async () => {
    const task = await getTask();
    if (task?.tabId !== tabId || !['loading', 'checking-login'].includes(task.phase)) return;
    if (change.status === 'complete') {
      const tab = await chrome.tabs.get(tabId).catch(() => null);
      if (tab?.status === 'complete' && !tab.pendingUrl) await completeNavigation(task, tab);
    } else {
      await showTaskShield(task);
    }
  });
});

chrome.tabs.onRemoved.addListener(tabId => {
  enqueue(async () => {
    const task = await getTask();
    if (task?.tabId === tabId) await finish(task, '任务标签页已关闭，任务已结束。');
  });
});

async function runStep(nextAt) {
  const task = await getTask();
  if (!task || task.nextAt !== nextAt) return;
  try {
    if (task.windowEnd && Date.now() >= task.windowEnd) {
      await endRoundAtWindow(task);
      return;
    }
    if (task.phase === 'checking-login') {
      const tab = await chrome.tabs.get(task.tabId).catch(() => null);
      if (task.loginReadyAt && Date.now() >= task.loginReadyAt &&
          tab?.status === 'complete' && !tab.pendingUrl) {
        await completeNavigation(task, tab);
      } else {
        await finish(task, '检测登录：等待 BOSS 页面加载超时，任务已结束。');
      }
    } else if (task.phase === 'scanning') {
      await chrome.alarms.clear(`${alarmName}:${task.nextAt}`);
      if (pendingStopRequests) return;
      const tab = await chrome.tabs.get(task.tabId).catch(() => null);
      const searchUrl = new URL(task.scan.url);
      const currentUrl = tab?.url && new URL(tab.url);
      const onSearchPage = currentUrl && currentUrl.origin === searchUrl.origin &&
        currentUrl.pathname === searchUrl.pathname && tab.status === 'complete' && !tab.pendingUrl;
      let canResume = isWithinExecutionWindow(task.settings.global) && onSearchPage;
      if (canResume && task.scan.restoreSearch) {
        const [closed] = await chrome.scripting.executeScript({
          target: { tabId: task.tabId },
          func: deliverBossGreeting,
          args: [{ closeChat: true, timing: task.settings.boss }],
        }).catch(() => []);
        canResume = closed?.result === true;
      }
      if (pendingStopRequests) return;
      if (canResume) {
        const deadline = Date.now() + task.settings.boss.tabTimeoutSeconds * 1000;
        await chrome.alarms.create(`${alarmName}:${deadline}`, { when: deadline });
        await completeSearch({ ...task, nextAt: deadline }, tab);
      } else {
        await openSearch({ ...task, scan: { ...task.scan, restoreSearch: false } });
      }
    } else if (task.phase === 'delivering') {
      await finish(task, '无法确认是否点击了发送，任务已结束。');
    } else if (task.phase === 'loading') {
      await finish(task, '等待 BOSS 筛选页加载超时，任务已结束。');
    } else {
      await chrome.alarms.clear(`${alarmName}:${task.nextAt}`);
      await openSearch(task);
    }
  } catch (error) {
    const current = await getTask();
    if (current) await finish(current, '任务执行失败：{error}', { error: error.message });
  }
}

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name.startsWith(notificationAlarmPrefix)) {
    void sendPendingNotification(alarm.name.slice(notificationAlarmPrefix.length));
    return;
  }
  if (alarm.name === windowAlarmName) {
    enqueue(async () => {
      const task = await getTask();
      if (task?.windowEnd && Date.now() >= task.windowEnd) await endRoundAtWindow(task);
    }).catch(console.error);
    return;
  }
  if (alarm.name.startsWith(`${alarmName}:`)) {
    const nextAt = Number(alarm.name.slice(alarmName.length + 1));
    enqueue(() => runStep(nextAt)).catch(console.error);
  }
});
