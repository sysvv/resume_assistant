export const TASK_KEY = 'resumeAssistant.task';
export const TASK_LOG_KEY = 'resumeAssistant.taskLogs';
export const BOSS_DELIVERY_KEY = 'resumeAssistant.bossDailyDelivery';

export function localDay(now = new Date()) {
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].join('-');
}

function parseBossFilterUrl(filterUrl) {
  if (!filterUrl?.trim()) throw new Error('请先保存 BOSS 直聘的筛选链接。');
  let url;
  try {
    url = new URL(filterUrl);
  } catch {
    throw new Error('请输入 BOSS 直聘职位搜索页的 HTTPS 链接。');
  }
  if (url.protocol !== 'https:' || !['www.zhipin.com', 'zhipin.com'].includes(url.host) ||
      url.username || url.password || url.pathname !== '/web/geek/jobs') {
    throw new Error('请输入 BOSS 直聘职位搜索页的 HTTPS 链接。');
  }
  return url;
}

export function bossSearches({ filterUrl, keywords }) {
  const base = parseBossFilterUrl(filterUrl);
  const terms = keywords.split(/[,，]/).map(keyword => keyword.trim()).filter(Boolean);
  if (!terms.length) return [{ url: base.href, keyword: base.searchParams.get('query') ?? '' }];
  return terms.map(keyword => {
    const url = new URL(base);
    url.searchParams.set('query', keyword);
    return { url: url.href, keyword };
  });
}

export const BOSS_LOGIN_CHECK_URL = 'https://www.zhipin.com/web/geek/recommend?ka=header-personal';

export function bossLoginState(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !['www.zhipin.com', 'zhipin.com'].includes(url.host)) return 'unknown';
    const path = url.pathname.replace(/\/$/, '');
    if (path === '/web/user') return 'login-required';
    if (path === '/web/geek/recommend') return 'ready';
  } catch {
    return 'unknown';
  }
  return 'unknown';
}

export function randomBossVisits({ perRoundMin, perRoundMax }, random = Math.random) {
  return perRoundMin + Math.floor(random() * (perRoundMax - perRoundMin + 1));
}

export function nextBossVisit({ searches, keywordIndex = 0, searchIndex, roundVisits }) {
  if (searchIndex + 1 < roundVisits) return { keywordIndex, searchIndex: searchIndex + 1, roundVisits };
  if (keywordIndex + 1 < searches.length) {
    return { keywordIndex: keywordIndex + 1, searchIndex: 0, roundVisits: null };
  }
  return null;
}
