import { isFeishuWebhook } from './feishu.js';

export const STORAGE_KEY = 'resumeAssistant.settings.v2';
export const LEGACY_STORAGE_KEY = 'resumeAssistant.settings.v1';

export const recruiterActivityOptions = ['today', 'threeDays', 'weekRest', 'month', 'older', 'unknown'];

export const bossTimings = {
  detailMinSeconds: { value: 2, min: 0, max: 3600, label: '点击岗位卡片后最短等待（秒）' },
  detailMaxSeconds: { value: 4, min: 0, max: 3600, label: '点击岗位卡片后最长等待（秒）' },
  navigationMinSeconds: { value: 3, min: 0, max: 3600, label: '同轮筛选页最短跳转间隔（秒）' },
  navigationMaxSeconds: { value: 10, min: 0, max: 3600, label: '同轮筛选页最长跳转间隔（秒）' },
  windowRecheckSeconds: { value: 60, min: 1, max: 3600, label: '执行时段重新检查间隔（秒）' },
  loginRedirectWaitSeconds: { value: 6, min: 1, max: 3600, label: '登录跳转等待（秒）' },
  tabTimeoutSeconds: { value: 60, min: 1, max: 3600, label: '标签页加载超时（秒）' },
  chatNavigationTimeoutSeconds: { value: 80, min: 1, max: 3600, label: '沟通页加载超时（秒）' },
  elementPollMs: { value: 1000, min: 1000, max: 60000, label: '页面元素检查间隔（秒）' },
  chatPollMs: { value: 1000, min: 1000, max: 60000, label: '沟通页检查间隔（秒）' },
  elementTimeoutMs: { value: 6000, min: 1000, max: 60000, label: '页面元素等待超时（秒）' },
  closeChatTimeoutMs: { value: 2000, min: 1000, max: 60000, label: '沟通窗口关闭超时（秒）' },
  activityTimeoutMs: { value: 2000, min: 1000, max: 60000, label: '招聘者活跃状态读取超时（秒）' },
  draftTimeoutMs: { value: 2000, min: 1000, max: 60000, label: '草稿写入确认超时（秒）' },
  contactClickDelayMs: { value: 1000, min: 1000, max: 60000, label: '点击立即沟通前延迟（秒）' },
  nextCardDelayMs: { value: 1000, min: 1000, max: 60000, label: '处理下一岗位前最短延迟（秒）' },
};

const bossTimingRanges = [
  ['detailMinSeconds', 'detailMaxSeconds'],
  ['navigationMinSeconds', 'navigationMaxSeconds'],
];

export const defaults = {
  notifications: { feishuEnabled: false, feishuWebhook: '' },
  global: {
    loopMode: 'infinite', loopCount: 10, waitMinSeconds: 1800, waitMaxSeconds: 3000,
    scheduleMode: 'window', startTime: '09:00', endTime: '18:00', weekdays: [1, 2, 3, 4, 5],
  },
  boss: {
    ...Object.fromEntries(Object.entries(bossTimings).map(([key, timing]) => [key, timing.value])),
    enabled: true,
    filterUrl: '', keywords: '', descriptionKeywords: '', cities: '', salaryMin: '', salaryMax: '',
    perRoundMin: 1, perRoundMax: 5, dailyLimit: 150, intervalMin: 30, intervalMax: 60,
    excludedCompanies: '', excludedKeywords: '', skipHeadhunters: true,
    recruiterActivity: ['today', 'threeDays'],
    experience: '', education: '', companySize: '', activeOnly: true,
    greeting: 'Hello! I am interested in this role and would love to discuss how I could contribute. Thank you!',
  },
};

export function mergeSettings(value) {
  const result = structuredClone(defaults);
  // Older v2 records stored this setting as a per-task cap.
  if (Number.isInteger(value?.boss?.totalLimit) && value.boss.totalLimit > 0) {
    result.boss.dailyLimit = value.boss.totalLimit;
  }
  // Older v2 records used a fixed wait. Preserve it as an equal-bound range.
  if (Number.isInteger(value?.global?.waitSeconds) && value.global.waitSeconds >= 0 && value.global.waitSeconds <= 86400) {
    result.global.waitMinSeconds = value.global.waitSeconds;
    result.global.waitMaxSeconds = value.global.waitSeconds;
  }
  for (const section of Object.keys(result)) {
    for (const key of Object.keys(result[section])) {
      const saved = value?.[section]?.[key];
      if (key === 'weekdays') {
        if (Array.isArray(saved) && saved.every(day => Number.isInteger(day) && day >= 0 && day <= 6)) result.global.weekdays = [...new Set(saved)];
        continue;
      }
      if (key === 'recruiterActivity') {
        if (Array.isArray(saved) && saved.every(status => status === 'week' || recruiterActivityOptions.includes(status))) {
          result.boss.recruiterActivity = [...new Set(saved.flatMap(status =>
            status === 'week' ? ['threeDays', 'weekRest'] : [status]))];
        }
        continue;
      }
      if (saved !== undefined && typeof saved === typeof result[section][key]) result[section][key] = saved;
    }
  }
  if (!['infinite', 'count'].includes(result.global.loopMode)) result.global.loopMode = 'infinite';
  if (!['allDay', 'window'].includes(result.global.scheduleMode)) result.global.scheduleMode = defaults.global.scheduleMode;
  for (const [key, { min }] of Object.entries(bossTimings)) {
    const value = result.boss[key];
    if (Number.isInteger(value) && value >= 0) {
      const step = key.endsWith('Ms') ? 1000 : 1;
      result.boss[key] = Math.max(min, Math.ceil(value / step) * step);
    }
  }
  return result;
}

// Preserve the old effective BOSS preferences; keep the v1 record as a backup.
export function migrateLegacySettings(value) {
  const global = value?.global ?? {};
  const boss = value?.boss ?? {};
  const migrated = { ...boss, excludedCompanies: global.excludedCompanies, excludedKeywords: global.excludedKeywords };
  if (boss.inheritGlobal !== false) {
    for (const key of ['keywords', 'cities', 'salaryMin', 'salaryMax', 'dailyLimit', 'intervalMin', 'intervalMax', 'greeting']) migrated[key] = global[key];
  } else if (Number.isFinite(global.dailyLimit) && Number.isFinite(boss.dailyLimit)) {
    migrated.dailyLimit = Math.min(global.dailyLimit, boss.dailyLimit);
  }
  return mergeSettings({ boss: migrated });
}

export async function loadSettings() {
  const stored = await chrome.storage.local.get([STORAGE_KEY, LEGACY_STORAGE_KEY]);
  if (stored[STORAGE_KEY]) return mergeSettings(stored[STORAGE_KEY]);
  return stored[LEGACY_STORAGE_KEY] ? migrateLegacySettings(stored[LEGACY_STORAGE_KEY]) : structuredClone(defaults);
}

export async function saveSettings(settings) {
  await chrome.storage.local.set({ [STORAGE_KEY]: settings });
}

export function validateSettings(settings) {
  const task = settings.global;
  const error = (section, field, messageKey) => ({ section, field, messageKey });
  if (!Array.isArray(task.weekdays) || task.weekdays.length === 0 || task.weekdays.some(day => !Number.isInteger(day) || day < 0 || day > 6)) return error('global', 'weekdays', 'weekdaysError');
  if (!['infinite', 'count'].includes(task.loopMode)) return error('global', 'loopMode', 'taskValueError');
  if (task.loopMode === 'count' && (!Number.isInteger(task.loopCount) || task.loopCount < 1 || task.loopCount > 100000)) return error('global', 'loopCount', 'loopCountError');
  for (const field of ['waitMinSeconds', 'waitMaxSeconds']) {
    if (!Number.isInteger(task[field]) || task[field] < 0 || task[field] > 86400) return error('global', field, 'waitError');
  }
  if (task.waitMinSeconds > task.waitMaxSeconds) return error('global', 'waitMaxSeconds', 'waitRangeError');
  if (!['allDay', 'window'].includes(task.scheduleMode)) return error('global', 'scheduleMode', 'taskValueError');
  if (task.scheduleMode === 'window') {
    for (const field of ['startTime', 'endTime']) {
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(task[field])) return error('global', field, 'timeError');
    }
    if (task.startTime === task.endTime) return error('global', 'endTime', 'sameTimeError');
  }
  const notifications = settings.notifications;
  if (notifications?.feishuEnabled && !isFeishuWebhook(notifications.feishuWebhook)) {
    return error('notifications', 'feishuWebhook', 'feishuWebhookError');
  }
  const rule = settings.boss;
  if (rule.enabled && (typeof rule.keywords !== 'string' || !rule.keywords.split(/[,，]/).some(keyword => keyword.trim()))) {
    return error('boss', 'keywords', 'titleKeywordsError');
  }
  for (const field of ['perRoundMin', 'perRoundMax', 'dailyLimit']) {
    if (!Number.isInteger(rule[field]) || rule[field] < 1 || rule[field] > 100000) return error('boss', field, 'applicationCountError');
  }
  if (rule.perRoundMin > rule.perRoundMax) return error('boss', 'perRoundMax', 'applicationRangeError');
  if (rule.filterUrl) {
    let url;
    try {
      url = new URL(rule.filterUrl);
    } catch {
      return error('boss', 'filterUrl', 'filterUrlError');
    }
    if (url.protocol !== 'https:' || !['www.zhipin.com', 'zhipin.com'].includes(url.host) ||
        url.username || url.password || url.pathname !== '/web/geek/jobs') {
      return error('boss', 'filterUrl', 'filterUrlError');
    }
  }
  for (const field of ['intervalMin', 'intervalMax']) {
    if (!Number.isInteger(rule[field]) || rule[field] < 5 || rule[field] > 3600) return error('boss', field, 'intervalBoundsError');
  }
  for (const [field, { min, max }] of Object.entries(bossTimings)) {
    const step = field.endsWith('Ms') ? 1000 : 1;
    if (!Number.isInteger(rule[field] / step) || rule[field] < min || rule[field] > max) return error('boss', field, 'bossTimingError');
  }
  for (const [min, max] of bossTimingRanges) {
    if (rule[min] > rule[max]) return error('boss', max, 'waitRangeError');
  }
  if (rule.intervalMin > rule.intervalMax) return error('boss', 'intervalMax', 'intervalError');
  return null;
}

// Device local time; inclusive start, exclusive end; supports overnight windows.
export function isWithinExecutionWindow(task, date = new Date()) {
  const days = task.weekdays ?? defaults.global.weekdays;
  const today = date.getDay();
  if (task.scheduleMode === 'allDay') return days.includes(today);
  const minutes = value => { const [hours, mins] = value.split(':').map(Number); return hours * 60 + mins; };
  const now = date.getHours() * 60 + date.getMinutes();
  const start = minutes(task.startTime), end = minutes(task.endTime);
  if (start < end) return days.includes(today) && now >= start && now < end;
  if (start > end) return (days.includes(today) && now >= start) || (days.includes((today + 6) % 7) && now < end);
  return false;
}

export function effectiveBossSettings(settings) {
  return structuredClone(settings.boss);
}

// Matches the sidebar order. Add platforms only when their configuration is supported.
export const PLATFORM_ORDER = Object.freeze(['boss', 'liepin', 'zhaopin', '51job', 'lagou']);
const SUPPORTED_PLATFORMS = new Set(['boss']);

export function isPlatformEnabled(settings, platformId) {
  return SUPPORTED_PLATFORMS.has(platformId) && settings?.[platformId]?.enabled === true;
}

// The future executor must re-check before visiting each platform, not only at task start.
export function enabledPlatformIds(settings) {
  return PLATFORM_ORDER.filter(platformId => isPlatformEnabled(settings, platformId));
}

// Draw a fresh inclusive integer interval after each completed non-final run.
export function randomWaitSeconds(task, random = Math.random) {
  const { waitMinSeconds: min, waitMaxSeconds: max } = task;
  if (!Number.isInteger(min) || !Number.isInteger(max) || min < 0 || max > 86400 || min > max) {
    throw new RangeError('Invalid task wait range');
  }
  return min + Math.floor(random() * (max - min + 1));
}

// Applied count belongs to this platform for the current local day.
// A remaining quota smaller than the minimum is allowed; never exceed the cap.
export function randomRoundApplications(platform, appliedCount = 0, random = Math.random) {
  if (platform.enabled !== true) return 0;
  const { perRoundMin: min, perRoundMax: max, dailyLimit: limit } = platform;
  if (![min, max, limit].every(value => Number.isInteger(value) && value >= 1 && value <= 100000) || min > max || !Number.isInteger(appliedCount) || appliedCount < 0) {
    throw new RangeError('Invalid platform application quota');
  }
  const remaining = Math.max(0, limit - appliedCount);
  if (remaining === 0) return 0;
  return Math.min(remaining, min + Math.floor(random() * (max - min + 1)));
}
