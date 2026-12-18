// Послание от древних богов — сервер бота (Cloudflare Worker)
// Секреты задаются в настройках воркера (Settings → Variables and Secrets):
//   BOT_TOKEN      — токен от @BotFather (тип Secret)
//   SETUP_KEY      — любое длинное случайное слово (тип Secret), нужно один раз для /setup
// Обычные переменные:
//   APP_LINK       — https://t.me/poslanie_bogov_bot

const PRODUCTS = {
  premium: { title: 'Премиум-печать', description: 'Имя получателя иероглифами в царском картуше', amount: 50 },
};

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', ...CORS } });

async function tg(env, method, body) {
  const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return r.json();
}

async function hmac(key, data) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, typeof data === 'string' ? new TextEncoder().encode(data) : data));
}
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');

// Проверка подписи initData мини-приложения (документация Telegram: Validating data received via the Mini App)
async function checkInitData(initData, botToken) {
  if (!initData) return null;
  const p = new URLSearchParams(initData);
  const hash = p.get('hash');
  if (!hash) return null;
  p.delete('hash');
  const dataCheck = [...p.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = await hmac(new TextEncoder().encode('WebAppData'), botToken);
  if (hex(await hmac(secret, dataCheck)) !== hash) return null;
  const authDate = Number(p.get('auth_date') || 0);
  if (Date.now() / 1000 - authDate > 86400) return null;
  try { return JSON.parse(p.get('user') || 'null'); } catch { return null; }
}

const CODE_RE = /^c-[0-6][0-2][01]-[0-9a-f]{0,96}-[0-9a-f]{0,96}$/;

async function handleUpdate(env, u) {
  // Перед списанием звёзд Telegram спрашивает подтверждение: ответить нужно за 10 секунд
  if (u.pre_checkout_query) {
    const q = u.pre_checkout_query;
    let ok = false;
    try {
      const pl = JSON.parse(q.invoice_payload);
      const pr = PRODUCTS[pl.p];
      ok = !!pr && q.currency === 'XTR' && q.total_amount === pr.amount;
    } catch {}
    await tg(env, 'answerPreCheckoutQuery', ok
      ? { pre_checkout_query_id: q.id, ok: true }
      : { pre_checkout_query_id: q.id, ok: false, error_message: 'Не удалось проверить заказ. Попробуйте ещё раз.' });
    return;
  }
  const m = u.message;
  if (!m) return;
  const chat = m.chat.id;
  if (m.successful_payment) {
    const sp = m.successful_payment;
    console.log('PAID', JSON.stringify({ user: m.from?.id, amount: sp.total_amount, charge: sp.telegram_payment_charge_id, payload: sp.invoice_payload }));
    await tg(env, 'sendMessage', { chat_id: chat, text: '𓋹 Печать принята. Спасибо! Возвращайтесь в приложение и отправьте послание.' });
    return;
  }
  const text = (m.text || '').trim();
  if (text.startsWith('/start')) {
    const param = text.split(' ')[1] || '';
    const url = env.APP_LINK + (CODE_RE.test(param) ? `?startapp=${param}` : '');
    await tg(env, 'sendMessage', {
      chat_id: chat,
      text: CODE_RE.test(param)
        ? 'Вам пришло послание из Древнего Египта. Сломайте печать:'
        : 'Древние боги Египта передадут ваше новогоднее послание лично. Выберите бога, впишите имя — и получатель увидит, как проступают иероглифы.',
      reply_markup: { inline_keyboard: [[{ text: CODE_RE.test(param) ? '𓋹 Открыть послание' : '𓋹 Призвать богов', url }]] },
    });
    return;
  }
  if (text.startsWith('/paysupport') || text.startsWith('/support')) {
    await tg(env, 'sendMessage', { chat_id: chat, text: 'Если с оплатой что-то пошло не так, напишите здесь, что случилось, и приложите время покупки. Мы ответим и при необходимости вернём звёзды.' });
    return;
  }
  if (text.startsWith('/terms')) {
    await tg(env, 'sendMessage', { chat_id: chat, text: 'Премиум-печать — цифровая услуга: имя получателя иероглифами в картуше на открытке. Оплата в Telegram Stars. Если открытка не сформировалась, напишите /paysupport — вернём звёзды.' });
  }
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });

    // Мини-приложение просит ссылку на оплату звёздами
    if (url.pathname === '/api/invoice' && req.method === 'POST') {
      let body;
      try { body = await req.json(); } catch { return json({ error: 'bad json' }, 400); }
      const user = await checkInitData(body.initData, env.BOT_TOKEN);
      if (!user) return json({ error: 'auth' }, 403);
      const pr = PRODUCTS[body.product];
      if (!pr || !CODE_RE.test(body.code || '')) return json({ error: 'bad request' }, 400);
      const r = await tg(env, 'createInvoiceLink', {
        title: pr.title,
        description: pr.description,
        payload: JSON.stringify({ p: body.product, u: user.id, c: body.code.slice(0, 40) }).slice(0, 128),
        provider_token: '',
        currency: 'XTR',
        prices: [{ label: pr.title, amount: pr.amount }],
      });
      if (!r.ok) return json({ error: r.description || 'telegram' }, 502);
      return json({ link: r.result });
    }

    // Обновления от Telegram
    if (url.pathname === '/tg' && req.method === 'POST') {
      if (req.headers.get('X-Telegram-Bot-Api-Secret-Token') !== env.SETUP_KEY) return new Response('forbidden', { status: 403 });
      try { await handleUpdate(env, await req.json()); } catch (e) { console.log('ERR', e.stack || e); }
      return new Response('ok');
    }

    // Однократная настройка: открыть https://<воркер>/setup?key=<SETUP_KEY>
    if (url.pathname === '/setup') {
      if (url.searchParams.get('key') !== env.SETUP_KEY) return new Response('forbidden', { status: 403 });
      const a = await tg(env, 'setWebhook', {
        url: `${url.origin}/tg`,
        secret_token: env.SETUP_KEY,
        allowed_updates: ['message', 'pre_checkout_query'],
        drop_pending_updates: true,
      });
      const b = await tg(env, 'setMyCommands', {
        commands: [
          { command: 'start', description: 'Отправить послание от богов' },
          { command: 'terms', description: 'Условия' },
          { command: 'paysupport', description: 'Помощь с оплатой' },
        ],
      });
      const me = await tg(env, 'getMe', {});
      return json({ webhook: a, commands: b, bot: me.result?.username });
    }

    return new Response('Послание от древних богов: сервер работает.', { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  },
};
