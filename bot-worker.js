// Послание от древних богов: сервер бота. Секрет в Settings: BOT_TOKEN. Переменная: APP_LINK
const P = {premium: {title: 'Премиум-печать', description: 'Имя получателя иероглифами в египетском пожелании', amount: 50}};
const CORS = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type'};
const json = (o, s = 200) => new Response(JSON.stringify(o), {status: s, headers: {'Content-Type': 'application/json', ...CORS}});
const RE = /^c-[0-9a-e][0-2][0-3]-[0-9a-f]{0,96}-[0-9a-f]{0,96}$/;
const HELP = '𓋹 Как отправить послание:\n1. Нажмите «Создать послание» внизу.\n2. Выберите бога, впишите имена и пожелание.\n3. Сломайте печать и отправьте ссылку близкому.\n\nКоманды:\n/start — начать\n/help — помощь\n/terms — условия\n/paysupport — помощь с оплатой';
async function tg(env, m, b) {
const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${m}`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(b)});
return r.json();
}
async function hmac(k, d) {
const key = await crypto.subtle.importKey('raw', k, {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
return new Uint8Array(await crypto.subtle.sign('HMAC', key, typeof d === 'string' ? new TextEncoder().encode(d) : d));
}
const hex = b => [...b].map(x => x.toString(16).padStart(2, '0')).join('');
const wsec = async env => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('wh' + env.BOT_TOKEN)))).slice(0, 48);
async function checkInit(s, token) {
if (!s) return null;
const p = new URLSearchParams(s);
const h = p.get('hash');
if (!h) return null;
p.delete('hash');
const dc = [...p.entries()].sort(([a], [b]) => a < b ? -1 : 1).map(([k, v]) => k + '=' + v).join('\n');
const sec = await hmac(new TextEncoder().encode('WebAppData'), token);
if (hex(await hmac(sec, dc)) !== h) return null;
if (Date.now() / 1000 - Number(p.get('auth_date') || 0) > 86400) return null;
try { return JSON.parse(p.get('user') || 'null'); } catch { return null; }
}
async function onUpdate(env, u) {
if (u.pre_checkout_query) {
const q = u.pre_checkout_query;
let ok = false;
try { const pr = P[JSON.parse(q.invoice_payload).p]; ok = !!pr && q.currency === 'XTR' && q.total_amount === pr.amount; } catch {}
await tg(env, 'answerPreCheckoutQuery', ok ? {pre_checkout_query_id: q.id, ok: true} : {pre_checkout_query_id: q.id, ok: false, error_message: 'Не удалось проверить заказ. Попробуйте ещё раз.'});
return;
}
const m = u.message;
if (!m) return;
const chat = m.chat.id;
if (m.successful_payment) {
const sp = m.successful_payment;
console.log('PAID', JSON.stringify({user: m.from && m.from.id, amount: sp.total_amount, charge: sp.telegram_payment_charge_id, payload: sp.invoice_payload}));
await tg(env, 'sendMessage', {chat_id: chat, text: '𓋹 Печать принята. Спасибо! Возвращайтесь в приложение и отправьте послание.'});
return;
}
const t = (m.text || '').trim();
if (t.startsWith('/start')) {
const c = t.split(' ')[1] || '';
const ok = RE.test(c);
await tg(env, 'sendMessage', {chat_id: chat, text: ok ? 'Вам пришло послание из Древнего Египта. Сломайте печать:' : 'Древние боги Египта передадут ваше новогоднее послание лично. Выберите бога, впишите имя — и получатель увидит, как проступают иероглифы.', reply_markup: {inline_keyboard: [[{text: ok ? '𓋹 Открыть послание' : '𓋹 Создать послание', url: env.APP_LINK + (ok ? '?startapp=' + c : '')}]]}});
return;
}
if (t.startsWith('/paysupport') || t.startsWith('/support')) {
await tg(env, 'sendMessage', {chat_id: chat, text: 'Если с оплатой что-то пошло не так, напишите здесь, что случилось, и приложите время покупки. Мы ответим и при необходимости вернём звёзды.'});
return;
}
if (t.startsWith('/terms')) {
await tg(env, 'sendMessage', {chat_id: chat, text: 'Премиум-печать — цифровая услуга: имя получателя иероглифами в египетском пожелании на открытке. Оплата в Telegram Stars. Если открытка не сформировалась, напишите /paysupport — вернём звёзды.'});
return;
}
await tg(env, 'sendMessage', {chat_id: chat, text: HELP, reply_markup: {inline_keyboard: [[{text: '𓋹 Создать послание', url: env.APP_LINK}]]}});
}
export default {
async fetch(req, env) {
const url = new URL(req.url);
if (req.method === 'OPTIONS') return new Response(null, {headers: CORS});
if (url.pathname === '/api/invoice' && req.method === 'POST') {
let b;
try { b = await req.json(); } catch { return json({error: 'bad json'}, 400); }
const user = await checkInit(b.initData, env.BOT_TOKEN);
if (!user) return json({error: 'auth'}, 403);
const pr = P[b.product];
if (!pr || !RE.test(b.code || '')) return json({error: 'bad request'}, 400);
const r = await tg(env, 'createInvoiceLink', {title: pr.title, description: pr.description, payload: JSON.stringify({p: b.product, u: user.id, c: b.code.slice(0, 40)}).slice(0, 128), provider_token: '', currency: 'XTR', prices: [{label: pr.title, amount: pr.amount}]});
if (!r.ok) return json({error: r.description || 'telegram'}, 502);
return json({link: r.result});
}
if (url.pathname === '/tg' && req.method === 'POST') {
if (req.headers.get('X-Telegram-Bot-Api-Secret-Token') !== await wsec(env)) return new Response('forbidden', {status: 403});
try { await onUpdate(env, await req.json()); } catch (e) { console.log('ERR', e.stack || e); }
return new Response('ok');
}
if (url.pathname === '/setup') {
const a = await tg(env, 'setWebhook', {url: url.origin + '/tg', secret_token: await wsec(env), allowed_updates: ['message', 'pre_checkout_query'], drop_pending_updates: true});
const c = await tg(env, 'setMyCommands', {commands: [{command: 'start', description: 'Отправить послание от богов'}, {command: 'help', description: 'Как это работает'}, {command: 'terms', description: 'Условия'}, {command: 'paysupport', description: 'Помощь с оплатой'}]});
return json({webhook: a, commands: c});
}
return new Response('Послание от древних богов: сервер работает.', {headers: {'Content-Type': 'text/plain; charset=utf-8'}});
}
};
