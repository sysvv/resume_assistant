const webhookPattern = /^https:\/\/open\.feishu\.cn\/open-apis\/bot\/v2\/hook\/[a-z0-9_-]+$/i;

export function isFeishuWebhook(value) {
  return typeof value === 'string' && webhookPattern.test(value.trim());
}

export async function sendFeishuNotification(webhook, text) {
  if (!isFeishuWebhook(webhook)) throw new Error('Webhook 地址无效');
  const sentAt = new Date().toLocaleString('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });
  const body = { msg_type: 'text', content: { text: `${sentAt}\n\n【简历助手】${text}` } };
  let response;
  try {
    response = await fetch(webhook.trim(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new Error('请求失败或超时');
  }
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const result = await response.json().catch(() => null);
  const code = result?.code ?? result?.StatusCode;
  if (code !== 0) throw new Error(Number.isInteger(code) ? `飞书错误码 ${code}` : '飞书返回了无法识别的响应');
}
