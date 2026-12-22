export function createTelegram(env) {
  const token = env.TELEGRAM_BOT_TOKEN;

  async function tg(method, params = {}) {
    if (!token) throw new Error('TELEGRAM_BOT_TOKEN secret is not set');
    if ((method === 'sendMessage' || method === 'sendPhoto') && !params.parse_mode) {
      params = { ...params, parse_mode: 'HTML' };
    }
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    const data = await res.json();
    if (!data.ok) throw new Error(`${method}: ${data.description}`);
    return data.result;
  }

  return { tg };
}
