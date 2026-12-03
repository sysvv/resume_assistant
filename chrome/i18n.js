import { en, zh } from './translations.js';

export const LANGUAGE_KEY = 'resumeAssistant.language';
export const languages = ['en', 'zh_CN'];
let language = 'en';
export const getLanguage = () => language;
export function setLanguage(value) {
  language = languages.includes(value) ? value : 'en';
}
export function t(key, params = {}) {
  const message = language === 'zh_CN' ? (zh[key] ?? key) : (en[key] ?? key);
  return message.replace(/\{(\w+)\}/g, (match, name) => String(params[name] ?? match));
}
export async function loadLanguage() {
  const stored = await chrome.storage.local.get(LANGUAGE_KEY);
  setLanguage(stored[LANGUAGE_KEY]);
}
export async function saveLanguage(value) {
  const next = languages.includes(value) ? value : 'en';
  await chrome.storage.local.set({ [LANGUAGE_KEY]: next });
  setLanguage(next);
}
export function translatePage() {
  document.documentElement.lang = language === 'zh_CN' ? 'zh-CN' : 'en';
  document.querySelectorAll('[data-i18n]').forEach(element => {
    element.textContent = t(element.dataset.i18n);
  });
  document.querySelectorAll('[data-i18n-aria]').forEach(element => {
    element.setAttribute('aria-label', t(element.dataset.i18nAria));
  });
}
