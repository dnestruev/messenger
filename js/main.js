import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_KEY, VAPID_PUBLIC_KEY } from '../config.js?v=20270102013500';
import * as CONFIG from '../config.js?v=20270102013500';
import * as E2E from './crypto.js?v=20270102013500';
import { createNet } from './net.js?v=20270102013500';
import { qrSvg } from './qr.js?v=20270102013500';
import { findEmbed } from './embeds.js?v=20270102013500';
import { STICKERS, stickerSvg, stickerLabel } from './stickers.js?v=20270102013500';
import { renderMarkdown, stripMarkdown } from './md.js?v=20270102013500';
import { fileText } from './filetext.js?v=20270102013500';
import { GIFT_INFO, giftUrl } from './gifts.js?v=20270102013500';
import { DEFAULT_ICE_SERVERS, loadIceConfiguration, describeCandidates, selectedRoute } from './calls.js?v=20270102013500';

/* =====================================================================
   Утилиты
   ===================================================================== */
const $ = (id) => document.getElementById(id);
const SVG_NS = 'http://www.w3.org/2000/svg';
const BUCKET = 'chat-images';
const HUES = [230, 265, 300, 340, 15, 40, 150, 185];
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
/** Версия iOS: [15, 8] (null — не iPhone или не определили) */
const iosVersion = (() => { const m = navigator.userAgent.match(/OS (\d+)_(\d+)/); return isIOS && m ? [+m[1], +m[2]] : null; })();
const uuid = () => crypto.randomUUID ? crypto.randomUUID()
  : ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, (c) => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));

/* Высота экрана. На iPhone клавиатура и панели Safari не уменьшают 100vh, из-за этого всё «едет».
   Берём реальную видимую высоту и не даём Safari прокручивать страницу целиком. */
(function fitViewport() {
  const vv = window.visualViewport;
  const fit = () => {
    const m = $('messages');
    const atBottom = m && m.scrollHeight - m.scrollTop - m.clientHeight < 120;   // клавиатура не должна прятать последние сообщения
    if (atBottom) requestAnimationFrame(() => { m.scrollTop = m.scrollHeight; });
    document.documentElement.style.setProperty('--app-h', Math.round(vv ? vv.height : window.innerHeight) + 'px');
    if (window.scrollY || window.scrollX) window.scrollTo(0, 0);
  };
  fit();
  (vv || window).addEventListener('resize', fit);
  if (vv) vv.addEventListener('scroll', fit);
  window.addEventListener('orientationchange', () => setTimeout(fit, 350));
})();

/** Создать элемент: h('div', { class: 'x', text: '…', onclick }, ...дети) */
/** Кнопка с запросом к серверу: пока он идёт, второе нажатие не проходит (было: «Начислить» и «Продать» уходили дважды) */
function guardClick(fn) {
  return function (e) {
    const btn = e.currentTarget;
    if (btn.dataset.busy) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    const r = fn.call(this, e);
    if (r && typeof r.then === 'function') {
      btn.dataset.busy = '1'; btn.classList.add('busy');
      const wasDisabled = btn.disabled; btn.disabled = true;
      const done = () => { delete btn.dataset.busy; btn.classList.remove('busy'); if (!wasDisabled && btn.isConnected) btn.disabled = false; };
      r.then(done, done);
    }
    return r;
  };
}
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'style') Object.assign(el.style, v);
    else if (k === 'vars') for (const [n, val] of Object.entries(v)) el.style.setProperty(n, val);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'onclick' && tag === 'button') el.addEventListener('click', guardClick(v));
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}
function icon(name) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'i');
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', '#i-' + name);
  svg.append(use);
  return svg;
}
function setIcon(button, name) { button.querySelector('use')?.setAttribute('href', '#i-' + name); }

function say(el, text, kind = 'err') {
  if (typeof el === 'string') el = $(el);
  if (!el) return;
  el.textContent = text || '';
  el.className = 'note' + (text ? ' ' + kind : '');
}
const ts = (x) => (x ? Date.parse(x) : 0);
const byTime = (a, b) => ts(a.created_at) - ts(b.created_at);
function plural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}
const fmtDur = (sec) => { sec = Math.max(0, Math.round(sec || 0)); return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); };
// Форматтеры создаём один раз: toLocale…String на каждый вызов заново собирает их и заметно тормозит длинную ленту
const FMT_TIME = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' });
const FMT_SHORT = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' });
const FMT_DAY = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' });
const timeOf = (iso) => FMT_TIME.format(new Date(iso));
const shortDate = (iso) => FMT_SHORT.format(new Date(iso));
function shortTime(iso) {
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString() ? timeOf(iso) : shortDate(iso);
}
const dayOf = (iso) => FMT_DAY.format(new Date(iso));
const hueOf = (text = '') => { let h = 0; for (const ch of text) h = (h * 31 + ch.charCodeAt(0)) % 360; return h; };
const parseNicks = (s) => s.split(/[\s,;]+/).map((x) => x.replace(/^@/, '').toLowerCase()).filter(Boolean);
const isDesktop = () => matchMedia('(min-width: 721px)').matches;

function humanError(err) {
  const m = (err && err.message) || String(err);
  const rules = [
    [/Invalid login credentials/i, 'Неверный email или пароль'],
    [/Email not confirmed/i, 'Сначала подтвердите email по ссылке из письма'],
    [/already registered/i, 'Этот email уже зарегистрирован'],
    [/rate limit/i, 'Слишком много попыток, подождите немного'],
    [/Failed to fetch|NetworkError/i, 'Нет связи с сервером. Проверьте интернет'],
    [/should be different/i, 'Новый пароль совпадает со старым'],
    [/Password should be/i, 'Пароль слишком короткий: нужно от 6 символов'],
    [/group limit reached/i, 'Достигнут лимит групп. С Плюсом можно до 100 групп'],
    [/group is full/i, 'Группа заполнена. С Плюсом у создателя группы — до 500 человек'],
    [/frame needs plus/i, 'Рамки доступны только с Плюсом'],
    [/only partners can gift/i, 'Дарить Плюс могут только партнёры с работающим узлом'],
    [/gift limit reached/i, 'Можно подарить Плюс только 5 друзьям'],
    [/cannot gift yourself/i, 'Себе подарить нельзя'],
    [/Database error saving new user/i, 'Этот ник только что заняли — выберите другой'],
    [/Unable to validate email|invalid format/i, 'Проверьте email: похоже, в нём опечатка'],
    [/too many nodes/i, 'На один аккаунт — не больше 3 узлов (снять предел может создатель)'],
    [/stale key/i, 'Ключ чата обновился — попробуйте ещё раз'],
    [/bad turn urls/i, 'Адрес TURN должен выглядеть так: turn:сервер:порт'],
    [/too many turn servers/i, 'Можно добавить не больше 2 TURN-серверов'],
    [/empty turn login/i, 'Укажите логин и пароль TURN'],
    [/moderators ban for/i, 'Модератор может банить только на срок от 1 до 7 дней'],
    [/cannot ban your level/i, 'Нельзя банить себя и тех, кто равен или старше по правам'],
    [/cannot ban a creator/i, 'Создателя забанить нельзя'],
    [/ban was set by someone higher/i, 'Этот бан поставил старший — снять или изменить его может только он или создатель'],
    [/premium only/i, 'Это доступно только с Премиумом'],
    [/frame needs premium/i, 'Эта рамка — только с Премиумом'],
    [/bad premium term/i, 'Премиум оформляется на месяц или на год'],
    [/limited sold out/i, 'Этот статус уже разобрали — посмотрите во вкладке «С рук»'],
    [/no spins left/i, 'Попытки кончились. Бесплатные появятся в полночь по Москве — или докупи крутки'],
    [/fortune is over/i, 'Ивент «Фортуна» уже закончился'],
    [/bad spins count/i, 'Укажи, сколько круток купить: от 1 до 10 000'],
    [/order already pending/i, 'Ваша заявка на этот статус уже ждёт проверки'],
    [/too many pending orders/i, 'У вас уже 3 заявки на проверке — дождитесь ответа'],
    [/bad proof/i, 'Напишите, как найти ваш донат: ссылку или имя и время (от 5 до 300 символов)'],
    [/item reserved/i, 'На этот экземпляр уже есть заявка — дождитесь решения'],
    [/not for sale/i, 'Этот статус сейчас не продаётся — обновите список'],
    [/own item/i, 'Это ваш собственный статус'],
    [/listing changed/i, 'Этот экземпляр уже не продаётся'],
    [/bad price/i, 'Цена — от 100 до 10 000 000 ₽'],
    [/total below sold/i, 'Тираж не может быть меньше, чем уже продано'],
    [/only creators/i, 'Недостаточно прав (или срок прав модератора закончился)'],
    [/user is banned|banned/i, 'Аккаунт заблокирован'],
    [/username taken/i, 'Этот ник занят'],
    [/bad username/i, 'Ник: латиница, цифры и _, от 3 до 24 символов'],
    [/username change too soon: ([\d.]+)/i, 'Ник можно менять раз в 30 дней — следующий раз с $1'],
    [/order not pending|order not found/i, 'Эту заявку уже обработали — обновите список'],
    [/item not found/i, 'Этот экземпляр уже не ваш или продан — обновите список'],
    [/no such limited/i, 'Такого статуса нет'],
    [/user not found or is a creator/i, 'Нет такого человека (или это создатель)'],
    [/user not found/i, 'Нет человека с таким ником'],
    [/not signed in/i, 'Вы вышли из аккаунта — войдите снова'],
    [/cannot chat with yourself/i, 'Себе можно писать в «Избранное»'],
    [/not a member/i, 'Вы не состоите в этом чате'],
    [/not a group/i, 'Это не группа'],
    [/^blocked$|\bblocked\b/i, 'Переписка недоступна: кто-то из вас заблокировал другого'],
    [/empty title/i, 'Название не может быть пустым'],
    [/too many pins/i, 'Закрепить можно не больше 10 чатов'],
    [/creators can only assign testers|role can only be changed by a creator/i, 'Это может только создатель'],
    [/creator is already above moderators/i, 'Создатель и так выше модераторов'],
    [/bad moderator level/i, 'Неверный уровень модератора'],
    [/bad donate url/i, 'Ссылка на донаты должна начинаться с https://'],
    [/only own badges/i, 'Этот значок можно поставить только себе'],
    [/bad badge/i, 'Такого значка нет'],
    [/missing email or phone/i, 'Впишите email'],
    [/too many call reports/i, 'Слишком много отчётов о звонках, подождите немного'],
    [/exam answer missing (\d+)/i, 'У вопроса $1 не отмечен правильный ответ'],
    [/bad exam question (\d+)/i, 'Вопрос $1: нужен текст и от 2 до 6 вариантов'],
    [/bad exam questions/i, 'Нужно от 1 до 100 вопросов, у каждого 2–6 вариантов'],
    [/bad exam title/i, 'Впишите название теста'],
    [/exam text too long/i, 'Задача или решение слишком длинные'],
    [/exam template in use/i, 'Этот тест уже запускали — удалить нельзя (можно изменить)'],
    [/exam missed/i, 'Срок начать тест уже прошёл'],
    [/exam time is over/i, 'Время на тест вышло — сохранено то, что успели'],
    [/exam already submitted/i, 'Тест уже сдан'],
    [/exam not started/i, 'Сначала начните тест'],
    [/exam not found|no such exam/i, 'Теста нет'],
    [/bad exam deadline/i, 'Срок — от 1 до 720 часов'],
    [/bad exam time/i, 'Время на тест — от 5 до 600 минут'],
    [/no such gift/i, 'Такого подарка нет'],
    [/gift sold out/i, 'Эти подарки закончились — весь тираж разобран'],
    [/gift not found/i, 'Подарок не найден'],
    [/gift message too long/i, 'Подпись — до 200 символов'],
    [/node already registered/i, 'Этот узел уже подключён'],
    [/only the text can be edited/i, 'Изменить можно только текст'],
    [/username cannot be changed/i, 'Ник меняется только через «Сменить» в профиле'],
  ];
  for (const [re, text] of rules) if (re.test(m)) return m.replace(new RegExp('^.*?' + re.source + '.*$', re.flags.replace('g', '') + 's'), text);
  if (/(user_keys|key_backups|conversation_keys|messages_e2ee|last_ct|my_chats|conversation)/i.test(m)
      && /(not find|does not exist|schema cache)/i.test(m)) return 'База не обновлена: запустите SQL-обновления в Supabase';
  return m;
}

if (SUPABASE_URL.includes('ВАШ') || SUPABASE_KEY.includes('ВАШ')) {
  $('configWarn').hidden = false;
  throw new Error('config.js не заполнен');
}
const sb = createClient(SUPABASE_URL, SUPABASE_KEY);
const net = createNet(sb);

/* =====================================================================
   Состояние
   ===================================================================== */
const state = {
  me: null,                 // { id, email }
  people: new Map(),        // id -> { username, display_name, avatar_hue }
  chats: new Map(),         // id -> строка из my_chats() + last_p, keyWarn
  history: new Map(),       // id чата -> [сообщения]
  images: new Map(),        // путь -> blob: ссылка на расшифрованное фото
  activeId: null,
  channel: null,
  blocked: new Set(),       // кого я заблокировал
  reads: new Map(),         // id участника -> last_read_at (для открытого чата)
  showArchive: false,
  compose: null,            // { mode: 'reply' | 'edit', msg }
  more: new Map(),          // id чата -> есть ли более ранние сообщения
  typing: { channel: null, until: 0, sentAt: 0, timer: null },
  perks: new Map(),         // id -> 'partner' | 'plus' (награды за узел-партнёр)
  premium: new Map(),       // id -> цвет ника: у кого сейчас Премиум
  tiers: new Map(),         // id партнёра -> 'bronze' | 'silver' | 'gold'
  badges: new Map(),        // id → Map(значок → выдан вручную): «Связь», донатер, значки от создателя
  settings: {},             // общие настройки: donate_url, donate_text
  seen: new Map(),          // chatId -> Set: какие сообщения уже показаны (новые появляются с анимацией)
  online: new Set(),        // кто сейчас в сети (Realtime Presence)
  lastSeen: new Map(),      // id -> { at: Date|null, recently }
  hideSeen: false,
  reactions: new Map(),     // id сообщения -> Map(id человека -> эмодзи)
  shown: new Map(),         // id чата -> сколько последних сообщений нарисовано
};
const keys = {
  priv: null,               // мой секретный ключ (неизвлекаемый)
  fp: null,                 // отпечаток моего публичного ключа
  chat: new Map(),          // '<id чата>:<версия>' -> ключ AES-GCM
  pub: new Map(),           // id пользователя -> { jwk, fp }
  trusted: {},              // id пользователя -> отпечаток, которому доверяем (на этом устройстве)
  sign: null,               // мой ключ подписи (неизвлекаемый)
  verify: new Map(),        // id пользователя -> ключ проверки подписи
};

/* =====================================================================
   Оформление и настройки устройства
   ===================================================================== */
const prefs = { style: 'classic', mode: 'auto', sound: true, notify: false, accent: null, plus: false };
try {
  const saved = JSON.parse(localStorage.getItem('prefs') || '{}');
  if (saved.theme && !saved.mode) saved.mode = saved.theme;   // старый формат
  Object.assign(prefs, saved);
} catch {}
/** localStorage без исключений: в приватном режиме Safari и при переполнении он бросает ошибку */
function lsGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); } catch {} }
const savePrefs = () => { try { localStorage.setItem('prefs', JSON.stringify(prefs)); } catch {} };
const darkQuery = matchMedia('(prefers-color-scheme: dark)');
const resolvedMode = () => (prefs.mode === 'auto' ? (darkQuery.matches ? 'dark' : 'light') : prefs.mode);

const PLUS_STYLES = ['paper', 'neon'];
const PREMIUM_STYLES = ['sunset', 'abyss'];
function applyTheme() {
  const root = document.documentElement;
  const plus = prefs.plus;                                  // запоминаем, чтобы тема не мигала при запуске
  root.dataset.style = (!plus && PLUS_STYLES.includes(prefs.style)) || (!prefs.premium && PREMIUM_STYLES.includes(prefs.style)) ? 'classic' : prefs.style;
  root.dataset.mode = resolvedMode();
  if (plus && prefs.accent != null) {
    const dark = resolvedMode() === 'dark';
    root.style.setProperty('--accent', `hsl(${prefs.accent} 72% ${dark ? 60 : 50}%)`);
    root.style.setProperty('--accent-soft', `hsl(${prefs.accent} ${dark ? '35% 18%' : '85% 94%'})`);
  } else { root.style.removeProperty('--accent'); root.style.removeProperty('--accent-soft'); }
  setIcon($('modeBtn'), resolvedMode() === 'dark' ? 'sun' : 'moon');
  const bg = getComputedStyle(root).getPropertyValue('--surface').trim();
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg || '#ffffff');
}
darkQuery.addEventListener('change', () => { if (prefs.mode === 'auto') applyTheme(); });
applyTheme();
/** Плавная смена темы: цвета перетекают, а не прыгают */
function smoothTheme(fn) {
  const root = document.documentElement;
  root.classList.add('theming');
  fn();
  clearTimeout(smoothTheme.t);
  smoothTheme.t = setTimeout(() => root.classList.remove('theming'), 450);
}
$('modeBtn').onclick = () => smoothTheme(() => { prefs.mode = resolvedMode() === 'dark' ? 'light' : 'dark'; savePrefs(); applyTheme(); });

/* =====================================================================
   Приложение (PWA)
   ===================================================================== */
let swReg = null;
let installPrompt = null;
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').then((r) => { swReg = r; }).catch(() => {});
  navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.open && state.me) openChat(e.data.open); });
}
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; });

/* =====================================================================
   Окна
   ===================================================================== */
let modalLocked = false;
let modalOnClose = null;
/* Вкладки: Чаты · Фортуна · Магазин · Темы · Админка. На вкладке кроме «Чатов» окна рисуются прямо на странице. */
const page = { tab: 'chats', rootTitle: null, expectRoot: false, back: null, sub: null, mem: {} };
const pageMode = (overlay, locked) => page.tab !== 'chats' && !overlay && !locked && !$('modalRoot').children.length;
function openModal({ title, locked = false, onClose = null, overlay: asOverlay = false }, ...body) {
  const prev = modalOnClose; modalOnClose = null; prev?.();
  modalOnClose = onClose;
  if (pageMode(asOverlay, locked)) {
    modalLocked = false;
    if (page.expectRoot) { page.rootTitle = title; page.expectRoot = false; }
    const root = title === page.rootTitle;
    const view = $('pageView');
    const box = h('div', { class: 'modal page-body' + (root ? '' : ' page-sub') }, ...body);
    if (root) page.sub = null;
    view.replaceChildren(h('header', { class: 'page-head', dataset: { root: root ? '1' : '' } },
      h('button', { class: 'icon-btn page-back', type: 'button', title: 'Назад', onclick: () => pageBack() }, icon('back')),
      h('h2', { class: 'page-title', text: title })), box);
    syncBack();
    view.scrollTop = 0;
    saveNav();
    return box;
  }
  modalLocked = locked;
  const head = h('div', { class: 'modal-head' }, h('h3', { text: title }),
    locked ? null : h('button', { class: 'icon-btn', title: 'Закрыть', onclick: closeModal }, icon('close')));
  const overlay = h('div', { class: 'overlay' }, h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' }, head, ...body));
  if (!locked) overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) closeModal(); });
  $('modalRoot').replaceChildren(overlay);
  return overlay;
}
function closeModal() {
  const onPage = !$('modalRoot').children.length && page.tab !== 'chats';
  modalLocked = false; $('modalRoot').replaceChildren(); const f = modalOnClose; modalOnClose = null; f?.();
  if (onPage) showTab(page.tab);                            // «закрыть» на странице — вернуться к началу вкладки
}
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  document.querySelector('.lightbox')?.remove();
  closeMenu();
  if ($('modalRoot').children.length) { if (!modalLocked) closeModal(); }
  else if (page.tab !== 'chats' && (document.querySelector('.page-sub') || page.back)) pageBack();
  else if (state.compose) setCompose(null);
});
const section = (title, ...kids) => h('div', { class: 'section' }, title ? h('div', { class: 'section-title', text: title }) : null, ...kids);
const note = () => h('p', { class: 'note', role: 'status' });
const toggle = (checked, onchange) => h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked, onchange }), h('span'));
function segmented(options, value, onpick) {
  const wrap = h('div', { class: 'segmented' });
  for (const [val, label] of options) {
    wrap.append(h('button', {
      type: 'button', class: val === value ? 'on' : '', text: label,
      onclick: () => { wrap.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.textContent === label)); onpick(val); },
    }));
  }
  return wrap;
}

/* =====================================================================
   Люди и аватары
   ===================================================================== */
let PROFILE_COLUMNS = 'id, username, display_name, avatar_hue, role, frame, avatar_path';
/** Запрос профилей; если база ещё без аватарок (update-8) — повторяем без этой колонки */
PROFILE_COLUMNS += ', hidden_badges';
const FULL_PROFILE_COLUMNS = PROFILE_COLUMNS;
async function selectProfiles(build) {
  if (PROFILE_COLUMNS !== FULL_PROFILE_COLUMNS) {          // база могла обновиться, пока приложение открыто
    const full = await build(sb.from('profiles').select(FULL_PROFILE_COLUMNS));
    if (!full.error) { PROFILE_COLUMNS = FULL_PROFILE_COLUMNS; return full; }
  }
  let r = await build(sb.from('profiles').select(PROFILE_COLUMNS));
  for (const col of ['hidden_badges', 'avatar_path']) {      // колонки ещё нет в базе — обходимся без неё
    if (r.error && new RegExp(col).test(r.error.message || '')) {
      PROFILE_COLUMNS = PROFILE_COLUMNS.replace(', ' + col, '');
      r = await build(sb.from('profiles').select(PROFILE_COLUMNS));
    }
  }
  return r;
}
async function loadPeople(ids) {
  const missing = [...new Set(ids)].filter((id) => id && !state.people.has(id));
  if (!missing.length) return;
  const { data } = await selectProfiles((q) => q.in('id', missing));
  for (const p of data || []) state.people.set(p.id, p);
}
/** Свежий профиль одного человека (перед показом его профиля) */
async function refreshPerson(id) {
  const { data } = await selectProfiles((q) => q.eq('id', id).maybeSingle());
  if (data) state.people.set(id, data);
}
/** Профиль любого человека: фото крупно, ник, «Написать» */
async function openUserProfile(uid, backTo = null) {
  if (uid === state.me.id) return openProfile();
  await refreshPerson(uid);
  const msg = note();
  openModal({ title: 'Профиль' },
    h('div', { class: 'profile-head' }, zoomAvatar(userAvatar(uid, 'lg'), uid),
      h('div', { class: 'profile-name', text: nameOf(uid) }), h('div', { class: 'name-line' }, roleBadge(uid)), h('div', { class: 'profile-nick', text: nickOf(uid) })),
    msg,
    h('div', { class: 'inline profile-actions' },
      h('button', { class: 'btn btn-primary', onclick: async () => { closeModal(); await openDirectByNick(state.people.get(uid)?.username); } }, icon('chat'), 'Написать'),
      gifts.off ? null : h('button', { class: 'btn btn-gift', type: 'button', onclick: () => giftDialog(state.people.get(uid)?.username) }, icon('gift'), 'Подарить')),
    giftsShelf(uid, false),
    backTo ? h('button', { class: 'btn btn-block', text: 'Назад к группе', onclick: () => openChatInfo(backTo) }) : null);
}

/** Освежить профили всех, кого знаем: имена, роли, рамки меняются без перезапуска. */
async function refreshPeople() {
  const ids = [...state.people.keys()];
  let changed = false;
  for (let i = 0; i < ids.length; i += 100) {
    const { data } = await selectProfiles((q) => q.in('id', ids.slice(i, i + 100)));
    for (const p of data || []) {
      const old = state.people.get(p.id);
      if (!old || ['username', 'display_name', 'avatar_hue', 'role', 'frame', 'avatar_path'].some((k) => old[k] !== p[k])) changed = true;
      state.people.set(p.id, p);
    }
  }
  return changed;
}
const nameOf = (id) => { const p = state.people.get(id); return p ? (p.display_name || p.username) : '…'; };
const nickOf = (id) => '@' + (state.people.get(id)?.username || '');
const hueOfUser = (id) => { const p = state.people.get(id) || {}; return p.avatar_hue ?? hueOf(p.username); };

const AVATAR_BUCKET = 'avatars';
const avatarUrl = (path) => (path ? `${SUPABASE_URL}/storage/v1/object/public/${AVATAR_BUCKET}/${path}` : null);
const photoOf = (id) => avatarUrl(state.people.get(id)?.avatar_path);
/** Картинка авы не загрузилась (сеть моргнула, приложение было в фоне) — показываем букву
 *  и пробуем ещё: через 2, 5, 15, 30, 60 с и при возврате в приложение / появлении сети. */
const AVATAR_RETRY = [2000, 5000, 15000, 30000, 60000];
const avatarWaiting = new Set();
function avatarRetry(img, url) {
  img.hidden = true;
  img.parentNode?.classList.remove('has-photo');
  const n = img._tries = (img._tries || 0) + 1;
  avatarWaiting.add(img);
  if (n > AVATAR_RETRY.length) return;
  setTimeout(() => avatarReload(img, url), AVATAR_RETRY[n - 1]);
}
function avatarReload(img, url) {
  if (!img.isConnected) { avatarWaiting.delete(img); return; }
  if (!img.hidden) return;
  img._url = img._url || url;
  img.src = img._url + (img._url.includes('?') ? '&' : '?') + 'r=' + Date.now();
}
function avatarRetryAll() {
  for (const img of avatarWaiting) { if (!img.isConnected || !img.hidden) avatarWaiting.delete(img); else { img._tries = 0; avatarReload(img, img._url || img.src.replace(/[?&]r=\d+$/, '')); } }
}
window.addEventListener('online', avatarRetryAll);
document.addEventListener('visibilitychange', () => { if (!document.hidden) avatarRetryAll(); });
function avatar(label, hue, size = '', badge = null, extra = '', photo = null) {
  return h('span', { class: ['avatar', size, extra, photo && 'has-photo'].filter(Boolean).join(' '), vars: { '--h': hue } }, (label || '?')[0].toUpperCase(),
    photo ? h('img', { class: 'avatar-img', src: photo, alt: '', decoding: 'sync', draggable: false,
      onload: (e) => { e.target.hidden = false; e.target.parentNode?.classList.add('has-photo'); },
      onerror: (e) => avatarRetry(e.target, photo) }) : null,
    badge ? h('span', { class: 'badge' }, icon(badge)) : null);
}
const roleOf = (id) => state.people.get(id)?.role || null;
/** Премиум: Map id -> цвет ника (или null). Премиум включает всё из Плюса */
const isPremium = (id = state.me?.id) => state.premium.has(id);
const nickColorOf = (id) => state.premium.get(id) || null;
const perkOf = (id) => state.perks.get(id) || (state.premium.has(id) ? 'plus' : null);
const hasPlus = (id = state.me?.id) => !!perkOf(id);
/** Уровень партнёра: бронза — узел, серебро — узел + TURN, золото — серебро 30 дней */
const tierOf = (id) => (perkOf(id) === 'partner' ? state.tiers.get(id) || 'bronze' : null);
/** Значки сверх ролей и уровней (badges_list): «Связь» за свой TURN и выданные создателем. Map<kind, granted> */
const badgesOf = (id) => state.badges.get(id) || new Map();
const hasBadge = (id, kind) => badgesOf(id).has(kind);
const TIER_RANK = { bronze: 1, silver: 2, gold: 3 };
/** Как выглядит каждый значок: иконка, короткая надпись (в профиле) и класс цвета */
const BADGE = {
  creator: { icon: 'crown', label: 'Создатель' },
  tester: { icon: 'flask', label: 'Тестер' },
  senior: { icon: 'shield', label: 'Ст. модератор', cls: 'moderator senior' },
  moderator: { icon: 'shield', label: 'Модератор' },
  bronze: { icon: 'medal', label: 'Бронза', cls: 'partner tier-bronze' },
  silver: { icon: 'medal', label: 'Серебро', cls: 'partner tier-silver' },
  gold: { icon: 'medal', label: 'Золото', cls: 'partner tier-gold' },
  plus: { icon: 'plus', label: 'Плюс' },
  donor: { icon: 'heart', label: 'Донатер' },
  relay: { icon: 'relay', label: 'Связь' },
  bro: { icon: 'sparkle', label: 'Реальный бро' },
  bee: { icon: 'bee', label: 'Любитель пчёлок' },
  football: { icon: 'ball', label: 'Футбольный мастер' },
  premium: { icon: 'premium', label: 'Премиум' },
};
/** Лимитированные статусы из магазина: от дешёвого к дорогому. Цена и тираж — в базе (limited_kinds) */
const LIMITED = [
  ['l_spark', 'Искра', 'bolt', 'С неё всё начинается. Маленькая, но своя.'],
  ['l_owl', 'Ночная сова', 'moon', 'Онлайн в три ночи — это про него.'],
  ['l_coffee', 'Кофеин', 'cup', 'Работает на кофе и упрямстве.'],
  ['l_pond', 'Тихий омут', 'drop', 'Молчит в чате, но всё читает.'],
  ['l_bug', 'Ловец багов', 'bug', 'Находит то, что сломалось, раньше остальных.'],
  ['l_vibe', 'Вайб', 'wave', 'С ним в чате просто приятно.'],
  ['l_neon', 'Неон', 'ring', 'Светится, даже когда не в сети.'],
  ['l_comet', 'Комета', 'comet', 'Появляется редко, зато ярко.'],
  ['l_storm', 'Шторм', 'storm', 'Когда он пишет — чат оживает.'],
  ['l_ice', 'Ледяной', 'snow', 'Спокоен в любом споре.'],
  ['l_flame', 'Пламя', 'flame', 'Горит идеей и поджигает других.'],
  ['l_ghost', 'Призрак', 'ghost', 'Был в сети… или показалось?'],
  ['l_diamond', 'Алмаз', 'gem', 'Редкий, твёрдый, с характером.'],
  ['l_eclipse', 'Затмение', 'eclipse', 'Рядом с ним остальные значки меркнут.'],
  ['l_legend', 'Легенда', 'star', 'О нём рассказывают новичкам.'],
  ['l_astro', 'Космонавт', 'rocket', 'Давно улетел выше всех.'],
  ['l_phoenix', 'Феникс', 'wing', 'Сколько ни падал — поднимался.'],
  ['l_emperor', 'Император', 'crown', 'Таких на весь мессенджер единицы.'],
  ['l_hole', 'Чёрная дыра', 'spiral', 'Притягивает всё внимание.'],
  ['l_absolute', 'Абсолют', 'infinity', 'Самый редкий статус мессенджера. Выше некуда.'],
  ['l_cinema', 'Абсолют синема', 'clapper', 'Когда всё настолько хорошо, что остаётся только встать и поднять руки. Нажми на значок.'],
  ["l_frost","Иней","frost","Узор первого мороза на стекле."],
  ["l_blizzard","Метель","blizzard","Вихрь снежных искр в ночном небе."],
  ["l_polar","Полярная звезда","polar","Свет, который помогает найти дорогу."],
  ["l_aurora","Северное сияние","aurora","Ленты света над снегом."],
  ["l_crystal","Ледяной кристалл","crystal","Грани прозрачного льда с фиолетовым свечением."],
  ["l_solstice","Полярная ночь","solstice","Тихая зимняя ночь, звёзды и лунный свет."],
  ['l_clover', 'Клевер', 'clover', 'Четыре листа удачи. Выпал в «Фортуне».', true],
  ['l_horseshoe', 'Подкова', 'horseshoe', 'Висит над дверью и тянет удачу. Из «Фортуны».', true],
  ['l_dice', 'Кости', 'dice', 'Бросил — и выпало как надо. Из «Фортуны».', true],
  ['l_burmalda', 'Бурмалда', 'slot', 'Три семёрки в ряд — и понеслась. Неоновый приз «Фортуны».', true],
  ['l_jackpot', 'Джекпот', 'coins', 'Сорвал банк. Редкий приз «Фортуны».', true],
  ['l_luck', 'Удача', 'sparkle', 'Сверхредкий статус «Фортуны»: всего 3 на весь мессенджер, шанс 0,1%. Купить нельзя — только выбить.', true],
].map(([kind, name, ic, text, fortune]) => ({ kind, name, icon: ic, text, fortune: !!fortune }));
const WINTER_KINDS = new Set(["l_frost","l_blizzard","l_polar","l_aurora","l_crystal","l_solstice"]);
const LIMITED_BY = new Map(LIMITED.map((l) => [l.kind, l]));
for (const l of LIMITED) BADGE[l.kind] = { icon: l.icon, label: l.name, cls: 'ltd ' + l.kind.replace('_', '-') + (WINTER_KINDS.has(l.kind) ? ' winter-ltd' : '') };
const rub = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' ₽';
/** Информация о подтверждённых статусах пользователя. Права определяет база, не значок. */
const STATUS_INFO = {
  creator: {
    label: 'Создатель',
    description: 'Создатель проекта и участник команды мессенджера.',
    benefits: ['Управление тестерами', 'Управление партнёрскими узлами', 'Возможность создавать официальные чаты и писать в них'],
  },
  tester: {
    label: 'Тестер',
    description: 'Участник команды тестирования мессенджера.',
    benefits: ['Значок тестера у имени', 'Возможность писать в официальных чатах', 'Участие в тестировании новых функций'],
  },
  senior: {
    label: 'Старший модератор',
    description: 'Старший в команде модерации: следит за порядком и за работой модераторов.',
    benefits: ['Бан на любой срок, в том числе навсегда', 'Может забанить модератора', 'Видит статистику мессенджера', 'Список людей и снятие банов'],
    how: 'Назначает только создатель.',
  },
  moderator: {
    label: 'Модератор',
    description: 'Следит за порядком в мессенджере: может временно заблокировать нарушителя.',
    benefits: ['Список людей с поиском', 'Бан на срок от 1 до 7 дней', 'Снятие своих банов и банов других модераторов'],
    how: 'Назначает только создатель.',
  },
  bronze: {
    label: 'Партнёр · Бронза',
    description: 'Держит узел сети: на нём хранятся зашифрованные сообщения и фото других людей.',
    benefits: ['Бронзовый значок у ника', 'Фото высокого качества и альбомы до 10 фото', 'До 100 групп и 500 участников в группе', 'Дополнительные темы, рамки и цвет акцента', 'Плюс в подарок пятерым друзьям'],
    how: 'Подключить свой узел: Настройки → Партнёрство → «Стать партнёром».',
  },
  silver: {
    label: 'Партнёр · Серебро',
    description: 'Держит узел сети и свой TURN-сервер: через него проходят звонки, когда телефоны не могут соединиться напрямую.',
    benefits: ['Серебряный значок у ника', 'Всё, что даёт бронза', '+500 очков в рейтинге партнёров'],
    how: 'Держать узел (бронза) и получить значок «Связь»: Настройки → «Помочь со звонками».',
  },
  gold: {
    label: 'Партнёр · Золото',
    description: 'Серебряный партнёр больше 30 дней подряд — опора сети.',
    benefits: ['Золотой переливающийся значок у ника', 'Всё, что даёт серебро'],
    how: 'Продержать серебро 30 дней без перерыва (узел и TURN должны работать).',
  },
  donor: {
    label: 'Донатер',
    description: 'Поддержал проект деньгами — на эти деньги мессенджер растёт.',
    benefits: ['Значок с сердцем у ника', 'Огромное спасибо от команды'],
    how: 'Поддержать проект: Настройки → «Поддержать проект». Значок выдаёт создатель.',
  },
  bro: {
    label: 'Реальный бро проекта',
    description: 'Уникальный значок — такой есть только у одного человека во всём мессенджере. Он поверил в проект одним из первых, поднял узлы и серверы для звонков и тестировал всё подряд.',
    benefits: ['Единственный в мире значок «Реальный бро»', 'Вечный — его нельзя снять', 'Респект от создателя 🤝'],
    how: 'Никак: он выпущен в одном экземпляре и уже занят.',
  },
  premium: {
    label: 'Премиум',
    description: 'Платная подписка: человек поддерживает проект деньгами и получает сверху красивые штуки.',
    benefits: ['Всё из Плюса: темы «Бумага» и «Неон», альбомы, большие группы', 'Эксклюзивные темы «Закат» и «Бездна», анимированные рамки', 'Цветной ник', 'Файлы до 25 МБ', 'Демонстрация экрана в высоком качестве', 'Скидка 10% на лимитки в магазине'],
    how: 'Настройки → «Магазин» → карточка «Премиум»: 2 000 ₽ за месяц или 24 000 ₽ за год.',
  },
  football: {
    label: 'Футбольный мастер',
    description: 'Мастер мяча: с футболом на «ты».',
    benefits: ['Единственный в мире значок «Футбольный мастер»', 'Вечный — его нельзя снять', 'Мяч всегда в игре ⚽'],
    how: 'Никак: он выпущен в одном экземпляре и уже занят.',
  },
  bee: {
    label: 'Любитель пчёлок',
    description: 'Он пчёлок уважает.',
    benefits: ['Единственный в мире значок «Любитель пчёлок»', 'Вечный — его нельзя снять', 'Пчёлки уважают в ответ 🐝'],
    how: 'Никак: он выпущен в одном экземпляре и уже занят.',
  },
  relay: {
    label: 'Связь',
    description: 'Подключил свой TURN-сервер: через него проходят звонки, когда телефоны не могут соединиться напрямую.',
    benefits: ['Значок «Связь» у ника', 'Звонки у всех стали надёжнее', 'Вместе с узлом — серебро, а через 30 дней — золото'],
    how: 'Добавить рабочий TURN: Настройки → «Помочь со звонками». Сервер проверяет его сам.',
  },
  plus: {
    label: 'Плюс',
    description: 'Дополнительные возможности, полученные в подарок от активного партнёра сети.',
    benefits: ['Значок Плюс', 'Фото высокого качества и альбомы до 10 фото', 'До 100 групп и 500 участников в группе', 'Дополнительные темы, рамки и цвет акцента'],
  },
};

/** Проверка выполняется по свежим данным Supabase, а не по надписи в браузере. */
for (const l of LIMITED) STATUS_INFO[l.kind] = {
  label: l.name,
  description: l.text,
  benefits: ['Лимитированный статус: выпущен ограниченным тиражом', 'У каждого экземпляра свой номер', 'Можно продать другому человеку через магазин'],
  how: 'Купить в магазине: Настройки → «Магазин лимиток». Когда тираж закончится — только с рук.',
};
async function openStatusInfo(uid, kind) {
  const info = STATUS_INFO[kind];
  if (!info || !state.me) return;
  document.querySelector('.status-info-overlay')?.remove();
  const status = h('div', { class: 'status-check', role: 'status', text: 'Проверяем статус на сервере…' });
  const badge = badgeEl(kind);
  const bullets = h('ul', { class: 'status-benefits' }, ...info.benefits.map((t) => h('li', { text: t })));
  let overlay;
  const close = () => {
    document.removeEventListener('keydown', onEscape, true);
    overlay?.remove();
  };
  const onEscape = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); }
  };
  overlay = h('div', { class: 'overlay status-info-overlay' },
    h('div', { class: 'modal status-info-card', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Информация о значке' },
      h('div', { class: 'modal-head' }, h('h3', { text: 'Статус пользователя' }),
        h('button', { class: 'icon-btn', type: 'button', title: 'Закрыть', onclick: close }, icon('close'))),
      h('div', { class: 'status-info-heading' }, badge,
        h('b', { text: nameOf(uid) }),
        h('small', { text: nickOf(uid) })),
      status,
      h('p', { text: info.description }),
      h('b', { text: 'Возможности и привилегии' }),
      bullets,
      info.how ? h('p', { class: 'muted' }, h('b', { text: 'Как получить: ' }), info.how) : null,
      h('p', { class: 'status-info-note', text: 'Статус проверяется по данным сервера Supabase. Оформление значка само по себе не предоставляет прав.' }),
      h('button', { class: 'btn btn-block', type: 'button', text: 'Понятно', onclick: close })));
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
  document.body.append(overlay);
  document.addEventListener('keydown', onEscape, true);
  try {
    let confirmed = false, granted = false;
    if (kind === 'creator' || kind === 'tester') {
      const { data, error } = await sb.from('profiles').select('role').eq('id', uid).maybeSingle();
      if (error) throw error;
      confirmed = data?.role === kind;
    } else if (kind === 'plus' || TIER_RANK[kind]) {
      const { data, error } = await sb.rpc('perks_list');
      if (error) throw error;
      const row = (data || []).find((r) => r.user_id === uid);
      confirmed = kind === 'plus' ? row?.kind === 'plus' : row?.kind === 'partner' && (row.tier || 'bronze') === kind;
    }
    if (!confirmed && kind !== 'creator') {                  // «Связь», донатер и значки, выданные создателем
      const { data, error } = await sb.rpc('badges_list');
      if (error) throw error;
      const row = (data || []).find((r) => r.user_id === uid && r.kind === kind);
      confirmed = !!row; granted = !!row?.granted;
    }
    if (!overlay.isConnected) return;
    status.classList.add(confirmed ? 'is-ok' : 'is-bad');
    status.textContent = !confirmed ? 'Статус не подтверждён: он мог измениться. Обновите страницу.'
      : kind === 'bro' || kind === 'bee' || kind === 'football' ? '✓ Подтверждено сервером: единственный такой значок в мессенджере'
      : LIMITED_BY.has(kind) ? '✓ Подтверждено сервером: лимитированный статус действителен'
      : granted && kind !== 'donor' ? '✓ Подтверждено сервером: значок выдан создателем'
      : '✓ Подтверждено сервером: статус действителен';
  } catch (err) {
    if (!overlay.isConnected) return;
    status.textContent = 'Не удалось проверить статус. Проверьте соединение и повторите.';
    console.warn('Ошибка проверки статуса', err);
  }
}

/** Значок: иконка + надпись; compact — только иконка (список чатов, шапка) */
function badgeEl(kind, compact = false, extra = {}) {
  const b = BADGE[kind];
  return h('span', { class: 'role ' + (b.cls || kind) + (compact ? ' mini' : ''), ...extra }, icon(b.icon), compact ? null : h('span', { text: b.label }));
}
/** «Абсолют синема»: из значка разлетаются картинки-«конфетти» (скин Пятёрочки, сам разрешил), одна большая выпрыгивает
 *  по центру. Только transform/opacity. Картинку грузим заранее, чтобы при первом нажатии не было пустых квадратов */
const CINEMA_IMG = 'img/cinema.jpg?v=1';
let cinemaPreloaded = false;
function cinemaBurst(from) {
  if (!from?.getBoundingClientRect) return;   // человек сам нажал — показываем и при «уменьшении движения»/экономии заряда
  const r = from.getBoundingClientRect(), x0 = r.left + r.width / 2, y0 = r.top + r.height / 2;
  const layer = h('div', { class: 'cinema-burst', 'aria-hidden': 'true' });
  const N = innerWidth < 500 ? 12 : 18;
  for (let i = 0; i < N; i++) {
    const p = h('img', { src: CINEMA_IMG, alt: '', class: 'cinema-bit', style: { left: x0 + 'px', top: y0 + 'px' } });
    const ang = (Math.PI * 2 * i) / N + Math.random() * 0.5, dist = 100 + Math.random() * 160, size = 0.7 + Math.random() * 0.7;
    const dx = Math.cos(ang) * dist, dy = Math.sin(ang) * dist - 70, rot = (Math.random() * 540 - 270) | 0;
    layer.append(p);
    p.animate?.([
      { transform: 'translate(-50%, -50%) scale(.15) rotate(0deg)', opacity: 1 },
      { transform: `translate(calc(-50% + ${dx * 0.8}px), calc(-50% + ${dy * 0.8}px)) scale(${size}) rotate(${rot * 0.6}deg)`, opacity: 1, offset: 0.45 },
      { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy + 190}px)) scale(${size * 0.9}) rotate(${rot}deg)`, opacity: 0 },
    ], { duration: 1500 + Math.random() * 500, easing: 'cubic-bezier(.15, .7, .3, 1)', fill: 'forwards' });
  }
  const big = h('img', { src: CINEMA_IMG, alt: '', class: 'cinema-big', style: { left: '50%', top: '42%' } });
  layer.append(big);
  big.animate?.([
    { transform: 'translate(-50%, -50%) scale(.2) rotate(-8deg)', opacity: 0 },
    { transform: 'translate(-50%, -50%) scale(1.06) rotate(2deg)', opacity: 1, offset: 0.2 },
    { transform: 'translate(-50%, -50%) scale(1) rotate(0deg)', opacity: 1, offset: 0.8 },
    { transform: 'translate(-50%, -60%) scale(.96)', opacity: 0 },
  ], { duration: 2000, easing: 'ease-out', fill: 'forwards' });
  document.body.append(layer);
  setTimeout(() => layer.remove(), 2200);
}
/** подгрузить картинку, как только где-то появился значок «Абсолют синема» */
function preloadCinema() { if (!cinemaPreloaded) { cinemaPreloaded = true; const i = new Image(); i.src = CINEMA_IMG; } }
function clickableBadge(id, kind, compact = false) {
  const label = STATUS_INFO[kind]?.label || BADGE[kind].label;
  if (kind === 'l_cinema') preloadCinema();
  const open = (e) => { e.preventDefault(); e.stopPropagation(); if (kind === 'l_cinema') cinemaBurst(e.currentTarget || e.target); openStatusInfo(id, kind); };
  const el = badgeEl(kind, compact, {
    role: 'button', tabindex: 0,
    title: label + ' — нажмите, чтобы проверить',
    'aria-label': 'Проверить статус «' + label + '»',
    onclick: open,
    onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') open(e); },
  });
  el.classList.add('status-clickable');
  return el;
}

/** Все значки человека: команда, партнёрка (уровень) или Плюс, донатер. compact — только иконки. */
/** Значки человека. all = true — все, что у него есть; иначе без тех, что он сам скрыл (Настройки → «Значки у ника») */
function badgeKinds(id, all = false) {
  const r = roleOf(id), k = perkOf(id), b = badgesOf(id);
  const hidden = all ? [] : state.people.get(id)?.hidden_badges || [];
  let tier = tierOf(id);
  for (const t of ['bronze', 'silver', 'gold']) if (b.has(t) && (TIER_RANK[t] > (TIER_RANK[tier] || 0))) tier = t;   // выданный создателем уровень
  return [
    r && BADGE[r] ? r : null,
    r === 'creator' ? null : b.has('senior') ? 'senior' : b.has('moderator') ? 'moderator' : null,
    state.premium.has(id) || b.has('premium') ? 'premium' : null,
    b.has('bro') ? 'bro' : null,
    b.has('bee') ? 'bee' : null,
    b.has('football') ? 'football' : null,
    ...LIMITED.filter((l) => b.has(l.kind)).map((l) => l.kind).reverse(),   // дорогие первыми
    r !== 'tester' && b.has('tester') ? 'tester' : null,
    tier || (!state.premium.has(id) && (k === 'plus' || b.has('plus')) ? 'plus' : b.has('plus') && !state.premium.has(id) ? 'plus' : null),
    b.has('relay') ? 'relay' : null,
    b.has('donor') ? 'donor' : null,
  ].filter((x) => x && !hidden.includes(x));
}
/** Права в админке: 3 — создатель, 2 — старший модератор, 1 — модератор, 0 — нет. Решает сервер; это только для показа кнопок */
const modLevel = (id = state.me?.id) => roleOf(id) === 'creator' ? 3 : badgesOf(id).has('senior') ? 2 : badgesOf(id).has('moderator') ? 1 : 0;
/** Значки у имени. max — сколько показать; остальные сворачиваются в «+N» (по нажатию — весь список) */
function roleBadge(id, compact = false, max = compact ? 2 : 99) {
  const kinds = badgeKinds(id);
  const shown = kinds.length > max ? kinds.slice(0, max) : kinds;
  const out = shown.map((kind) => clickableBadge(id, kind, compact));
  if (kinds.length > shown.length) out.push(h('span', {
    class: 'role more', role: 'button', tabindex: 0, title: 'Все значки', text: '+' + (kinds.length - shown.length),
    onclick: (e) => { e.preventDefault(); e.stopPropagation(); openBadges(id); },
  }));
  return out;
}
function openBadges(id) {
  openModal({ title: 'Значки' },
    h('div', { class: 'profile-head' }, userAvatar(id, 'lg'), h('div', { class: 'profile-name', text: nameOf(id) })),
    h('div', { class: 'badge-list' }, ...badgeKinds(id).map((kind) => h('button', { class: 'badge-row', type: 'button', onclick: () => openStatusInfo(id, kind) },
      badgeEl(kind), h('small', { text: (STATUS_INFO[kind]?.description || '').split('. ')[0] })))),
    h('button', { class: 'btn btn-block', type: 'button', text: 'Понятно', onclick: closeModal }));
}
/** Рамка видна, только пока у человека есть Плюс */
const frameOf = (id) => { const f = hasPlus(id) && state.people.get(id)?.frame; return f && (isPremium(id) || !PREMIUM_FRAMES.some(([x]) => x === f)) ? f : null; };
async function loadPerks() {
  const { data, error } = await sb.rpc('perks_list');
  if (error) return;                                        // база ещё без update-7
  const next = new Map((data || []).map((r) => [r.user_id, r.kind]));
  const tiers = new Map((data || []).filter((r) => r.kind === 'partner').map((r) => [r.user_id, r.tier || 'bronze']));
  let changed = next.size !== state.perks.size || [...next].some(([k, v]) => state.perks.get(k) !== v)
    || tiers.size !== state.tiers.size || [...tiers].some(([k, v]) => state.tiers.get(k) !== v);
  state.perks = next;
  state.tiers = tiers;
  // донатеры и ссылка «Поддержать» (таблицы появятся с update-14; до этого просто пусто)
  const [bl, st, pl] = await Promise.all([sb.rpc('badges_list'), sb.from('app_settings').select('key, value'), sb.rpc('premium_list')]);
  if (!pl.error) {                                          // до update-21 функции нет — Премиума просто ни у кого нет
    const prem = new Map((pl.data || []).map((r) => [r.user_id, r.nick_color || null]));
    if (prem.size !== state.premium.size || [...prem].some(([k, v]) => !state.premium.has(k) || state.premium.get(k) !== v)) changed = true;
    state.premium = prem;
    premiumReminder();
  }
  if (!bl.error) {
    const badges = new Map();
    for (const r of bl.data || []) {
      if (!badges.has(r.user_id)) badges.set(r.user_id, new Map());
      badges.get(r.user_id).set(r.kind, !!r.granted);
    }
    const sig = (m) => [...m].map(([u, b]) => u + ':' + [...b.keys()].sort().join(',')).sort().join(';');
    if (sig(badges) !== sig(state.badges)) changed = true;
    state.badges = badges;
  }
  if (!st.error) state.settings = Object.fromEntries((st.data || []).map((r) => [r.key, r.value]));
  donateBanner();
  loadFortune();
  loadGiftCatalog().then(() => checkNewGifts()).catch(() => {});
  loadExams().catch(() => {});
  const plus = hasPlus(), prem = isPremium();
  if (plus !== prefs.plus || prem !== !!prefs.premium) { prefs.plus = plus; prefs.premium = prem; savePrefs(); applyTheme(); }
  if (await refreshPeople().catch(() => false)) changed = true;
  if (changed) { renderMe(); renderChats(); if (state.activeId) { renderHeader(); renderMessages({ keepScroll: true }); } }
  $('fileInput').multiple = true;                       // файлов можно сколько угодно; фото альбомом — с Плюсом
}
/** Имя + значок роли (или галочка официального чата) с обрезкой длинного текста */
const nameLine = (text, ...after) => h('span', { class: 'name-line' }, h('span', { class: 't', text }), ...after);
/** То же для человека: с Премиумом ник может быть цветным */
const nickLine = (uid, text, ...after) => {
  const el = nameLine(text, ...after), c = uid && nickColorOf(uid);
  if (c) el.firstChild.classList.add('nick-c', 'nick-' + c);
  return el;
};
const dmPeer = (c) => (c && !c.is_group && !isSaved(c) ? otherOf(c) : null);
const userAvatar = (id, size) => avatar(nameOf(id), hueOfUser(id), size, null, [roleOf(id), frameOf(id) && 'frame frame-' + frameOf(id)].filter(Boolean).join(' '), photoOf(id));
const isStaffMe = () => !!roleOf(state.me.id);
const isSaved = (c) => !!c && c.id === state.savedId;
const otherOf = (c) => (c.member_ids || []).find((id) => id !== state.me.id);
const titleOf = (c) => (isSaved(c) ? 'Избранное' : c.is_group ? c.title || 'Группа' : nameOf(otherOf(c)));
const savedAvatar = (size) => h('span', { class: ['avatar', 'saved-avatar', size].filter(Boolean).join(' ') }, icon('bookmark'));
const chatAvatar = (c, size) => {
  if (isSaved(c)) return savedAvatar(size);
  if (c.is_group) return avatar(c.title, hueOf(c.title), size, c.is_official ? 'verified' : 'users');
  const el = userAvatar(otherOf(c), size);
  if (isOnline(otherOf(c))) el.classList.add('is-online');
  return el;
};
function verifiedIcon() { const v = icon('verified'); v.setAttribute('class', 'i verified'); return v; }
// сколько значков влезает в шапку, зависит от ширины экрана — при её смене (поворот, первая раскладка) перерисовываем заголовок
// (matchMedia, а не innerWidth: на телефоне innerWidth на миг «плавает», пока страница раскладывается)
const headerBadgeMax = () => (matchMedia('(max-width: 399px)').matches ? 1 : matchMedia('(max-width: 700px)').matches ? 2 : 3);
let headerBadgeShown = 0;
addEventListener('resize', () => {
  const c = state.chats?.get(state.activeId);
  if (!c || headerBadgeMax() === headerBadgeShown) return;
  headerBadgeShown = headerBadgeMax();
  $('chatTitle').replaceChildren(nickLine(dmPeer(c), titleOf(c), chatBadge(c)));
});
const chatBadge = (c, compact = false) => (c.is_official ? verifiedIcon() : c.is_group || isSaved(c) ? null : roleBadge(otherOf(c), compact, compact ? 2 : headerBadgeMax()));
/** Почему нельзя писать в чат (или null, если можно) */
function writeBlock(c) {
  if (c.is_official && !isStaffMe()) return { text: 'Писать в официальный чат может только команда' };
  if (!c.is_group && state.blocked.has(otherOf(c))) return { text: `Вы заблокировали ${nameOf(otherOf(c))}`, unblock: otherOf(c) };
  return null;
}

/* =====================================================================
   Шифрование: мои ключи
   ===================================================================== */
async function loadPubKeys(ids, force = false) {
  const need = [...new Set(ids)].filter((id) => force || !keys.pub.has(id));
  if (!need.length) return;
  const { data } = await sb.from('user_keys').select('user_id, public_key, fingerprint, signing_key').in('user_id', need);
  for (const r of data || []) {
    keys.pub.set(r.user_id, { jwk: r.public_key, fp: r.fingerprint });
    if (r.signing_key) keys.verify.set(r.user_id, await E2E.importVerify(r.signing_key).catch(() => null));
    else keys.verify.delete(r.user_id);
  }
}

async function useIdentity(privateJwk, publicJwk, fp) {
  keys.priv = await E2E.importPrivate(privateJwk);
  keys.fp = fp;
  keys.pub.set(state.me.id, { jwk: publicJwk, fp });
  await E2E.store.set('me:' + state.me.id, { priv: keys.priv, fp });
}

async function createIdentity(code) {
  const id = await E2E.generateIdentity();
  const backup = await E2E.sealBackup(id.privateJwk, code);
  const now = new Date().toISOString();
  let r = await sb.from('key_backups').upsert({ user_id: state.me.id, backup, updated_at: now });
  if (r.error) throw r.error;
  r = await sb.from('user_keys').upsert({ user_id: state.me.id, public_key: id.publicJwk, fingerprint: id.fingerprint, updated_at: now });
  if (r.error) throw r.error;
  await useIdentity(id.privateJwk, id.publicJwk, id.fingerprint);
}

async function ensureIdentity() {
  const { data: row, error } = await sb.from('user_keys').select('public_key, fingerprint').eq('user_id', state.me.id).maybeSingle();
  if (error) throw error;
  const local = await E2E.store.get('me:' + state.me.id).catch(() => null);
  if (row && local && local.fp === row.fingerprint) {
    keys.priv = local.priv;
    keys.fp = local.fp;
    keys.pub.set(state.me.id, { jwk: row.public_key, fp: row.fingerprint });
  } else {
    await identityDialog(row);
  }
  keys.trusted = (await E2E.store.get('trusted:' + state.me.id).catch(() => null)) || {};
  await ensureSigning();
}

/** Ключ подписи: берём с устройства, открываем с сервера (через мой ключ ECDH) или создаём новый. */
async function ensureSigning() {
  const id = state.me.id;
  const local = await E2E.store.get('me:' + id).catch(() => null);
  if (local?.sign && local.fp === keys.fp) { keys.sign = local.sign; return; }
  const [{ data: kb }, { data: uk }] = await Promise.all([
    sb.from('key_backups').select('signing_wrapped').eq('user_id', id).maybeSingle(),
    sb.from('user_keys').select('public_key, signing_key').eq('user_id', id).maybeSingle(),
  ]);
  if (!uk) return;
  if (kb?.signing_wrapped && uk.signing_key) {
    keys.sign = await E2E.unwrapSigning(kb.signing_wrapped, keys.priv, uk.public_key).catch(() => null);
  }
  if (!keys.sign) {
    const s = await E2E.generateSigning();
    const wrapped = await E2E.wrapSigning(s.privateJwk, keys.priv, uk.public_key);
    const r1 = await sb.from('key_backups').update({ signing_wrapped: wrapped }).eq('user_id', id);
    const r2 = await sb.from('user_keys').update({ signing_key: s.publicJwk }).eq('user_id', id);
    if (r1.error || r2.error) return;               // база ещё не обновлена — работаем без подписи
    keys.sign = await E2E.importSigning(s.privateJwk);
  }
  await E2E.store.set('me:' + id, { priv: keys.priv, fp: keys.fp, sign: keys.sign });
}
const saveTrusted = () => E2E.store.set('trusted:' + state.me.id, keys.trusted).catch(() => {});

function identityDialog(row) {
  return new Promise((resolve) => {
    const restore = !!row;
    const code = h('input', { type: 'password', placeholder: restore ? 'Секретный код' : 'Секретный код, от 8 символов',
      autocomplete: restore ? 'off' : 'new-password' });
    const code2 = restore ? null : h('input', { type: 'password', placeholder: 'Повторите код', autocomplete: 'new-password' });
    const msg = note();
    const go = h('button', { class: 'btn btn-primary btn-block', text: restore ? 'Открыть переписку' : 'Включить шифрование' });
    const forgot = restore ? h('button', { class: 'btn btn-block', text: 'Забыл код' }) : null;

    openModal({ title: restore ? 'Введите секретный код' : 'Сквозное шифрование', locked: true },
      h('p', { text: restore
        ? 'Вы вошли на новом устройстве. Код нужен, чтобы расшифровать переписку.'
        : 'Сообщения и фото увидят только участники чата. Придумайте секретный код — лучше фразу из нескольких слов. Он нужен для входа с других устройств. Если забудете его, старые сообщения откроются, только когда друзья подтвердят ваш новый ключ.' }),
      code, code2, go, msg, forgot);
    code.focus();

    go.onclick = async () => {
      go.disabled = true;
      try {
        if (restore) {
          say(msg, 'Проверяю код…', 'ok');
          const { data: b, error } = await sb.from('key_backups').select('backup').eq('user_id', state.me.id).maybeSingle();
          if (error) throw error;
          if (!b) throw new Error('Резервная копия не найдена. Нажмите «Забыл код».');
          let jwk;
          try { jwk = await E2E.openBackup(b.backup, code.value); } catch { throw new Error('Неверный код'); }
          if (jwk.x !== row.public_key.x) throw new Error('Копия ключа устарела. Нажмите «Забыл код».');
          await useIdentity(jwk, row.public_key, row.fingerprint);
        } else {
          if (code.value.length < 8) throw new Error('Код должен быть от 8 символов');
          if (code.value !== code2.value) throw new Error('Коды не совпадают');
          say(msg, 'Создаю ключи…', 'ok');
          await createIdentity(code.value);
        }
        closeModal();
        resolve();
      } catch (err) {
        say(msg, humanError(err));
        go.disabled = false;
      }
    };
    code.onkeydown = (e) => { if (e.key === 'Enter') { if (code2) code2.focus(); else go.click(); } };
    if (code2) code2.onkeydown = (e) => { if (e.key === 'Enter') go.click(); };
    if (forgot) forgot.onclick = () => {
      if (!confirm('Создать новые ключи? Старые сообщения станут видны, когда друзья откроют чат и подтвердят ваш новый ключ.')) return;
      identityDialog(null).then(resolve);
    };
  });
}

/* =====================================================================
   Шифрование: ключи чатов
   ===================================================================== */
const aadMsg = (chatId, senderId) => chatId + '|' + senderId;

const kid = (chatId, v) => chatId + ':' + (v || 1);
const chatKey = (chatId, v) => keys.chat.get(kid(chatId, v));
const currentVersion = (chatId) => state.chats.get(chatId)?.key_version || 1;
const hasCurrentKey = (chatId) => !!chatKey(chatId, currentVersion(chatId));
const versionsHeld = (chatId) => [...keys.chat.keys()].filter((k) => k.startsWith(chatId + ':')).map((k) => +k.split(':')[1]);

/** Развернуть ключ и сверить с отпечатком в чате. Чужой или испорченный ключ — удаляем, его выдадут заново. */
async function acceptChatKey(row, checks) {
  let key;
  try { key = await E2E.unwrapChatKey(row.wrapped, keys.priv); } catch { key = null; }
  const expected = checks?.[String(row.version || 1)];
  if (key && expected && (await E2E.chatKeyCheck(key)) !== expected) key = null;
  if (!key) {
    await sb.from('conversation_keys').delete()
      .eq('conversation_id', row.conversation_id).eq('user_id', state.me.id).eq('version', row.version || 1);
    return null;
  }
  keys.chat.set(kid(row.conversation_id, row.version), key);
  return key;
}

async function loadChecks(chatIds) {
  const need = [...new Set(chatIds)];
  if (!need.length) return new Map();
  const { data } = await sb.from('conversations').select('id, key_checks').in('id', need);
  return new Map((data || []).map((r) => [r.id, r.key_checks || {}]));
}

async function loadChatKeys() {
  const { data } = await sb.from('conversation_keys').select('conversation_id, version, for_fingerprint, wrapped').eq('user_id', state.me.id);
  const rows = (data || []).filter((r) => r.for_fingerprint === keys.fp && !keys.chat.has(kid(r.conversation_id, r.version)));
  const checks = await loadChecks(rows.map((r) => r.conversation_id));
  const got = new Set();
  for (const r of rows) if (await acceptChatKey(r, checks.get(r.conversation_id))) got.add(r.conversation_id);
  return [...got];
}

/** true — есть ключ текущей версии (получен или только что создан).
    Одновременные вызовы для одного чата склеиваются: иначе создавались два разных ключа, и первое сообщение
    нового чата никто не мог прочитать (ключ у собеседника не сходился с отпечатком и удалялся). */
const keyInFlight = new Map();
function ensureChatKey(chatId) {
  const k = chatId + ':' + currentVersion(chatId);
  if (keyInFlight.has(k)) return keyInFlight.get(k);
  const p = ensureChatKeyOnce(chatId).finally(() => keyInFlight.delete(k));
  keyInFlight.set(k, p);
  return p;
}
async function ensureChatKeyOnce(chatId) {
  const v = currentVersion(chatId);
  if (chatKey(chatId, v)) return true;
  const { data: r } = await sb.from('conversation_keys').select('conversation_id, version, for_fingerprint, wrapped')
    .eq('conversation_id', chatId).eq('user_id', state.me.id).eq('version', v).maybeSingle();
  if (r) {
    if (r.for_fingerprint !== keys.fp) return false;              // выдан для моего старого ключа — ждём друзей
    const checks = (await loadChecks([chatId])).get(chatId);
    return !!(await acceptChatKey(r, checks));
  }
  const key = await E2E.newChatKey();
  const { data: won, error } = await sb.rpc('claim_conversation_key', { conv: chatId, p_check: await E2E.chatKeyCheck(key) });
  if (error || !won) return false;
  keys.chat.set(kid(chatId, v), key);
  const c = state.chats.get(chatId);
  if (c) c.key_checks = { ...(c.key_checks || {}), [v]: await E2E.chatKeyCheck(key) };
  await shareChatKey(chatId);
  return true;
}

/** Отдать ключи чата (все версии, что есть у меня) участникам, у которых их нет.
    Сменившиеся ключи людей — только после подтверждения. Бывшим участникам база выдать не даст. */
async function shareChatKey(chatId) {
  const c = state.chats.get(chatId);
  const versions = versionsHeld(chatId);
  if (!c || !versions.length) return;
  // список участников берём свежий: в группу могли добавить людей с другого устройства
  const { data: mem } = await sb.from('conversation_members').select('user_id').eq('conversation_id', chatId);
  const members = mem?.length ? mem.map((r) => r.user_id) : (c.member_ids || []);
  c.member_ids = members;
  await loadPubKeys(members);
  const { data: rows } = await sb.from('conversation_keys').select('user_id, version, for_fingerprint').eq('conversation_id', chatId);
  const have = new Map((rows || []).map((r) => [r.user_id + ':' + r.version, r.for_fingerprint]));
  const out = [], warn = [];
  let trustedChanged = false;
  for (const uid of members) {
    const pk = keys.pub.get(uid);
    if (!pk?.jwk) continue;                                           // ещё не включил шифрование
    if (uid !== state.me.id) {
      if (!keys.trusted[uid]) { keys.trusted[uid] = pk.fp; trustedChanged = true; }
      if (keys.trusted[uid] !== pk.fp) { warn.push(uid); continue; }
    }
    for (const v of versions) {
      if (have.get(uid + ':' + v) === pk.fp) continue;
      out.push({ conversation_id: chatId, user_id: uid, version: v, for_fingerprint: pk.fp,
        wrapped: await E2E.wrapChatKey(chatKey(chatId, v), pk.jwk) });
    }
  }
  if (trustedChanged) await saveTrusted();
  for (const row of out) {                       // по одной: если одна запись не пройдёт проверку базы, остальные всё равно выдадутся
    await sb.from('conversation_keys').upsert(row, { onConflict: 'conversation_id,user_id,version' });
  }
  const changed = (c.keyWarn || []).join() !== warn.join();
  c.keyWarn = warn;
  if (changed && chatId === state.activeId) renderMessages();
}

async function shareAllChatKeys() {
  const chats = new Set([...keys.chat.keys()].map((k) => k.split(':')[0]));
  for (const id of chats) if (state.chats.has(id)) await shareChatKey(id).catch(() => {});
}

const sigText = (m) => `msg-v1|${m.conversation_id}|${m.sender_id}|${m.cid}|${m.ct_hash}|${m.iv}`;

/** Расшифровать сообщение: шифр берём из центра или с узлов (с проверкой хеша), затем проверяем подпись. */
async function decryptMessage(m) {
  if (m.p && !m.p.bad && !m.p.missing) return m;
  const key = chatKey(m.conversation_id, m.key_version);
  if (!key) { m.p = null; return m; }
  let ct = m.ct;
  if (!ct && m.ct_hash && m.nodes?.length) {
    const bytes = await net.get(m.nodes, `${m.conversation_id}/${m.ct_hash}`, m.ct_hash);
    if (!bytes) { m.p = { missing: true }; return m; }
    ct = E2E.b64.enc(bytes);
  }
  m.p = await E2E.openJson(key, ct, m.iv, aadMsg(m.conversation_id, m.sender_id));
  m.sigOk = await checkSignature(m);
  return m;
}

/** true — подпись верна, false — подделка, null — подписи нет (старое сообщение) или ключ неизвестен. */
async function checkSignature(m) {
  if (!m.sig || !m.cid || !m.ct_hash) return null;
  if (!keys.verify.has(m.sender_id)) await loadPubKeys([m.sender_id], true);
  const vk = keys.verify.get(m.sender_id);
  return vk ? E2E.verifyText(vk, m.sig, sigText(m)) : null;
}

/** Подготовить строку сообщения: шифр, хеш, подпись; содержимое — на узлы (если они есть) */
const INLINE_MAX = 4096;   // байт шифра: меньше — только в центре
async function sealMessage(chatId, payload, cid = uuid()) {
  const v = currentVersion(chatId);
  const { ct, iv } = await E2E.sealJson(chatKey(chatId, v), payload, aadMsg(chatId, state.me.id));
  const bytes = E2E.b64.dec(ct);
  const ct_hash = await E2E.sha256hex(bytes);
  // Короткие сообщения (почти весь текст) кладём сразу в центр: поход на узлы партнёров перед отправкой
  // занимал 1–7 с (узлы просыпаются), и ещё столько же у получателя. Узлы — для длинного и вложений.
  const nodes = bytes.length > INLINE_MAX ? await net.put(`${chatId}/${ct_hash}`, bytes).catch(() => []) : [];
  // Если сохранилась только одна копия на узле, сохраняем второй экземпляр в центре.
  const row = { cid, iv, ct_hash, ct: nodes.length >= 2 ? null : ct, nodes: nodes.length ? nodes : null, sig: null, key_version: v };
  if (keys.sign) row.sig = await E2E.signText(keys.sign, sigText({ conversation_id: chatId, sender_id: state.me.id, ...row }));
  return row;
}

/** Последнее сообщение для списка чатов (из полей my_chats) */
const lastMessageOf = (c) => ({
  conversation_id: c.id, sender_id: c.last_sender, ct: c.last_ct, iv: c.last_iv,
  ct_hash: c.last_hash, nodes: c.last_nodes, cid: c.last_cid, sig: c.last_sig, key_version: c.last_key_version,
});
function setLast(c, m) {
  Object.assign(c, m
    ? { last_ct: m.ct, last_iv: m.iv, last_p: m.p, last_sender: m.sender_id, last_hash: m.ct_hash, last_nodes: m.nodes, last_cid: m.cid, last_sig: m.sig, last_key_version: m.key_version }
    : { last_ct: null, last_iv: null, last_p: null, last_sender: null, last_hash: null, last_nodes: null, last_cid: null, last_sig: null, last_key_version: null });
}

/* =====================================================================
   Вход и регистрация
   ===================================================================== */
let authMode = 'login';
function setAuthMode(m) {
  authMode = m;
  $('tabLogin').classList.toggle('on', m === 'login');
  $('tabSignup').classList.toggle('on', m === 'signup');
  $('usernameField').hidden = m === 'login';
  $('forgotBtn').hidden = m !== 'login';
  $('authBtn').textContent = m === 'login' ? 'Войти' : 'Создать аккаунт';
  $('authSub').textContent = m === 'login' ? 'С возвращением' : 'Пара секунд — и вы с нами';
  $('password').autocomplete = m === 'login' ? 'current-password' : 'new-password';
  say('authMsg', '');
}
$('tabLogin').onclick = () => setAuthMode('login');
$('tabSignup').onclick = () => setAuthMode('signup');

$('authForm').onsubmit = async (e) => {
  e.preventDefault();
  const email = $('email').value.trim();
  const password = $('password').value;
  if (!email) return say('authMsg', 'Впишите email');
  if (!password) return say('authMsg', 'Впишите пароль');
  $('authBtn').disabled = true;
  try {
    if (authMode === 'login') {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
    } else {
      const username = $('username').value.trim().toLowerCase();
      if (!/^[a-z0-9_]{3,24}$/.test(username)) throw new Error('Ник: 3–24 символа, латиница, цифры или _');
      const { data: free, error: e1 } = await sb.rpc('username_available', { name: username });
      if (e1) throw e1;
      if (!free) throw new Error('Этот ник уже занят');
      const { data, error } = await sb.auth.signUp({
        email, password, options: { data: { username }, emailRedirectTo: location.origin + location.pathname },
      });
      if (error) throw error;
      if (!data.session) say('authMsg', 'Готово! Подтвердите email по ссылке из письма и войдите.', 'ok');
    }
  } catch (err) {
    say('authMsg', humanError(err));
  } finally {
    $('authBtn').disabled = false;
  }
};

// Ссылка из письма (сброс пароля, подтверждение почты) одноразовая и живёт недолго: если она уже не работает,
// Supabase возвращает на сайт с #error=… — говорим об этом, а не молча показываем вход
{
  const eh = new URLSearchParams(location.hash.slice(1));
  if (eh.get('error') || eh.get('error_code')) {
    const expired = /expired|invalid/i.test((eh.get('error_code') || '') + ' ' + (eh.get('error_description') || ''));
    history.replaceState(null, '', location.pathname + location.search);
    setTimeout(() => say('authMsg', expired ? 'Ссылка из письма уже не действует: она одноразовая и живёт около часа. Запросите новое письмо.' : 'Не получилось войти по ссылке из письма. Запросите новое письмо.'), 300);
  }
}
let recoveryPending = false;
let authGateEpoch = 0, mfaGateOpen = false;
const mfaInput = () => h('input', { class: 'shield-code', type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, placeholder: '000000', 'aria-label': 'Шестизначный код' });
const mfaHero = (title, desc) => h('div', { class: 'shield-hero' },
  h('span', { class: 'shield-kicker' }, icon('shield'), 'DELTA / OWNER SHIELD'),
  h('h2', { text: title }), h('p', { text: desc }));
function mfaLoginGate(factors, unavailable = false) {
  mfaGateOpen = true;
  $('app').hidden = true; $('auth').hidden = true;
  const msg = note(), code = mfaInput();
  const select = h('select', { 'aria-label': 'Устройство аутентификации' }, ...factors.map((f, i) =>
    h('option', { value: f.id, text: f.friendly_name || 'Аутентификатор ' + (i + 1) })));
  const verify = h('button', { class: 'btn btn-primary btn-block', text: 'Подтвердить вход', onclick: async () => {
    if (!/^\d{6}$/.test(code.value)) return say(msg, 'Введите 6 цифр');
    const value = code.value; code.value = '';
    try {
      const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: select.value, code: value });
      if (error) return say(msg, 'Код не принят. Проверьте время на телефоне и попробуйте новый код.');
      // Auth emits MFA_CHALLENGE_VERIFIED; the session gate rechecks AAL.
      say(msg, 'Проверяем сессию…', 'ok');
    } catch { say(msg, 'Не удалось подтвердить код. Попробуйте позже.'); }
  } });
  code.onkeydown = (e) => { if (e.key === 'Enter') verify.click(); };
  openModal({ title: 'Owner Shield', locked: true },
    mfaHero('Подтверждение входа', 'Для продолжения нужен код из вашего приложения-аутентификатора.'),
    unavailable || !factors.length ? h('p', { text: 'Не удалось проверить доступные факторы. Повторите проверку или выйдите из аккаунта.' }) : h('div', { class: 'shield-form' }, select, code, verify),
    msg, h('button', { class: 'btn btn-block', text: 'Повторить проверку', onclick: () => location.reload() }),
    h('button', { class: 'btn btn-block', text: 'Выйти', onclick: async () => {
      const { error } = await sb.auth.signOut({ scope: 'local' });
      if (error) say(msg, 'Не удалось выйти. Повторите попытку.');
    } }));
  if (!unavailable && factors.length) code.focus();
}
sb.auth.onAuthStateChange((event, session) => {
  if (event === 'PASSWORD_RECOVERY') recoveryPending = true;
  const epoch = ++authGateEpoch;
  setTimeout(async () => {
    if (epoch !== authGateEpoch) return;
    if (!session) { mfaGateOpen = false; recoveryPending = false; return stopApp(); }
    try {
      const { data: aal, error } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
      if (epoch !== authGateEpoch) return;
      if (error || !aal || !['aal1', 'aal2'].includes(aal.currentLevel)) throw new Error('MFA status unavailable');
      if (aal.nextLevel === 'aal2' && aal.currentLevel !== 'aal2') {
        if (state.me) stopApp();
        const { data, error: factorError } = await sb.auth.mfa.listFactors();
        if (epoch !== authGateEpoch) return;
        return mfaLoginGate((data?.totp || []).filter(f => f.status === 'verified'), !!factorError);
      }
    } catch {
      if (epoch !== authGateEpoch) return;
      if (state.me) stopApp();
      return mfaLoginGate([], true);
    }
    if (mfaGateOpen) { mfaGateOpen = false; closeModal(); }
    await startApp(session.user);
    if (epoch === authGateEpoch && recoveryPending && state.me) { recoveryPending = false; newPasswordDialog(); }
  }, 0);
});

/** Забыли пароль: письмо со ссылкой. По ссылке приложение откроется и попросит новый пароль. */
$('forgotBtn').onclick = async () => {
  const email = $('email').value.trim();
  if (!/^\S+@\S+\.\S+$/.test(email)) return say('authMsg', 'Впишите email выше — пришлём на него ссылку');
  $('forgotBtn').disabled = true;
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
  $('forgotBtn').disabled = false;
  say('authMsg', error ? humanError(error) : 'Если такой аккаунт есть, письмо со ссылкой уже летит. Проверьте почту (и «Спам»).', error ? 'err' : 'ok');
};
function newPasswordDialog() {
  const pass = h('input', { type: 'password', placeholder: 'Новый пароль, от 6 символов', autocomplete: 'new-password' });
  const msg = note();
  const go = h('button', { class: 'btn btn-primary btn-block', text: 'Сохранить пароль', onclick: async () => {
    if (pass.value.length < 6) return say(msg, 'Пароль должен быть от 6 символов');
    go.disabled = true;
    const { error } = await sb.auth.updateUser({ password: pass.value });
    go.disabled = false;
    if (error) return say(msg, humanError(error));
    closeModal(); toast('Пароль изменён');
  } });
  pass.onkeydown = (e) => { if (e.key === 'Enter') go.click(); };
  openModal({ title: 'Новый пароль' }, h('p', { text: 'Придумайте новый пароль для входа.' }), pass, go, msg);
  pass.focus();
}

/* =====================================================================
   Запуск и выход
   ===================================================================== */
async function startApp(user) {
  if (state.me?.id === user.id) return;
  state.me = { id: user.id, email: user.email };
  await loadPeople([user.id]);
  if (!state.people.has(user.id)) state.people.set(user.id, { username: user.user_metadata?.username || 'me' });

  $('auth').hidden = true;
  $('app').hidden = false;
  renderMe();
  try {
    await ensureIdentity();
  } catch (err) {
    $('chatList').replaceChildren(h('div', { class: 'list-empty' }, humanError(err),
      h('button', { class: 'btn', style: { marginTop: '12px' }, text: 'Повторить', onclick: () => location.reload() })));
    return;
  }
  const alive = () => state.me?.id === user.id;              // пока шёл запуск, могли выйти из аккаунта
  await loadChatKeys();
  await loadBlocks();
  await loadPerks();
  if (!alive()) return;
  $('chatList').classList.add('list-enter');
  await loadChats();
  await ensureSaved();
  if (!alive()) return;
  startNews();
  startEvents();
  setTimeout(() => { if (alive()) syncStickers(); }, 4000);   // «Мои стикеры» с других устройств
  scheduleCleanup();
  setTimeout(() => $('chatList').classList.remove('list-enter'), 600);
  clearInterval(state.perksTimer);
  state.perksTimer = setInterval(loadPerks, 2 * 60 * 1000);
  subscribe();
  startPresence();
  startCallInbox();
  shareAllChatKeys();
  if (prefs.notify && 'Notification' in window && Notification.permission === 'granted') setupPush(true).catch(() => {});

  nativeRegister();
  const deep = location.hash.match(/c=([0-9a-f-]{36})/);
  if (deep) { window.history.replaceState(null, '', location.pathname); openChat(deep[1]); }
  else if (/^#u=/.test(location.hash)) handleProfileLink();
  else restoreNav().catch(() => {});
}
// Вернулись в приложение (телефон разблокировали) — освежаем значки и профили
document.addEventListener('visibilitychange', () => { if (!document.hidden && state.me) loadPerks(); if (!document.hidden) checkUpdate(); });

/* ---------- Новая версия сайта: предлагаем обновиться ---------- */
let loadedVersion = null;
async function siteVersion() {
  try { const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' }); return r.ok ? (await r.json()).v : null; }
  catch { return null; }
}
async function checkUpdate() {
  const v = await siteVersion();
  if (!v) return;
  if (!loadedVersion) { loadedVersion = v; return; }
  if (v === loadedVersion || document.querySelector('.update-bar')) return;
  document.body.append(h('div', { class: 'update-bar', role: 'status' },
    h('span', { text: 'Вышло обновление мессенджера' }),
    h('button', { class: 'btn btn-primary', text: 'Обновить', onclick: () => location.reload() })));
}
checkUpdate();
setInterval(checkUpdate, 3 * 60 * 1000);

/* =====================================================================
   В сети / был(а) недавно
   ===================================================================== */
let presence = null, seenTimer = null;
async function startPresence() {
  stopPresence();
  const me = state.me.id;
  const ch = await freshChannel('online', { config: { presence: { key: me } } });
  if (state.me?.id !== me || presence) { dropChannel(ch); return; }
  presence = ch;
  presence.on('presence', { event: 'sync' }, () => {
    // В канале — все, кто в сети. Перерисовываем, только если зашёл или вышел кто-то из МОИХ чатов:
    // раньше любой вход/выход любого человека перерисовывал список у всех.
    const mine = new Set([...state.chats.values()].flatMap((c) => c.member_ids || []));
    if (presence !== ch) return;                           // канал уже закрыли (вышли из аккаунта)
    const next = new Set(Object.keys(ch.presenceState() || {}));
    const came = [...next].some((id) => mine.has(id) && !state.online.has(id));
    const left = [...state.online].some((id) => mine.has(id) && !next.has(id));
    state.online = next;
    if (came || left) { renderChats(); if (state.activeId) renderHeader(); }
    if (left) setTimeout(loadSeen, 1500);                  // кто-то вышел — узнаём, когда он был в последний раз
  });
  presence.subscribe((status) => { if (status === 'SUBSCRIBED') { presenceSent = null; syncPresence(); } });
  sb.rpc('touch_seen').then(() => {}, () => {});
  seenTimer = setInterval(() => { if (!document.hidden) sb.rpc('touch_seen').then(() => {}, () => {}); loadSeen(); }, 2 * 60 * 1000);
  loadSeen();
}
function stopPresence() {
  clearInterval(seenTimer);
  clearTimeout(presenceTimer);
  if (presence) { try { presence.untrack(); } catch {} dropChannel(presence); presence = null; }
  state.online.clear();
}
/* «В сети» по видимости вкладки. Сервер ограничивает частоту track/untrack (в логах было
   ClientPresenceRateLimitReached и канал закрывался) — поэтому шлём не чаще раза в 2 с и только изменение. */
let presenceSent = null, presenceTimer = null, presenceAt = 0;
function syncPresence() {
  clearTimeout(presenceTimer);
  if (!presence) return;
  const want = !document.hidden;
  if (want === presenceSent) return;
  const wait = 2000 - (Date.now() - presenceAt);
  if (wait > 0) { presenceTimer = setTimeout(syncPresence, wait); return; }
  presenceAt = Date.now();
  presenceSent = want;
  try { want ? presence.track({ at: Date.now() }) : presence.untrack(); } catch {}
}
document.addEventListener('visibilitychange', () => {
  if (!presence || !state.me) return;
  syncPresence();
  sb.rpc('touch_seen').then(() => {}, () => {});
  if (!document.hidden) loadSeen();
});
/** Время последнего визита собеседников из личных чатов */
async function loadSeen() {
  const ids = [...new Set([...state.chats.values()].filter((c) => !c.is_group && !isSaved(c)).map(otherOf).filter(Boolean))];
  if (!ids.length) return;
  const { data, error } = await sb.rpc('seen_of', { p_ids: ids });
  if (error) return;                                      // база ещё без update-9
  for (const r of data || []) state.lastSeen.set(r.user_id, { at: r.seen_at ? new Date(r.seen_at) : null, recently: r.recently });
  if (state.activeId) renderHeader();
}
const isOnline = (id) => !!id && id !== state.me?.id && state.online.has(id);
function seenText(id) {
  if (isOnline(id)) return 'в сети';
  const s = state.lastSeen.get(id);
  if (!s) return null;
  if (!s.at) return s.recently ? 'был(а) недавно' : 'был(а) давно';
  const min = Math.floor((Date.now() - s.at) / 60000);
  if (min < 1) return 'был(а) только что';
  if (min < 60) return `был(а) ${min} ${plural(min, 'минуту', 'минуты', 'минут')} назад`;
  const today = new Date().toDateString() === s.at.toDateString();
  const yest = new Date(Date.now() - 864e5).toDateString() === s.at.toDateString();
  if (today) return 'был(а) в ' + timeOf(s.at);
  if (yest) return 'был(а) вчера в ' + timeOf(s.at);
  return 'был(а) ' + shortDate(s.at);
}

function stopApp() {
  state.me = null;
  state.activeId = null;
  state.people.clear(); state.chats.clear(); state.history.clear(); state.blocked.clear(); state.reads.clear();
  state.showArchive = false;
  clearInterval(state.perksTimer); state.perks.clear(); state.premium.clear(); state.tiers.clear(); state.badges.clear(); state.settings = {}; state.seen.clear(); state.savedId = null;
  stopPresence(); state.lastSeen.clear(); state.reactions.clear(); state.shown.clear();
  stopCalls();
  stopNews();
  stopEvents();
  setCompose(null);
  leaveTyping();
  for (const url of state.images.values()) URL.revokeObjectURL(url);
  state.images.clear();
  for (const a of voiceAudio.values()) { try { a.pause(); } catch {} }
  voiceAudio.clear(); playing = null;
  seenSignals.clear(); endedCalls.clear();
  clearTimeout(removeMessage.t);
  keys.priv = null; keys.fp = null; keys.chat.clear(); keys.pub.clear(); keys.trusted = {}; keys.sign = null; keys.verify.clear();
  if (state.channel) { dropChannel(state.channel); state.channel = null; }
  closeModal();
  showTab('chats'); page.mem = {};
  $('app').hidden = true;
  $('auth').hidden = false;
  document.body.classList.remove('in-chat');
  showPlaceholder();
  document.title = 'Мессенджер';
}

async function loadBlocks() {
  const { data } = await sb.from('blocks').select('blocked').eq('blocker', state.me.id);
  state.blocked = new Set((data || []).map((r) => r.blocked));
}

function renderMe() {
  const p = state.people.get(state.me.id);
  $('meName').replaceChildren(nickLine(state.me.id, p.display_name || p.username, roleBadge(state.me.id, true)));
  $('meNick').textContent = '@' + p.username;
  $('meAvatar').replaceChildren(userAvatar(state.me.id, 'sm'));
}

/* =====================================================================
   Список чатов
   ===================================================================== */
const isUnread = (c) => c.last_sender && c.last_sender !== state.me.id && ts(c.last_read_at) < ts(c.last_message_at);

/** Список чатов. Вызовы, пришедшие во время загрузки, склеиваются в одну повторную загрузку,
    а старый список держится до готовности нового — иначе он на миг пустеет и мигает. */
let chatsLoading = null, chatsAgain = false;
function loadChats() {
  if (chatsLoading) { chatsAgain = true; return chatsLoading; }
  chatsLoading = (async () => {
    try {
      do { chatsAgain = false; await loadChatsOnce(); } while (chatsAgain && state.me);
    } finally { chatsLoading = null; }
  })();
  return chatsLoading;
}
async function loadChatsOnce() {
  const me = state.me?.id;
  const { data, error } = await sb.rpc('my_chats');
  if (state.me?.id !== me || !me) return;
  if (error) { if (!state.chats.size) $('chatList').replaceChildren(h('div', { class: 'list-empty', text: humanError(error) })); return; }
  const previous = new Map(state.chats);
  await Promise.all(data.map(async (c) => {
    c.keyWarn = previous.get(c.id)?.keyWarn;
    const prevLast = previous.get(c.id);
    // если последнее сообщение не изменилось — не скачиваем его с узлов заново
    try {
      c.last_p = prevLast && prevLast.last_cid === c.last_cid && prevLast.last_hash === c.last_hash && prevLast.last_p && !prevLast.last_p.missing
        ? prevLast.last_p
        : c.last_sender ? (await decryptMessage(lastMessageOf(c))).p : null;
    } catch (err) {
      console.warn('Ошибка предпросмотра чата', c.id, err);
      c.last_p = { missing: true };
    }
  }));
  if (state.me?.id !== me) return;
  await loadPeople(data.flatMap((c) => c.member_ids || []));
  if (state.me?.id !== me) return;
  state.chats = new Map(data.map((c) => [c.id, c]));
  if (state.activeId && !state.chats.has(state.activeId)) closeChat();   // чат удалили или нас из него убрали
  renderChats();
}

function previewText(p) {
  if (!p) return 'Зашифровано';
  if (p.missing) return 'Сообщение недоступно';
  if (p.bad) return 'Не удалось расшифровать';
  const t = p.t ? stripMarkdown(p.t) : p.t;
  if (p.v) return '🎤 Голосовое ' + fmtDur(p.v.dur) + (p.v.gone ? ' (удалено)' : '');
  if (p.call) return callLabel(p.call, null);
  if (p.mst) return '🙂 «Мои стикеры» обновлены';
  if (p.st) return '🙂 Стикер «' + stickerLabel(p.st) + '»';
  if (p.file) return '📎 ' + p.file.name + (p.t ? ': ' + stripMarkdown(p.t) : '');
  if (p.img?.st) return '🙂 Стикер';
  return p.img ? 'Фото' + (t ? ': ' + t : '') : t;
}
function previewOf(c) {
  if (!c.last_sender) return isSaved(c) ? 'Заметки и сохранённое' : c.is_group ? (c.is_official ? 'Официальный чат' : 'Группа создана') : 'Новый чат';
  if (c.last_p?.mst) return isSaved(c) ? 'Заметки и сохранённое' : 'Стикер';
  if (state.blocked.has(c.last_sender)) return 'Сообщение скрыто';
  const who = c.last_sender === state.me.id ? 'Вы: ' : c.is_group ? nameOf(c.last_sender) + ': ' : '';
  return who + previewText(c.last_p);
}

function renderChats() {
  renderTabbar();
  const all = [...state.chats.values()].sort((a, b) =>
    (b.is_official - a.is_official) || (isSaved(b) - isSaved(a)) || pinRank(a) - pinRank(b) || ts(b.last_message_at) - ts(a.last_message_at));
  const archived = all.filter((c) => c.archived);
  if (state.showArchive && !archived.length) state.showArchive = false;
  const q = normSearch($('findInput').value.replace(/^@/, ''));
  const items = all.filter((c) => (q ? true : !!c.archived === state.showArchive)
    && (!q || normSearch(titleOf(c)).includes(q) || (!c.is_group && !isSaved(c) && normSearch(state.people.get(otherOf(c))?.username || '').includes(q))));
  const unread = all.filter((c) => !c.archived && isUnread(c)).length;
  $('listLabel').textContent = state.showArchive ? 'Архив' : 'Чаты';
  document.title = unread ? `(${unread}) Мессенджер` : 'Мессенджер';
  if ('setAppBadge' in navigator) (unread ? navigator.setAppBadge(unread) : navigator.clearAppBadge()).catch(() => {});

  const head = [];
  if (state.showArchive) {
    head.push(h('button', { class: 'archive-row', onclick: () => { state.showArchive = false; renderChats(); } },
      h('span', { class: 'avatar sm' }, icon('back')), 'Назад к чатам'));
  } else if (archived.length) {
    const archivedUnread = archived.filter(isUnread).length;
    head.push(h('button', { class: 'archive-row', onclick: () => { state.showArchive = true; renderChats(); } },
      h('span', { class: 'avatar sm' }, icon('archive')), 'Архив',
      h('span', { class: 'count', text: archivedUnread ? `${archived.length} · ${archivedUnread} новых` : String(archived.length) })));
  }
  if (!state.showArchive && !q) { const nr = newsRow(); if (nr) head.push(nr); const er = eventsRow(); if (er) head.push(er); }
  if (!items.length) {
    $('chatList').replaceChildren(...head, h('div', { class: 'list-empty', text: 'Чатов пока нет. Найдите друга по нику или создайте группу.' }));
    return;
  }
  $('chatList').replaceChildren(...head, ...items.map((c) => {
    const un = isUnread(c) && c.id !== state.activeId;
    const pinned = !!c.pin_order && !c.archived;
    const el = h('button', {
      class: 'chat-item' + (c.id === state.activeId ? ' active' : '') + (un ? ' unread' : '') + (pinned ? ' pinned' : ''),
      dataset: { id: c.id },
      onclick: () => { if (!chatGesture.suppress) openChat(c.id); },
    },
      chatAvatar(c),
      h('span', { class: 'chat-item-body' },
        h('span', { class: 'chat-item-row' },
          h('span', { class: 'chat-item-name' }, nickLine(dmPeer(c), titleOf(c), chatBadge(c, true))),
          h('span', { class: 'chat-item-time', text: c.last_sender ? shortTime(c.last_message_at) : '' })),
        h('span', { class: 'chat-item-row' },
          h('span', { class: 'chat-item-last', text: previewOf(c) }),
          un ? h('span', { class: 'unread-dot' }) : pinned ? h('span', { class: 'pin-mark', title: 'Закреплён' }, icon('pin')) : null)));
    chatGestures(el, c);
    return el;
  }));
}

/* =====================================================================
   Канал «Новости»: пишет создатель, читают все, реакции. Не шифруется — это общие объявления.
   ===================================================================== */
const NEWS_MAX = 4000;
const news = { list: [], reacts: new Map(), off: true, ch: null, ui: null };
const newsSeenKey = () => 'news-seen-' + (state.me?.id || '');
const newsSeen = () => { try { return Number(localStorage.getItem(newsSeenKey()) || 0); } catch { return 0; } };
const lastNews = () => news.list[news.list.length - 1];
/* =====================================================================
   «События» — только создателю: заявки, узлы, TURN, новые люди, баны модераторов
   (таблица admin_events, пишут триггеры в базе, update-23)
   ===================================================================== */
const events = { list: [], off: true, ch: null, open: false };
const eventsSeenKey = () => 'events-seen-' + (state.me?.id || '');
const eventsSeen = () => { try { return Number(localStorage.getItem(eventsSeenKey()) || 0); } catch { return 0; } };
const EVENT_ICON = { exam: 'flask', gift_order: 'gift', order_limited: 'gem', order_premium: 'premium', resale: 'gem', node_new: 'screen', node_down: 'warn', node_up: 'screen', turn_new: 'relay', user_new: 'users', ban: 'shield', unban: 'shield' };
async function startEvents() {
  const me = state.me?.id;
  if (!me || roleOf(me) !== 'creator') return;
  const { data, error } = await sb.from('admin_events').select('id, kind, text, go, created_at').order('id', { ascending: false }).limit(100);
  if (error || state.me?.id !== me) { events.off = true; return; }   // до update-23 таблицы нет — строку не показываем
  events.off = false;
  events.list = data || [];
  renderChats();
  const ch = await freshChannel('events-' + me);
  if (state.me?.id !== me) { dropChannel(ch); return; }
  events.ch = ch;
  ch.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'admin_events' }, (p) => onEvent(p.new)).subscribe();
}
function stopEvents() {
  if (events.ch) dropChannel(events.ch);
  events.ch = null; events.list = []; events.off = true; events.open = false;
}
function onEvent(ev) {
  if (!ev?.id || events.list.some((e) => e.id === ev.id)) return;
  events.list.unshift(ev);
  if (events.open) { markEventsSeen(); drawEvents(); }
  else { toast('🔔 ' + ev.text); if (prefs.sound) ding(); }
  renderChats();
}
function unseenEvents() { const s = eventsSeen(); return events.list.filter((e) => e.id > s).length; }
function markEventsSeen() {
  const top = events.list[0];
  if (top) try { localStorage.setItem(eventsSeenKey(), String(top.id)); } catch {}
}
function eventsRow() {
  if (events.off) return null;
  const last = events.list[0], n = unseenEvents();
  return h('button', { class: 'chat-item events-item' + (n ? ' unread' : ''), type: 'button', onclick: () => openEvents() },
    h('span', { class: 'avatar events-avatar' }, icon('bell')),
    h('span', { class: 'chat-item-body' },
      h('span', { class: 'chat-item-row' },
        h('span', { class: 'chat-item-name', text: 'События' }),
        h('span', { class: 'chat-item-time', text: last ? shortTime(last.created_at) : '' })),
      h('span', { class: 'chat-item-row' },
        h('span', { class: 'chat-item-last', text: last ? last.text : 'Заявки, новые узлы и люди — только вам' }),
        n ? h('span', { class: 'unread-dot events-count', text: n > 99 ? '99+' : String(n) }) : null)));
}
let eventsBody = null;
function drawEvents() {
  if (!eventsBody) return;
  const seen = Number(eventsBody.dataset.seen || 0);
  eventsBody.replaceChildren(...events.list.map((e) => h('button', { class: 'event-row' + (e.id > seen ? ' new' : '') + (e.go ? ' link' : ''), dataset: { tone: ({ orders: 'gold', nodes: 'mint', exams: 'pink' })[e.go] || (e.go?.startsWith('user:') ? 'violet' : 'blue') }, type: 'button', onclick: () => goEvent(e) },
    h('span', { class: 'event-ico' }, icon(EVENT_ICON[e.kind] || 'bell')),
    h('span', { class: 'row-text' }, h('span', { class: 'event-text', text: e.text }), h('small', { text: fmtWhen(e.created_at) })))));
  if (!events.list.length) eventsBody.replaceChildren(h('p', { class: 'muted', text: 'Пока тихо. Здесь появятся заявки, новые узлы и TURN, новые люди и баны модераторов.' }));
}
function openEvents() {
  eventsBody = h('div', { class: 'events-list' });
  eventsBody.dataset.seen = String(eventsSeen());
  events.open = true;
  markEventsSeen(); renderChats();
  openModal({ title: 'События', onClose: () => { events.open = false; eventsBody = null; renderChats(); } }, eventsBody);
  drawEvents();
}
function goEvent(e) {
  const go = e.go || '';
  if (go === 'orders') { events.open = false; openShop('orders'); }
  else if (go.startsWith('user:')) { events.open = false; openAdmin('users', go.slice(5)); }
  else if (go === 'nodes') { events.open = false; openSettings('network'); }
  else if (go === 'exams') { events.open = false; openExamsAdmin(); }
}

async function startNews() {
  const me = state.me?.id;
  const { data, error } = await sb.from('news').select('id, author, body, created_at, edited_at').order('created_at', { ascending: false }).limit(60);
  if (error || state.me?.id !== me) { news.off = true; return; }   // до update-15 таблицы нет — канал не показываем
  news.off = false;
  news.list = (data || []).reverse();
  await loadNewsReactions(news.list.map((n) => n.id));
  await loadPeople([...new Set(news.list.map((n) => n.author))]);
  renderChats();
  const ch = await freshChannel('news-' + me);
  if (state.me?.id !== me) { dropChannel(ch); return; }
  news.ch = ch;
  ch.on('postgres_changes', { event: '*', schema: 'public', table: 'news' }, (p) => onNewsChange(p))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'news_reactions' }, (p) => onNewsReaction(p))
    .subscribe();
}
function stopNews() {
  if (news.ch) dropChannel(news.ch);
  news.ch = null; news.list = []; news.reacts.clear(); news.off = true;
  news.ui?.root.remove(); news.ui = null;
}
async function loadNewsReactions(ids) {
  if (!ids.length) return;
  const { data } = await sb.from('news_reactions').select('news_id, user_id, emoji').in('news_id', ids);
  for (const r of data || []) addNewsReact(r);
}
function addNewsReact(r) {
  if (!news.reacts.has(r.news_id)) news.reacts.set(r.news_id, new Map());
  const m = news.reacts.get(r.news_id);
  if (!m.has(r.emoji)) m.set(r.emoji, new Set());
  m.get(r.emoji).add(r.user_id);
}
function dropNewsReact(r) {
  const m = news.reacts.get(r.news_id), set = m?.get(r.emoji);
  if (!set) return;
  set.delete(r.user_id);
  if (!set.size) m.delete(r.emoji);
}
async function onNewsChange(p) {
  if (p.eventType === 'DELETE') news.list = news.list.filter((n) => n.id !== p.old?.id);
  else if (p.new) {
    const i = news.list.findIndex((n) => n.id === p.new.id);
    if (i === -1) {
      news.list.push(p.new); news.list.sort((a, b) => a.id - b.id);
      if (!news.ui && p.new.author !== state.me?.id && prefs.sound) ding();
    } else news.list[i] = p.new;
    await loadPeople([p.new.author]);
  }
  renderChats();
  if (news.ui) { drawNews(p.eventType === 'INSERT'); markNewsSeen(); }
}
function onNewsReaction(p) {
  if (p.eventType === 'DELETE') dropNewsReact(p.old || {}); else if (p.new) addNewsReact(p.new);
  const id = (p.new || p.old)?.news_id;
  if (news.ui && id) patchNewsReacts(id);
}
function markNewsSeen() {
  const last = lastNews();
  if (last) try { localStorage.setItem(newsSeenKey(), String(last.id)); } catch {}
  renderChats();
}
function newsRow() {
  if (news.off) return null;
  const last = lastNews();
  const un = !!last && last.id > newsSeen() && last.author !== state.me?.id;
  return h('button', { class: 'chat-item news-item' + (un ? ' unread' : '') + (news.ui ? ' active' : ''), onclick: () => openNews() },
    h('span', { class: 'avatar news-avatar' }, icon('megaphone')),
    h('span', { class: 'chat-item-body' },
      h('span', { class: 'chat-item-row' },
        h('span', { class: 'chat-item-name' }, nameLine('Новости', verifiedIcon())),
        h('span', { class: 'chat-item-time', text: last ? shortTime(last.created_at) : '' })),
      h('span', { class: 'chat-item-row' },
        h('span', { class: 'chat-item-last', text: last ? stripMarkdown(last.body).slice(0, 120) : 'Здесь будут новости мессенджера' }),
        un ? h('span', { class: 'unread-dot' }) : null)));
}
function openNews() {
  if (page.tab !== 'chats') showTab('chats');
  if (news.ui) return;
  const feed = h('div', { class: 'news-feed' });
  const canWrite = roleOf(state.me.id) === 'creator';
  const input = canWrite ? h('textarea', { id: 'newsText', rows: 1, maxlength: NEWS_MAX, placeholder: 'Новость для всех… (работает **markdown**)' }) : null;
  const send = canWrite ? h('button', { class: 'icon-btn icon-btn-accent', type: 'button', title: 'Опубликовать', onclick: () => postNews() }, icon('send')) : null;
  if (input) {
    const fit = () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 160) + 'px'; };
    input.addEventListener('input', fit);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && isDesktop()) { e.preventDefault(); postNews(); } });
  }
  const root = h('div', { class: 'news-screen', role: 'dialog', 'aria-label': 'Новости' },
    h('div', { class: 'news-top' },
      h('button', { class: 'icon-btn', type: 'button', title: 'Назад', onclick: () => closeNews() }, icon('back')),
      h('span', { class: 'avatar sm news-avatar' }, icon('megaphone')),
      h('div', { class: 'row-text' }, h('b', { text: 'Новости' }), h('small', { text: canWrite ? 'Канал для всех · пишете только вы' : 'Официальный канал мессенджера' }))),
    feed,
    canWrite ? h('div', { class: 'news-compose' }, input, send) : h('div', { class: 'news-readonly', text: 'Ставьте реакции — так мы поймём, что вам нравится' }));
  news.ui = { root, feed, input, editing: null };
  document.body.append(root);
  drawNews(true);
  markNewsSeen();
  history.pushState?.({ news: 1 }, '');
}
function closeNews() {
  if (!news.ui) return;
  const { root } = news.ui;
  news.ui = null;
  root.classList.add('closing');
  setTimeout(() => root.remove(), 220);
  renderChats();
}
addEventListener('popstate', () => { if (news.ui) closeNews(); });
addEventListener('keydown', (e) => { if (e.key === 'Escape' && news.ui && !document.querySelector('.overlay')) closeNews(); });
function newsPost(n) {
  const el = h('article', { class: 'news-post', dataset: { id: n.id } },
    h('div', { class: 'news-body' }, renderMarkdown(n.body)),
    h('div', { class: 'news-meta' },
      n.edited_at ? h('span', { text: 'изменено' }) : null,
      h('span', { text: dayOf(n.created_at) + ', ' + timeOf(n.created_at) })),
    newsReacts(n.id));
  if (roleOf(state.me.id) === 'creator') {
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); newsMenu(n, e.clientX, e.clientY); });
    let t = null;
    el.addEventListener('touchstart', (e) => { const p = e.touches[0]; t = setTimeout(() => { navigator.vibrate?.(10); newsMenu(n, p.clientX, p.clientY); }, 450); }, { passive: true });
    for (const ev of ['touchend', 'touchmove']) el.addEventListener(ev, () => clearTimeout(t), { passive: true });
  }
  return el;
}
function newsReacts(id) {
  const m = news.reacts.get(id) || new Map(), me = state.me.id;
  const chips = [...m].map(([emoji, set]) => h('button', { class: 'news-chip' + (set.has(me) ? ' on' : ''), type: 'button', onclick: () => toggleNewsReact(id, emoji) },
    h('span', { text: emoji }), h('small', { text: String(set.size) })));
  const add = h('button', { class: 'news-chip add', type: 'button', title: 'Реакция', onclick: (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    closeMenu();
    const menu = h('div', { class: 'menu' }, h('div', { class: 'menu-react' }, ...QUICK_REACTIONS.map((emo) =>
      h('button', { type: 'button', text: emo, onclick: () => { closeMenu(); toggleNewsReact(id, emo); } }))));
    document.body.append(menu);
    const mr = menu.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(r.left, innerWidth - mr.width - 8)) + 'px';
    menu.style.top = Math.max(8, r.top - mr.height - 6) + 'px';
  } }, icon('smile'));
  return h('div', { class: 'news-reacts' }, ...chips, add);
}
function patchNewsReacts(id) {
  const el = news.ui?.feed.querySelector(`.news-post[data-id="${id}"] .news-reacts`);
  el?.replaceWith(newsReacts(id));
}
async function toggleNewsReact(id, emoji) {
  const me = state.me.id;
  const has = news.reacts.get(id)?.get(emoji)?.has(me);
  if (!has && [...(news.reacts.get(id) || new Map()).values()].filter((s) => s.has(me)).length >= 3) return toast('Не больше трёх реакций на новость');
  const r = { news_id: id, user_id: me, emoji };
  has ? dropNewsReact(r) : addNewsReact(r);
  patchNewsReacts(id);
  const { error } = has ? await sb.from('news_reactions').delete().match(r) : await sb.from('news_reactions').insert({ news_id: id, emoji });
  if (error && !/duplicate/i.test(error.message || '')) { has ? addNewsReact(r) : dropNewsReact(r); patchNewsReacts(id); toast('Не получилось: ' + humanError(error)); }
}
function drawNews(toBottom) {
  const ui = news.ui;
  if (!ui) return;
  const { feed } = ui;
  const near = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 120;
  const top = feed.scrollTop;
  feed.replaceChildren(...(news.list.length ? news.list.map(newsPost)
    : [h('div', { class: 'empty-chat' }, h('b', { text: 'Новостей пока нет' }), h('small', { text: 'Здесь будут обновления и анонсы' }))]));
  feed.scrollTop = toBottom || near ? feed.scrollHeight : top;
}
function newsMenu(n, x, y) {
  popMenu([
    ['edit', 'Изменить', () => { const ui = news.ui; if (!ui?.input) return; ui.editing = n; ui.input.value = n.body; ui.input.focus(); ui.input.dispatchEvent(new Event('input')); }],
    ['copy', 'Копировать', () => navigator.clipboard?.writeText(n.body)],
    ['trash', 'Удалить', async () => {
      if (!confirm('Удалить новость у всех?')) return;
      const { error } = await sb.from('news').delete().eq('id', n.id);
      if (error) toast('Не получилось: ' + humanError(error));
    }, 'danger'],
  ], x, y);
}
async function postNews() {
  const ui = news.ui;
  if (!ui?.input) return;
  const body = ui.input.value.trim();
  if (!body) return;
  ui.input.value = ''; ui.input.dispatchEvent(new Event('input'));
  const editing = ui.editing; ui.editing = null;
  const q = editing ? sb.from('news').update({ body }).eq('id', editing.id) : sb.from('news').insert({ body });
  const { data, error } = await q.select('id, author, body, created_at, edited_at').single();
  if (error) { if (news.ui) { news.ui.input.value = body; news.ui.editing = editing; } return toast('Не опубликовалось: ' + humanError(error)); }
  onNewsChange({ eventType: editing ? 'UPDATE' : 'INSERT', new: data });   // не ждём Realtime
}

/* ---------- Закреплённые чаты: меню (долгое нажатие / правая кнопка) и перетаскивание ---------- */
const PIN_MAX = 10;
const pinRank = (c) => (c.pin_order && !c.archived ? c.pin_order : 1000);
const pinnedIds = () => [...state.chats.values()].filter((c) => c.pin_order && !c.archived).sort((a, b) => a.pin_order - b.pin_order).map((c) => c.id);
async function savePins(ids) {
  const before = new Map([...state.chats.values()].map((c) => [c.id, c.pin_order || null]));
  for (const c of state.chats.values()) { const i = ids.indexOf(c.id); c.pin_order = i === -1 ? null : i + 1; }
  renderChats();
  const { error } = await sb.rpc('set_pins', { p_ids: ids });
  if (error) {
    for (const c of state.chats.values()) c.pin_order = before.get(c.id) || null;
    renderChats();
    toast(/set_pins|function/i.test(error.message || '') ? 'Закрепление заработает после обновления сервера' : 'Не получилось: ' + humanError(error));
  }
}
function togglePin(c) {
  const ids = pinnedIds();
  if (ids.includes(c.id)) return savePins(ids.filter((x) => x !== c.id));
  if (ids.length >= PIN_MAX) return toast(`Закрепить можно до ${PIN_MAX} чатов`);
  return savePins([...ids, c.id]);
}
/** Небольшое всплывающее меню: items = [[иконка, подпись, действие, класс?]] */
function popMenu(items, x, y) {
  closeMenu();
  const menu = h('div', { class: 'menu', role: 'menu' }, ...items.map(([ic, label, fn, cls]) =>
    h('button', { class: cls || '', role: 'menuitem', onclick: () => { closeMenu(); fn(); } }, icon(ic), label)));
  document.body.append(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + 'px';
  menu.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + 'px';
}
function chatMenu(c, x, y) {
  const pinned = !!c.pin_order && !c.archived;
  const items = [];
  if (!c.archived) items.push(['pin', pinned ? 'Открепить' : 'Закрепить', () => togglePin(c)]);
  if (pinned) items.push(['users', 'Порядок: зажмите и тяните', () => toast('Зажмите закреплённый чат и тяните вверх или вниз')]);
  items.push(['archive', c.archived ? 'Вернуть из архива' : 'В архив', () => setArchived(c.id, !c.archived)]);
  popMenu(items, x, y);
}
/**
 * Жесты на строке чата. Мышь: правая кнопка — меню; закреплённый чат тянется зажатой левой.
 * Палец: держать 0,4 с — «поднять»; отпустить не двигая — меню; повести — перетаскивание (только закреплённые).
 */
const chatGesture = { suppress: false };
function chatGestures(el, c) {
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); if (chatGesture.active && chatGesture.touch) return; chatMenu(c, e.clientX, e.clientY); });   // на Android долгое нажатие — наше
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || chatGesture.active) return;
    const g = chatGesture;
    Object.assign(g, { active: true, el, c, x0: e.clientX, y0: e.clientY, armed: false, dragging: false, suppress: false, pid: e.pointerId, touch: e.pointerType !== 'mouse' });
    clearTimeout(g.timer);
    g.timer = setTimeout(() => {
      if (g.el !== el || !g.active) return;
      g.armed = true; g.suppress = true;
      navigator.vibrate?.(12);
      el.classList.add('lifted');
    }, g.touch ? 400 : 250);
  });
}
function endChatGesture(commit) {
  const g = chatGesture;
  clearTimeout(g.timer);
  if (!g.active) return;
  const { el, c } = g;
  el?.classList.remove('lifted', 'dragging');
  if (g.dragging) {
    for (const it of $('chatList').querySelectorAll('.chat-item.pinned')) it.style.transform = '';
    if (commit && g.order) savePins(g.order);
  } else if (g.armed && commit && g.touch) {
    const r = el.getBoundingClientRect();
    chatMenu(c, r.left + 24, r.top + r.height / 2);
  }
  g.active = false; g.dragging = false; g.armed = false; g.order = null;
  setTimeout(() => { g.suppress = false; }, 50);
}
addEventListener('pointermove', (e) => {
  const g = chatGesture;
  if (!g.active || e.pointerId !== g.pid) return;
  const dy = e.clientY - g.y0, moved = Math.abs(dy) > 6 || Math.abs(e.clientX - g.x0) > 6;
  if (!g.armed) { if (moved) { clearTimeout(g.timer); if (g.touch) { g.active = false; return; } } if (!moved) return; }
  if (!g.c.pin_order || g.c.archived) { if (moved && !g.armed) g.active = false; return; }
  if (!g.dragging) {
    if (!moved) return;
    if (!g.armed && !g.touch) { g.armed = true; g.suppress = true; }   // мышью — тянем сразу
    g.dragging = true; g.el.classList.add('dragging');
    g.items = [...$('chatList').querySelectorAll('.chat-item.pinned')];
    g.h = g.el.getBoundingClientRect().height;
    g.from = g.items.indexOf(g.el);
  }
  e.preventDefault?.();
  const max = g.items.length - 1;
  const lim = Math.max(-g.from * g.h, Math.min((max - g.from) * g.h, dy));
  g.el.style.transform = `translateY(${lim}px)`;
  const to = Math.max(0, Math.min(max, g.from + Math.round(lim / g.h)));
  g.items.forEach((it, i) => {
    if (it === g.el) return;
    const shift = g.from < to && i > g.from && i <= to ? -g.h : g.from > to && i < g.from && i >= to ? g.h : 0;
    it.style.transform = shift ? `translateY(${shift}px)` : '';
  });
  const ids = g.items.map((it) => it.dataset.id);
  const [moving] = ids.splice(g.from, 1); ids.splice(to, 0, moving);
  g.order = ids;
}, { passive: false });
addEventListener('pointerup', () => endChatGesture(true));
addEventListener('pointercancel', () => endChatGesture(false));
// пока тянем пальцем — список не прокручивается
document.addEventListener('touchmove', (e) => { if (chatGesture.active && (chatGesture.armed || chatGesture.dragging)) e.preventDefault(); }, { passive: false });

/* ---------- Аватарка-фото ---------- */
const AVATAR_SIZE = 640;
/** Окно обрезки: двигать пальцем/мышью, приближать щипком, колесом или ползунком. Возвращает JPEG или null. */
function cropDialog(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = h('img', { class: 'crop-img', alt: '', draggable: false });
    const view = h('div', { class: 'crop-view' }, img, h('div', { class: 'crop-mask' }));
    const zoom = h('input', { type: 'range', min: 1, max: 4, step: 0.01, value: 1, class: 'crop-zoom', 'aria-label': 'Приблизить' });
    let V = 0, W = 0, H = 0, base = 1, s = 1, x = 0, y = 0, done = false;
    const clamp = () => { x = Math.min(0, Math.max(V - W * s, x)); y = Math.min(0, Math.max(V - H * s, y)); };
    const draw = () => { clamp(); img.style.transform = `translate(${x}px, ${y}px) scale(${s})`; };
    const setScale = (next, cx = V / 2, cy = V / 2) => {
      next = Math.min(base * 4, Math.max(base, next));
      x = cx - ((cx - x) * next) / s; y = cy - ((cy - y) * next) / s; s = next;
      zoom.value = String(s / base); draw();
    };
    img.onload = () => {
      V = view.clientWidth; W = img.naturalWidth; H = img.naturalHeight;
      base = s = V / Math.min(W, H);
      x = (V - W * s) / 2; y = (V - H * s) / 2;
      img.style.width = W + 'px'; img.style.height = H + 'px';
      draw();
    };
    img.onerror = () => { finish(null); toast('Не получилось открыть картинку'); };
    zoom.oninput = () => setScale(base * +zoom.value);
    view.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = view.getBoundingClientRect();
      setScale(s * (e.deltaY < 0 ? 1.08 : 1 / 1.08), e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });
    const pts = new Map();
    let last = null;
    view.addEventListener('pointerdown', (e) => { view.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); last = null; });
    view.addEventListener('pointermove', (e) => {
      if (!pts.has(e.pointerId)) return;
      const prev = pts.get(e.pointerId);
      pts.set(e.pointerId, [e.clientX, e.clientY]);
      if (pts.size === 1) { x += e.clientX - prev[0]; y += e.clientY - prev[1]; draw(); return; }
      const [a, b] = [...pts.values()];
      const dist = Math.hypot(a[0] - b[0], a[1] - b[1]);
      const r = view.getBoundingClientRect();
      if (last) setScale(s * (dist / last), (a[0] + b[0]) / 2 - r.left, (a[1] + b[1]) / 2 - r.top);
      last = dist;
    });
    const up = (e) => { pts.delete(e.pointerId); last = null; };
    view.addEventListener('pointerup', up);
    view.addEventListener('pointercancel', up);

    const finish = (blob) => { if (done) return; done = true; URL.revokeObjectURL(url); modalOnClose = null; closeModal(); resolve(blob); };
    const ok = h('button', { class: 'btn btn-primary btn-block', text: 'Готово', onclick: () => {
      const c = h('canvas', { width: AVATAR_SIZE, height: AVATAR_SIZE });
      const side = V / s;
      c.getContext('2d').drawImage(img, -x / s, -y / s, side, side, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
      c.toBlob((b) => finish(b), 'image/jpeg', 0.85);
    } });
    openModal({ title: 'Обрезать фото', overlay: true, onClose: () => finish(null) },
      view,
      h('div', { class: 'crop-row' }, h('span', { class: 'muted', text: '−' }), zoom, h('span', { class: 'muted', text: '+' })),
      h('p', { class: 'muted crop-hint', text: 'Двигайте фото пальцем, приближайте щипком или ползунком' }),
      ok);
    img.src = url;
  });
}
async function setAvatarPhoto(file) {
  const me = state.me.id, p = state.people.get(me);
  const old = p.avatar_path;
  let path = null;
  if (file) {
    if (!file.type.startsWith('image/')) throw new Error('Нужна картинка');
    const blob = await cropDialog(file);
    if (!blob) return false;                              // передумали
    path = `${me}/${[...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('')}.jpg`;
    const { error } = await sb.storage.from(AVATAR_BUCKET).upload(path, blob, { contentType: 'image/jpeg', upsert: false, cacheControl: '31536000' });
    if (error) throw error;
  }
  const { error } = await sb.from('profiles').update({ avatar_path: path }).eq('id', me);
  if (error) { if (path) sb.storage.from(AVATAR_BUCKET).remove([path]); throw error; }
  p.avatar_path = path;
  cleanAvatarFolder(path, old);
  renderMe(); renderChats();
  if (state.activeId) { renderHeader(); renderMessages({ keepScroll: true }); }
}
function privacySection(msg) {
  const box = section('Приватность',
    h('div', { class: 'row' }, h('div', { class: 'row-text' }, h('b', { text: 'Скрывать, когда я был в сети' }),
      h('small', { text: 'Другие увидят «был(а) недавно». Как в Telegram: тогда и вы не видите чужое время.' })),
      toggle(state.hideSeen, async (e) => {
        const want = e.target.checked;
        const { error } = await sb.rpc('set_hide_seen', { p_hidden: want });
        if (error) { e.target.checked = !want; return say(msg, humanError(error)); }
        state.hideSeen = want; loadSeen();
        say(msg, want ? 'Время визита скрыто' : 'Время визита видно друзьям', 'ok');
      })));
  box.hidden = true;                                       // показываем, только если база уже с update-9
  sb.rpc('seen_of', { p_ids: [state.me.id] }).then(({ data, error }) => {
    if (error) return;
    state.hideSeen = !!data?.[0]?.hidden;
    box.querySelector('input').checked = state.hideSeen;
    box.hidden = false;
  });
  return box;
}

/** Удалить из своей папки все старые аватарки, кроме текущей */
async function cleanAvatarFolder(keep, old) {
  const me = state.me.id;
  try {
    const { data } = await sb.storage.from(AVATAR_BUCKET).list(me, { limit: 100 });
    const extra = (data || []).map((f) => `${me}/${f.name}`).filter((n) => n !== keep);
    if (old && old !== keep && !extra.includes(old)) extra.push(old);
    if (extra.length) await sb.storage.from(AVATAR_BUCKET).remove(extra);
  } catch {}
}
function photoControls(msg, redraw) {
  if (!PROFILE_COLUMNS.includes('avatar_path')) return null;   // база ещё без update-8
  const input = h('input', { type: 'file', accept: 'image/*', hidden: true });
  const wrap = h('div', { class: 'inline photo-controls' });
  const draw = () => wrap.replaceChildren(...[input,
    h('button', { class: 'btn', type: 'button', onclick: () => input.click() }, icon('camera'), photoOf(state.me.id) ? 'Сменить фото' : 'Поставить фото'),
    photoOf(state.me.id) ? h('button', { class: 'btn', type: 'button', text: 'Убрать', onclick: async () => {
      try { await setAvatarPhoto(null); redraw(); draw(); say(msg, 'Фото убрано', 'ok'); } catch (e) { say(msg, humanError(e)); }
    } }) : null].filter(Boolean));
  input.onchange = async () => {
    const f = input.files[0]; input.value = '';
    if (!f) return;
    try {
      const changed = await setAvatarPhoto(f);            // обрезка — отдельным окном, потом рисуем профиль заново
      openProfile();
      if (changed !== false) toast('Фото поставлено');
    } catch (e) { openProfile(); toast(humanError(e)); }
  };
  draw();
  return wrap;
}

/** Сохранить сообщение в «Избранное»: копия зашифрована ключом избранного */
async function saveToFavorites(m) {
  const target = state.savedId;
  if (!target) return;
  try {
    if (!(await canSend(target))) return;
    const f = { s: m.sender_id, n: nameOf(m.sender_id) };
    if (m.p.st) { addMessage(await insertMessage(target, { st: m.p.st, f })); return toast('Сохранено в избранное'); }
    if (m.p.file) {
      const blob = await (await fetch(await fileBlobUrl(m))).blob();
      await sendFile(new File([blob], m.p.file.name, { type: m.p.file.mime || 'application/octet-stream' }), target, { f, t: m.p.t || '' });
      return toast('Сохранено в избранное');
    }
    if (m.p.v) {
      const blob = await voiceBlob(m);
      await sendVoice(blob, m.p.v.dur, m.p.v.w, target, { f });
      return toast('Сохранено в избранное');
    }
    if (m.p.img) {
      const src = state.images.get(m.p.img.path || m.p.img.hash);
      if (!src) return inlineError('Фото ещё не загрузилось — подождите секунду');
      const blob = await (await fetch(src)).blob();
      await sendImage(new File([blob], 'photo.jpg', { type: blob.type || 'image/jpeg' }), target, { t: m.p.t || '', f }, { sticker: !!m.p.img.st });
    } else {
      addMessage(await insertMessage(target, { t: m.p.t, f }));
    }
    toast('Сохранено в избранное');
  } catch (err) { inlineError(sendError(err)); }
}

/** «Избранное» — чат с самим собой. Создаётся один раз. */
async function ensureSaved() {
  const { data, error } = await sb.rpc('get_or_create_saved');
  if (error || !data) return;                             // база ещё без update-8
  state.savedId = data;
  if (!state.chats.has(data)) await loadChats(); else renderChats();
}

/** Открыть личный чат по нику (из поиска или по ссылке «Поделиться ником») */
async function openDirectByNick(raw) {
  const q = String(raw || '').trim().toLowerCase().replace(/^@/, '');
  if (!q) return;
  if (q === state.people.get(state.me.id).username) {      // свой ник — открываем «Избранное»
    $('findInput').value = ''; say('findMsg', '');
    return state.savedId ? openChat(state.savedId) : say('findMsg', 'Это же вы');
  }
  let { data, error } = await selectProfiles((x) => x.eq('username', q).maybeSingle());
  if (error) return say('findMsg', humanError(error));
  if (!data) {                                             // человек недавно сменил ник — старый ещё 30 дней ведёт на него
    const { data: al } = await sb.from('username_aliases').select('user_id').eq('alias', q).maybeSingle();
    if (al?.user_id) ({ data } = await selectProfiles((x) => x.eq('id', al.user_id).maybeSingle()));
  }
  if (!data) return say('findMsg', `Не нашли @${q} — проверьте ник`);
  state.people.set(data.id, data);
  const { data: chatId, error: e2 } = await sb.rpc('get_or_create_dm', { other: data.id });
  if (e2) return say('findMsg', humanError(e2));
  say('findMsg', '');
  $('findInput').value = '';
  await loadChats();
  await openChat(chatId);
}
$('findForm').onsubmit = (e) => { e.preventDefault(); openDirectByNick($('findInput').value); };

/* ---------- Поделиться ником: QR, ссылка, AirDrop / Bluetooth через меню телефона ---------- */
const profileLink = (nick) => location.origin + location.pathname.replace(/index\.html$/, '') + '#u=' + encodeURIComponent(nick);
function openShareMe() {
  const nick = state.people.get(state.me.id).username;
  const url = profileLink(nick);
  const msg = note();
  const qr = h('div', { class: 'qr-card' });
  qr.innerHTML = qrSvg(url, 220);                       // только цифры и наши теги — безопасно
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); say(msg, 'Ссылка скопирована', 'ok'); }
    catch { linkBox.select(); say(msg, 'Выделил ссылку — скопируйте её'); }
  };
  const linkBox = h('input', { value: url, readOnly: true, onfocus: (e) => e.target.select() });
  openModal({ title: 'Поделиться ником' },
    h('div', { class: 'share-me' },
      qr,
      h('div', { class: 'profile-nick', text: '@' + nick }),
      h('p', { class: 'muted', text: 'Покажите QR другу: пусть наведёт камеру телефона. Или отправьте ссылку — откроется чат с вами.' })),
    linkBox,
    navigator.share ? h('button', { class: 'btn btn-primary btn-block', onclick: async () => {
      try { await navigator.share({ title: 'Мессенджер', text: `Пиши мне в Мессенджере: @${nick}`, url }); }
      catch (e) { if (e.name !== 'AbortError') copy(); }
    } }, icon('share'), 'Отправить: AirDrop, Bluetooth, мессенджеры') : null,
    h('button', { class: 'btn btn-block', onclick: copy }, icon('copy'), 'Скопировать ссылку'),
    msg);
}
$('shareBtn').onclick = () => openShareMe();

/** Ссылка вида …/messenger/#u=nick — сразу открыть чат */
async function handleProfileLink() {
  const m = location.hash.match(/^#u=([^&]+)/);
  if (!m || !state.me) return;
  window.history.replaceState(null, '', location.pathname + location.search);
  await openDirectByNick(decodeURIComponent(m[1]));
}
window.addEventListener('hashchange', handleProfileLink);

/* =====================================================================
   Открытый чат
   ===================================================================== */
const PAGE = 200;
const MSG_COLUMNS = 'id, conversation_id, sender_id, ct, iv, created_at, edited_at, cid, ct_hash, sig, nodes, key_version';

function showPlaceholder() {
  leaveTyping();
  setCompose(null);
  $('placeholder').hidden = false;
  $('messages').hidden = true;
  $('composer').hidden = true;
  $('lockedBar').hidden = true;
  $('composeBar').hidden = true;
  $('uploading').hidden = true;
  $('chatTitle').textContent = '';
  $('chatStatus').replaceChildren();
  $('chatAvatar').replaceChildren();
  for (const b of ['searchBtn', 'callAudioBtn', 'callVideoBtn']) $(b).hidden = true;
  closeSearch(); closeStickers();
  if (rec) stopVoice(false);
  $('jumpDown')?.classList.remove('show');
}

function renderHeader() {
  const c = state.chats.get(state.activeId);
  if (!c) return;
  const canCall = !c.is_group && !isSaved(c) && !writeBlock(c) && !!window.RTCPeerConnection;
  $('callAudioBtn').hidden = !canCall;
  $('searchBtn').hidden = false;
  $('callVideoBtn').hidden = !canCall;
  $('chatTitle').replaceChildren(nickLine(dmPeer(c), titleOf(c), chatBadge(c)));
  headerBadgeShown = headerBadgeMax();
  $('chatAvatar').replaceChildren(chatAvatar(c, 'sm'));
  if (Date.now() < state.typing.until) {
    $('chatStatus').replaceChildren(h('span', { class: 'typing' }, c.is_group ? `${nameOf(state.typing.who)} печатает` : 'печатает',
      h('span', { class: 'typing-dots' }, h('i'), h('i'), h('i'))));
    return;
  }
  const n = (c.member_ids || []).length;
  const on = (c.member_ids || []).filter(isOnline).length;
  const members = `${n} ${plural(n, 'участник', 'участника', 'участников')}` + (on ? `, ${on} в сети` : '');
  const seen = !c.is_group && !isSaved(c) ? seenText(otherOf(c)) : null;
  $('chatStatus').replaceChildren(icon('lock'),
    isSaved(c) ? 'Только для вас: заметки и сохранённое'
      : c.is_group ? (c.is_official ? 'Официальный чат · ' + members : members)
      : seen ? h('span', { class: isOnline(otherOf(c)) ? 'online-text' : '', text: seen }) : nickOf(otherOf(c)));
}

function renderComposer() {
  syncMic();
  const c = state.chats.get(state.activeId);
  const block = c && writeBlock(c);
  $('composer').hidden = !c || !!block;
  $('composeBar').hidden = !c || !!block || !state.compose;
  $('lockedBar').hidden = !block;
  if (block) {
    $('lockedBar').replaceChildren(h('span', { text: block.text }),
      block.unblock ? h('button', { class: 'btn', text: 'Разблокировать', onclick: () => setBlocked(block.unblock, false) }) : null);
  }
}

/* ---------- «печатает…» (через Realtime Broadcast, в базу не пишется) ---------- */
let typingToken = 0;
async function joinTyping(chatId) {
  leaveTyping();
  const token = typingToken;
  const ch = await freshChannel('typing:' + chatId);
  if (token !== typingToken || state.activeId !== chatId) { dropChannel(ch); return; }   // пока ждали — ушли в другой чат
  state.typing.channel = ch
    .on('broadcast', { event: 'typing' }, ({ payload }) => {
      if (!payload || payload.user === state.me?.id || state.activeId !== chatId || state.blocked.has(payload.user)) return;
      state.typing.until = Date.now() + 3500;
      state.typing.who = payload.user;
      renderHeader();
      clearTimeout(state.typing.timer);
      state.typing.timer = setTimeout(renderHeader, 3600);
    })
    .subscribe();
}
function leaveTyping() {
  typingToken++;
  if (state.typing.channel) dropChannel(state.typing.channel);
  state.typing.channel = null;
  state.typing.until = 0;
}
function sendTyping() {
  if (!state.typing.channel || Date.now() - state.typing.sentAt < 2000) return;
  state.typing.sentAt = Date.now();
  state.typing.channel.send({ type: 'broadcast', event: 'typing', payload: { user: state.me.id } }).catch?.(() => {});
}

async function loadReads(chatId) {
  const { data } = await sb.from('conversation_members').select('user_id, last_read_at').eq('conversation_id', chatId);
  if (state.activeId === chatId && data) state.reads = new Map(data.map((r) => [r.user_id, r.last_read_at]));
}

async function openChat(id) {
  if (page.tab !== 'chats') showTab('chats');
  state.seen.delete(id);                                  // при открытии — без анимации каждого пузыря
  state.shown.delete(id);                                 // и снова только последние сообщения
  if (rec && rec.chat !== id) stopVoice(false);
  closeStickers();
  closeSearch();
  if (!state.chats.has(id)) await loadChats();
  if (!state.chats.has(id)) return;
  if (state.activeId !== id) { setCompose(null); state.reads = new Map(); }
  state.activeId = id;
  document.body.classList.add('in-chat');
  saveNav();
  $('placeholder').hidden = true;
  $('messages').hidden = false;
  renderHeader();
  renderComposer();
  markRead(id);
  renderChats();
  joinTyping(id);
  loadReads(id).then(() => { if (state.activeId === id) patchTicks(); });

  if (!state.history.has(id)) {
    $('messages').replaceChildren(h('div', { class: 'day', text: 'Загрузка…' }));
    const { data, error } = await sb.from('messages').select(MSG_COLUMNS)
      .eq('conversation_id', id).order('created_at', { ascending: false }).limit(PAGE);
    if (error) { if (state.activeId === id) $('messages').replaceChildren(h('div', { class: 'inline-err', text: humanError(error) })); return; }
    const merged = new Map([...(state.history.get(id) || []), ...data].map((m) => [m.id, m]));
    state.history.set(id, [...merged.values()].sort(byTime));
    state.more.set(id, data.length === PAGE);
    await loadPeople(state.history.get(id).map((m) => m.sender_id));
  }
  await ensureChatKey(id).catch(() => false);
  await Promise.all((state.history.get(id) || []).map(decryptMessage));
  if (state.activeId !== id) return;
  renderMessages();
  loadReactions(id, (state.history.get(id) || []).map((m) => m.id));
  if (isDesktop()) $('text').focus();
  shareChatKey(id).catch(() => {});
}

$('backBtn').onclick = () => {
  document.body.classList.remove('in-chat');
  state.activeId = null;
  showPlaceholder();
  renderChats();
  saveNav();
};
$('chatInfo').onclick = () => { if (state.activeId) openChatInfo(state.activeId); };

async function markRead(id) {
  const c = state.chats.get(id);
  if (!c || document.hidden) return;
  c.last_read_at = new Date(Math.max(Date.now(), ts(c.last_message_at))).toISOString();
  await sb.from('conversation_members').update({ last_read_at: c.last_read_at }).eq('conversation_id', id).eq('user_id', state.me.id);
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && state.activeId) { markRead(state.activeId); renderChats(); }
});

async function loadOlder(chatId, button) {
  const list = state.history.get(chatId) || [];
  if (!list.length) return;
  button.disabled = true;
  button.textContent = 'Загрузка…';
  const { data, error } = await sb.from('messages').select(MSG_COLUMNS)
    .eq('conversation_id', chatId).lt('created_at', list[0].created_at)
    .order('created_at', { ascending: false }).limit(PAGE);
  if (error) { button.disabled = false; button.textContent = 'Не получилось — ещё раз'; return; }
  await loadPeople(data.map((m) => m.sender_id));
  await Promise.all(data.map(decryptMessage));
  loadReactions(chatId, data.map((m) => m.id));
  const merged = new Map([...data, ...list].map((m) => [m.id, m]));
  state.history.set(chatId, [...merged.values()].sort(byTime));
  state.more.set(chatId, data.length === PAGE);
  state.shown.set(chatId, (state.shown.get(chatId) || RENDER_STEP) + data.length);
  if (state.activeId !== chatId) return;
  const box = $('messages');
  const fromBottom = box.scrollHeight - box.scrollTop;
  renderMessages({ keepScroll: true });
  box.scrollTop = box.scrollHeight - fromBottom;          // остаёмся на том же месте
}

const RENDER_STEP = 80;      // сколько сообщений рисуем сразу и добавляем по кнопке
/** Показать ещё n уже загруженных сообщений сверху, не сдвигая то, что на экране */
function showMore(chatId, n) {
  if (state.activeId !== chatId) return;
  state.shown.set(chatId, (state.shown.get(chatId) || RENDER_STEP) + n);
  const box = $('messages');
  const fromBottom = box.scrollHeight - box.scrollTop;
  renderMessages({ keepScroll: true });
  box.scrollTop = box.scrollHeight - fromBottom;
}
/** Сообщение есть в истории, но не нарисовано (выше окна) — расширить окно, чтобы оно появилось */
function ensureRendered(id) {
  if (msgEl(id)) return true;
  const all = state.history.get(state.activeId) || [];
  const i = all.findIndex((m) => String(m.id) === String(id));
  if (i === -1) return false;
  const need = all.length - i + 10;
  if (need > (state.shown.get(state.activeId) || RENDER_STEP)) { state.shown.set(state.activeId, need); renderMessages({ keepScroll: true }); }
  return !!msgEl(id);
}

const imgPool = new Map();   // ref -> уже загруженный <img> из прошлой отрисовки
const embedPool = new Map(); // id сообщения -> уже открытый плеер (не перезагружаем при перерисовке)
function renderMessages({ keepScroll = false, toBottom = false } = {}) {
  const box = $('messages');
  // Положение ленты запоминаем ДО того, как заберём из неё готовые фото и плееры: как только фото
  // уходит из ленты, браузер сам сдвигает прокрутку на его высоту, и лента «уезжала» вверх.
  const prevTop = box.scrollTop;
  const wasNearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 150;
  imgPool.clear();
  embedPool.clear();
  for (const fr of box.querySelectorAll('.embed-open[data-mid]')) embedPool.set(fr.dataset.mid, fr);
  for (const im of box.querySelectorAll('img.msg-img[data-ref]')) if (im.src) imgPool.set(im.dataset.ref, im);
  const c = state.chats.get(state.activeId);
  const all = (state.history.get(state.activeId) || []).filter((m) => !m.p?.mst);   // копии «Моих стикеров» в Избранном не показываем
  // Рисуем не всю историю, а последние сообщения (окно растёт по кнопке): длинная лента открывается быстро
  const list = all.slice(-(state.shown.get(state.activeId) || RENDER_STEP));
  const hiddenOlder = all.length > list.length;
  const nodes = [];
  if (hiddenOlder || state.more.get(state.activeId)) {
    const chatId = state.activeId;
    const more = h('button', { class: 'btn load-more', type: 'button', text: 'Показать более ранние' });
    more.onclick = () => (hiddenOlder ? showMore(chatId, RENDER_STEP) : loadOlder(chatId, more));
    nodes.push(more);
  }

  nodes.push(h('div', { class: 'sys-note' }, icon('lock'),
    h('span', { text: hasCurrentKey(state.activeId)
      ? 'Сквозное шифрование: прочитать сообщения и фото могут только участники чата.'
      : 'Ждём ключ шифрования — он придёт, когда собеседник откроет приложение.' })));

  for (const uid of c?.keyWarn || []) {
    nodes.push(h('div', { class: 'warn' },
      h('div', {}, h('b', { text: nameOf(uid) }),
        ' сменил ключ безопасности: новое устройство без кода или сброс. Если это не так, переписку могут пытаться перехватить — сверьте код безопасности, прежде чем доверять.'),
      h('button', { class: 'btn', text: 'Доверять новому ключу', onclick: async () => {
        keys.trusted[uid] = keys.pub.get(uid)?.fp;
        await saveTrusted();
        await shareChatKey(state.activeId);
        renderMessages();
      } })));
  }

  if (!list.length) {
    nodes.push(h('div', { class: 'empty-chat', text: c?.is_group ? 'Группа готова. Напишите первое сообщение.' : 'Здесь пока пусто. Скажите «привет».' }));
  }

  const firstRender = !state.seen.has(state.activeId);
  const seen = state.seen.get(state.activeId) || new Set();
  state.seen.set(state.activeId, seen);
  let lastDay = '', prev = null;
  for (const m of list) {
    const key = m.cid || m.id;
    const fresh = !firstRender && !seen.has(key);
    seen.add(key);
    const day = dayOf(m.created_at);
    if (day !== lastDay) { nodes.push(h('div', { class: 'day', text: day })); lastDay = day; prev = null; }
    const continued = prev && prev.sender_id === m.sender_id && ts(m.created_at) - ts(prev.created_at) < 5 * 60e3;
    nodes.push(bubble(m, { showName: c?.is_group && m.sender_id !== state.me.id && !continued, continued, fresh }));
    prev = m;
  }
  imgPool.clear();
  box.replaceChildren(...nodes);
  if (!$('searchBar').hidden && search.hits.length) requestAnimationFrame(() => { clearSearchMarks(); showHitQuiet(); });
  if (firstRender) {
    box.classList.remove('chat-enter'); void box.offsetWidth; box.classList.add('chat-enter');
    clearTimeout(box.enterT); box.enterT = setTimeout(() => box.classList.remove('chat-enter'), 450);
  }
  resolveImages(box);
  // Вниз — только при открытии чата, своём новом сообщении или если и так были внизу.
  // Иначе (читают, правят, пришла реакция, итог звонка) лента остаётся на месте.
  const stick = firstRender || toBottom || (!keepScroll && wasNearBottom);
  box.scrollTop = stick ? box.scrollHeight : prevTop;
  updateJumpDown();
}

/* Точечные обновления ленты: полная перерисовка 150+ пузырей на каждое сообщение заметно тормозила
   (на телефоне — до полсекунды на сообщение). Новое дорисовываем в конец, изменённое меняем на месте. */
const bubbleOpts = (m, prev) => {
  const c = state.chats.get(m.conversation_id);
  const sameDay = !!prev && dayOf(prev.created_at) === dayOf(m.created_at);
  const continued = sameDay && prev.sender_id === m.sender_id && ts(m.created_at) - ts(prev.created_at) < 5 * 60e3;
  return { sameDay, continued, showName: !!c?.is_group && m.sender_id !== state.me.id && !continued };
};
const msgEl = (id) => $('messages').querySelector(`.msg[data-id="${CSS.escape(String(id))}"]`);
/** Новое сообщение в конец ленты. Если оно не последнее или лента ещё не нарисована — рисуем целиком. */
function appendBubble(m, toBottom = false) {
  const box = $('messages');
  const list = state.history.get(state.activeId) || [];
  const i = list.indexOf(m), prev = list[i - 1];
  const seen = state.seen.get(state.activeId);
  const rendered = [...box.querySelectorAll('.msg[data-id]')].pop();
  if (i === -1 || i !== list.length - 1 || !seen || (prev ? rendered?.dataset.id !== String(prev.id) : !!rendered)) {
    return renderMessages({ toBottom });
  }
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 150;
  box.querySelector(':scope > .empty-chat')?.remove();
  const o = bubbleOpts(m, prev);
  if (!o.sameDay) box.append(h('div', { class: 'day', text: dayOf(m.created_at) }));
  const key = m.cid || m.id;
  const fresh = !seen.has(key);
  seen.add(key);
  state.shown.set(state.activeId, (state.shown.get(state.activeId) || RENDER_STEP) + 1);   // окно не «съезжает»
  const el = bubble(m, { showName: o.showName, continued: o.continued, fresh });
  box.append(el);
  resolveImages(el);
  if (toBottom || nearBottom) box.scrollTop = box.scrollHeight;
  updateJumpDown();
}
/** Заменить один пузырь (правка, итог звонка, автоочистка) — без перерисовки всей ленты */
function replaceBubble(m, oldId = m.id) {
  const box = $('messages');
  const list = state.history.get(state.activeId) || [];
  const i = list.findIndex((x) => x.id === m.id);
  const old = msgEl(oldId);
  if (i === -1 || !old) return renderMessages();
  const top = box.scrollTop;                                 // до переноса фото (см. renderMessages)
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 150;
  imgPool.clear(); embedPool.clear();
  for (const im of old.querySelectorAll('img.msg-img[data-ref]')) if (im.src) imgPool.set(im.dataset.ref, im);
  for (const fr of old.querySelectorAll('.embed-open[data-mid]')) embedPool.set(fr.dataset.mid, fr);
  const o = bubbleOpts(m, list[i - 1]);
  const el = bubble(m, { showName: o.showName, continued: o.continued, fresh: false });
  imgPool.clear(); embedPool.clear();
  old.replaceWith(el);
  resolveImages(el);
  box.scrollTop = nearBottom ? box.scrollHeight : top;
  updateJumpDown();
}

function bubble(m, { showName, continued, fresh }) {
  const p = m.p;
  const mine = m.sender_id === state.me.id;
  if (!mine && state.blocked.has(m.sender_id)) {
    return h('div', { class: 'msg hidden-msg', dataset: { id: m.id } }, 'Сообщение от заблокированного пользователя');
  }
  const classes = ['msg', mine && 'mine', p?.img && 'photo', (!p || p.bad || p.missing) && 'locked', continued && 'cont', m.sigOk === false && 'forged', fresh && 'msg-in'];
  const el = h('div', { class: classes.filter(Boolean).join(' '), dataset: { id: m.id } });
  if (showName) {
    el.append(h('div', { class: 'msg-from', vars: { '--h': hueOfUser(m.sender_id) }, title: 'Открыть профиль',
      onclick: (e) => { e.stopPropagation(); openUserProfile(m.sender_id); } }, nickLine(m.sender_id, nameOf(m.sender_id), roleBadge(m.sender_id, true))));
  }
  if (p?.f) el.append(h('div', { class: 'msg-fwd' }, icon('bookmark'), p.f.s === state.me.id ? 'Ваше сообщение' : 'От ' + (state.people.has(p.f.s) ? nameOf(p.f.s) : p.f.n || '…')));
  if (p?.r) {
    el.append(h('button', { class: 'msg-quote', type: 'button', onclick: () => jumpTo(p.r.id) },
      h('b', { text: nameOf(p.r.s) }), h('span', { text: p.r.t ? stripMarkdown(p.r.t) : p.r.v ? '🎤 Голосовое' : p.r.st ? '🙂 Стикер' : p.r.fn ? '📎 ' + p.r.fn : 'Фото' })));
  }
  if (p?.img?.gone) el.append(h('div', { class: 'media-gone' }, icon('attach'), p.img.st ? 'Стикер удалён через 30 дней' : 'Фото удалено через 30 дней, чтобы освободить место'));
  else if (p?.img) {
    // уже показанное фото переносим в новый пузырь как есть — чтобы оно не мигало при перерисовке
    const reused = imgPool.get(p.img.path || p.img.hash);
    if (reused) imgPool.delete(p.img.path || p.img.hash);
    const img = reused || h('img', { class: 'msg-img', alt: 'Фото', dataset: {
      ref: p.img.path || p.img.hash, path: p.img.path || '', hash: p.img.hash || '', nodes: (p.img.nodes || []).join(','),
      aad: p.img.a === 2 ? 'img|' + m.conversation_id : p.img.path, iv: p.img.iv, mime: p.img.mime || 'image/jpeg', chat: m.conversation_id,
      kv: p.img.kv || m.key_version || 1,
    } });
    if (p.img.w && p.img.h) img.style.aspectRatio = `${p.img.w} / ${p.img.h}`;
    img.onclick = () => img.src && openLightbox(img.src);
    el.append(img);
  }
  if (p?.v?.gone) el.append(h('div', { class: 'media-gone' }, icon('mic'), 'Голосовое ' + fmtDur(p.v.dur) + ' удалено через 30 дней'));
  else if (p?.v) { el.classList.add('voice'); el.append(voiceBubble(m)); }
  if (p?.call) { el.classList.add('call-msg'); el.append(callBubble(m)); }
  if (p?.file?.gone) el.append(h('div', { class: 'media-gone' }, icon('file'), `«${p.file.name}» удалён через 30 дней`));
  else if (p?.file) { el.classList.add('file-msg'); el.append(fileBubble(m)); }
  if (p?.st) {
    el.classList.add('sticker');
    const box = h('div', { class: 'sticker-art', title: stickerLabel(p.st), onclick: (e) => { e.stopPropagation(); box.classList.remove('boing'); void box.offsetWidth; box.classList.add('boing'); } });
    box.innerHTML = stickerSvg(p.st, 150);                // только наши нарисованные части
    el.append(box);
  }
  if (p?.img?.st && !p.img.gone) el.classList.add('sticker', 'sticker-img');
  const text = !p ? 'Сообщение ещё не расшифровано'
    : p.missing ? 'Сообщение сейчас недоступно: узлы сети не отвечают'
    : p.bad ? 'Не удалось расшифровать' : p.t;
  if (text) el.append(p?.t && text === p.t ? h('div', { class: 'msg-text md' }, renderMarkdown(text)) : h('div', { class: 'msg-text', text }));
  if (m.sigOk === false) el.append(h('div', { class: 'msg-forged' }, icon('warn'), 'Подпись не совпадает — возможна подделка'));

  const emb = p?.t && !p.bad ? findEmbed(p.t) : null;
  if (emb) el.append(embedCard(m, emb));
  const rx = reactionChips(m);
  if (rx) el.append(rx);
  const meta = h('span', { class: 'msg-meta' });
  if (m.edited_at && !p?.call && !p?.img?.gone && !p?.v?.gone) meta.append(h('span', { text: 'изменено' }));
  meta.append(h('span', { class: 'time', text: timeOf(m.created_at) }));
  if (mine && m.pending) meta.append(h('span', { class: 'ticks pending', title: 'Отправляется' }, icon('clock')));
  else if (mine) {
    const read = isReadByOthers(m);
    meta.append(h('span', { class: 'ticks' + (read ? ' read' : ''), title: read ? 'Прочитано' : 'Отправлено', text: read ? '✓✓' : '✓' }));
  }
  el.append(meta);
  if (m.pending) el.classList.add('pending');
  else attachMenu(el, m);
  return el;
}

/** Прочитано ли моё сообщение: в личном чате — собеседником, в группе — хотя бы одним участником */
function isReadByOthers(m) {
  for (const [uid, at] of state.reads) if (uid !== state.me.id && ts(at) >= ts(m.created_at)) return true;
  return false;
}

/** Обновить только галочки прочтения — без перерисовки ленты */
function patchTicks() {
  const box = $('messages');
  const byId = new Map((state.history.get(state.activeId) || []).map((m) => [String(m.id), m]));
  for (const el of box.querySelectorAll('.msg.mine[data-id]')) {
    const m = byId.get(el.dataset.id), t = el.querySelector(':scope > .msg-meta .ticks');
    if (!m || !t) continue;
    const read = isReadByOthers(m);
    if (t.classList.contains('read') === read) continue;
    t.classList.toggle('read', read);
    t.textContent = read ? '✓✓' : '✓';
    t.title = read ? 'Прочитано' : 'Отправлено';
  }
}

/** Кнопка «вниз», когда пролистал вверх */
function updateJumpDown() {
  const box = $('messages');
  let btn = $('jumpDown');
  if (!btn) {
    btn = h('button', { type: 'button', id: 'jumpDown', class: 'jump-down', title: 'Вниз', onclick: () => box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' }) }, icon('back'));
    box.parentElement.append(btn);
    box.addEventListener('scroll', updateJumpDown, { passive: true });
  }
  btn.classList.toggle('show', !box.hidden && box.scrollHeight - box.scrollTop - box.clientHeight > 400);
}
function jumpTo(id) {
  if (!ensureRendered(id)) return;
  const el = msgEl(id);
  if (!el) return;
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
}

/* ---------- Меню сообщения: правый клик или долгое нажатие ---------- */
function attachMenu(el, m) {
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); openMenu(m, e.clientX, e.clientY); });
  let timer = null;
  el.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    timer = setTimeout(() => { timer = null; navigator.vibrate?.(10); openMenu(m, t.clientX, t.clientY); }, 450);
  }, { passive: true });
  const cancel = () => { clearTimeout(timer); timer = null; };
  el.addEventListener('touchend', cancel);
  el.addEventListener('touchmove', cancel, { passive: true });
}

function closeMenu() { document.querySelector('.menu')?.remove(); }
function openMenu(m, x, y) {
  closeMenu();
  if (!m.p || m.p.bad || m.p.missing) return;
  const mine = m.sender_id === state.me.id;
  const c = state.chats.get(m.conversation_id);
  const items = [];
  if (c && !writeBlock(c)) items.push(['reply', 'Ответить', () => setCompose({ mode: 'reply', msg: m })]);
  if (m.p.t) items.push(['copy', 'Копировать', () => navigator.clipboard?.writeText(m.p.t)]);
  if (state.savedId && m.conversation_id !== state.savedId && !m.p.img?.gone && !m.p.v?.gone && !m.p.file?.gone) items.push(['bookmark', 'В избранное', () => saveToFavorites(m)]);
  if (m.p.img?.st && !m.p.img.gone) items.push(['smile', 'В мои стикеры', () => saveCustomSticker(m)]);
  if (mine && !m.p.img && !m.p.v && !m.p.call && !m.p.st && !m.p.file && c && !writeBlock(c)) items.push(['edit', 'Изменить', () => setCompose({ mode: 'edit', msg: m })]);
  if (mine) items.push(['trash', 'Удалить у всех', () => deleteMessage(m), 'danger']);
  const canReact = !!c && /^\d+$/.test(String(m.id)) && !(!c.is_group && state.blocked.has(otherOf(c)));
  if (!items.length && !canReact) return;
  const mineNow = state.reactions.get(m.id)?.get(state.me.id);
  const bar = canReact ? h('div', { class: 'menu-react' }, ...QUICK_REACTIONS.map((e) => h('button', {
    type: 'button', class: e === mineNow ? 'on' : '', text: e, title: e, onclick: () => { closeMenu(); react(m, e); } }))) : null;
  const menu = h('div', { class: 'menu', role: 'menu' }, bar, ...items.map(([ic, label, fn, cls]) =>
    h('button', { class: cls || '', role: 'menuitem', onclick: () => { closeMenu(); fn(); } }, icon(ic), label)));
  document.body.append(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + 'px';
  menu.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + 'px';
}
addEventListener('pointerdown', (e) => { if (!e.target.closest('.menu')) closeMenu(); });
addEventListener('resize', closeMenu);
document.addEventListener('scroll', closeMenu, true);

async function deleteMessage(m) {
  if (!confirm('Удалить сообщение у всех?')) return;
  // сначала само сообщение: если база откажет, вложения должны остаться на месте
  const { error } = await sb.from('messages').delete().eq('id', m.id);
  if (error) return inlineError('Не удалилось: ' + humanError(error));
  removeMessage(m.id);
  if (m.nodes?.length && m.ct_hash) net.del(m.nodes, `${m.conversation_id}/${m.ct_hash}`);
  for (const media of [m.p?.img, m.p?.v, m.p?.file]) dropMedia(m.conversation_id, media);
}
/** Убрать вложение (фото, голосовое, файл) с узлов или из хранилища центра. true — получилось или нечего убирать. */
async function dropMedia(chatId, media) {
  if (!media || media.gone) return true;
  if (media.parts) {                                       // большой файл частями
    let ok = true;
    for (const pt of media.parts) {
      if (pt.n?.length) await net.del(pt.n, `${chatId}/${pt.h}`).catch(() => {});
      else if (pt.p) { const { error } = await sb.storage.from(BUCKET).remove([pt.p]).catch((e) => ({ error: e })); if (error) ok = false; }
    }
    return ok;
  }
  if (media.hash && media.nodes?.length) { await net.del(media.nodes, `${chatId}/${media.hash}`).catch(() => {}); return true; }
  if (media.path) {                                        // старый способ: файл в хранилище центра (удалить можно после update-12)
    const { data, error } = await sb.storage.from(BUCKET).remove([media.path]).catch((e) => ({ error: e }));
    return !error && !!data?.length;
  }
  return true;
}

function removeMessage(id) {
  state.reactions.delete(id);
  for (const [chatId, list] of state.history) {
    const i = list.findIndex((x) => x.id === id);
    if (i === -1) continue;
    list.splice(i, 1);
    const c = state.chats.get(chatId);
    if (c) setLast(c, list[list.length - 1]);
    if (chatId === state.activeId) renderMessages();
    renderChats();
    return;
  }
  // Сообщения нет в загруженных историях. Сервер присылает такие события про ЛЮБЫЕ удаления
  // (без подробностей), поэтому не дёргаем список на каждое — раз в несколько секунд, не чаще.
  clearTimeout(removeMessage.t);
  removeMessage.t = setTimeout(() => { if (state.me) loadChats(); }, 4000);
}

/* ---------- Ответ / изменение ---------- */
function setCompose(next) {
  const wasEdit = state.compose?.mode === 'edit';
  state.compose = next;
  queueMicrotask(syncMic);
  if (!next) {
    $('composeBar').hidden = true;
    if (wasEdit) { textArea.value = ''; autosize(); }
    return;
  }
  const p = next.msg.p;
  setIcon($('composeBar'), next.mode === 'edit' ? 'edit' : 'reply');
  $('composeTitle').textContent = next.mode === 'edit' ? 'Изменение' : 'Ответ ' + nameOf(next.msg.sender_id);
  $('composeText').textContent = p.t ? stripMarkdown(p.t) : p.v ? '🎤 Голосовое' : p.st || p.img?.st ? '🙂 Стикер' : p.file ? '📎 ' + p.file.name : 'Фото';
  $('composeBar').hidden = false;
  if (next.mode === 'edit') { textArea.value = p.t || ''; autosize(); }
  textArea.focus();
}

function resolveImages(root) {
  for (const img of root.querySelectorAll('img[data-ref]')) {
    const { ref, path, hash, nodes, aad, iv, mime, chat } = img.dataset;
    if (state.images.has(ref)) { img.src = state.images.get(ref); continue; }
    (async () => {
      try {
        const key = chatKey(chat, +img.dataset.kv || 1);
        if (!key) return;
        let cipher;
        if (path) {
          const { data, error } = await sb.storage.from(BUCKET).download(path);
          if (error) throw error;
          cipher = await data.arrayBuffer();
        } else {
          cipher = await net.get(nodes.split(',').filter(Boolean), `${chat}/${hash}`, hash);
          if (!cipher) throw new Error('missing');
        }
        const plain = await E2E.openBytes(key, cipher, iv, aad);
        const url = URL.createObjectURL(new Blob([plain], { type: mime }));
        state.images.set(ref, url);
        img.src = url;
        const box = $('messages');
        if (box.scrollHeight - box.scrollTop - box.clientHeight < 500) box.scrollTop = box.scrollHeight;
      } catch { img.alt = 'Фото не открылось'; }
    })();
  }
}

function openLightbox(src, round = false) {
  const lb = h('div', { class: 'lightbox', onclick: () => lb.remove() }, h('img', { src, alt: '', class: round ? 'round' : '' }));
  document.body.append(lb);
}
/** Большая аватарка: нажать — посмотреть фото целиком */
function zoomAvatar(el, id) {
  const src = photoOf(id);
  if (!src) return el;
  el.classList.add('zoomable');
  el.title = 'Посмотреть фото';
  el.addEventListener('click', (e) => { e.stopPropagation(); openLightbox(src, true); });
  return el;
}

/** Короткое всплывающее сообщение внизу экрана */
function toast(text) {
  document.querySelector('.toast')?.remove();
  const t = h('div', { class: 'toast', role: 'status', text });
  document.body.append(t);
  setTimeout(() => t.classList.add('out'), 1800);
  setTimeout(() => t.remove(), 2200);
}
/* Скрытые сбои видны команде: если у создателя, тестера или модератора в приложении случилась ошибка кода,
   внизу на 12 секунд появляется плашка с её текстом и местом — чтобы прислать скриншот (на телефоне консоли нет).
   Обычным людям ничего не показываем. */
function showCodeError(what, where) {
  try {
    const me = state.me?.id;
    if (!me || !(roleOf(me) || state.badges.get(me)?.size)) return;
    const text = String(what || 'ошибка').slice(0, 220) + (where ? ' · ' + where : '');
    if (/ResizeObserver loop|Script error\.?$/.test(text)) return;
    document.querySelector('.code-error')?.remove();
    const el = h('div', { class: 'code-error', role: 'alert' }, h('b', { text: 'Сбой в приложении — пришлите скриншот: ' }), text);
    el.addEventListener('click', () => el.remove());
    document.body.append(el);
    setTimeout(() => el.remove(), 12000);
  } catch {}
}
addEventListener('error', (e) => showCodeError(e.message, e.filename ? e.filename.split('/').pop().split('?')[0] + ':' + e.lineno : ''));
addEventListener('unhandledrejection', (e) => showCodeError(e.reason?.message || e.reason, (e.reason?.stack || '').split('\n')[1]?.trim().split('/').pop() || ''));
function inlineError(text) {
  const box = $('messages');
  box.append(h('div', { class: 'inline-err', text }));
  box.scrollTop = box.scrollHeight;
}

/* =====================================================================
   Отправка
   ===================================================================== */
const textArea = $('text');
function autosize() {
  textArea.style.height = 'auto';
  textArea.style.height = Math.min(textArea.scrollHeight + 2, 140) + 'px';
  syncMic();
}
textArea.addEventListener('input', () => { autosize(); if (textArea.value) sendTyping(); syncMic(); });
/** Пустое поле — показываем микрофон, есть текст — кнопку «Отправить» */
function syncMic() {
  const voice = !textArea.value.trim() && state.compose?.mode !== 'edit' && !!window.MediaRecorder;
  $('composer').classList.toggle('can-voice', voice);
}
$('composeCancel').onclick = () => setCompose(null);
/** Ctrl/⌘ + B, I, U, E, Shift+X, Shift+P — обернуть выделенный текст разметкой */
const MD_KEYS = { b: '**', i: '*', u: '__', e: '`', X: '~~', P: '||' };
function wrapSelection(mark) {
  const { selectionStart: a, selectionEnd: b, value } = textArea;
  const sel = value.slice(a, b);
  textArea.setRangeText(mark + sel + mark, a, b, 'end');
  if (!sel) textArea.setSelectionRange(a + mark.length, a + mark.length);
  else textArea.setSelectionRange(a + mark.length, b + mark.length);
  textArea.dispatchEvent(new Event('input'));
}
textArea.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.altKey) {
    const k = e.shiftKey ? e.key.toUpperCase() : e.key.toLowerCase();
    const mark = (e.shiftKey ? { X: MD_KEYS.X, P: MD_KEYS.P } : { b: MD_KEYS.b, i: MD_KEYS.i, u: MD_KEYS.u, e: MD_KEYS.e })[k];
    if (mark) { e.preventDefault(); wrapSelection(mark); return; }
  }
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && isDesktop()) { e.preventDefault(); const f = $('composer'); f.requestSubmit ? f.requestSubmit() : f.dispatchEvent(new Event('submit', { cancelable: true })); }
});
textArea.addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.files || [])];
  if (!files.length) return;
  e.preventDefault();
  for (const f of files) f.type.startsWith('image/') ? sendImage(f) : sendFile(f);
});

async function canSend(chatId) {
  if (await ensureChatKey(chatId).catch(() => false)) return true;
  inlineError('Ключ шифрования ещё не получен — он придёт, когда собеседник откроет приложение.');
  return false;
}

/** Ключ чата сменился (кто-то вышел из группы)? Обновляем версию и получаем новый ключ. */
async function refreshKeyVersion(chatId) {
  const before = currentVersion(chatId);
  await loadChats();
  if (currentVersion(chatId) === before) return false;
  return ensureChatKey(chatId);
}
const isRlsError = (e) => /row-level security|stale key/i.test(String(e?.message || e));

async function insertMessage(chatId, payload, retried = false, cid = uuid()) {
  const row = await sealMessage(chatId, payload, cid);
  const { data, error } = await sb.from('messages')
    .insert({ conversation_id: chatId, sender_id: state.me.id, ...row })
    .select(MSG_COLUMNS).single();
  if (error) {
    if (row.nodes) net.del(row.nodes, `${chatId}/${row.ct_hash}`);   // шифр уже лёг на узлы — убираем, раз сообщения не будет
    if (!retried && isRlsError(error) && (await refreshKeyVersion(chatId))) return insertMessage(chatId, payload, true, cid);
    throw error;
  }
  data.p = payload;
  data.sigOk = row.sig ? true : null;
  return data;
}

/** Цитата для ответа: кто, что (коротко) и id исходного сообщения — всё внутри шифра */
function replyRef() {
  if (state.compose?.mode !== 'reply') return undefined;
  const m = state.compose.msg;
  return { id: m.id, s: m.sender_id, t: (m.p.t || (m.p.st || m.p.img?.st ? '' : m.p.img ? 'Фото' : '')).slice(0, 120), v: m.p.v ? 1 : undefined, st: m.p.st || m.p.img?.st ? 1 : undefined, fn: m.p.file ? m.p.file.name.slice(0, 80) : undefined };
}

async function editMessage(m, newText) { return updatePayload(m, { ...m.p, t: newText }); }
async function updatePayload(m, payload, retried = false) {
  const row = await sealMessage(m.conversation_id, payload, m.cid || uuid());
  delete row.cid;                                         // id сообщения при правке не меняется
  const oldKey = m.nodes?.length && m.ct_hash ? [m.nodes, `${m.conversation_id}/${m.ct_hash}`] : null;
  const { data, error } = await sb.from('messages').update(row).eq('id', m.id).select(MSG_COLUMNS).single();
  if (error) {
    if (row.nodes) net.del(row.nodes, `${m.conversation_id}/${row.ct_hash}`);
    if (!retried && isRlsError(error) && (await refreshKeyVersion(m.conversation_id))) return updatePayload(m, payload, true);
    throw error;
  }
  if (oldKey) net.del(...oldKey);                         // старую версию убираем с узлов
  data.p = payload;
  data.sigOk = data.sig ? true : null;
  upsertMessage(data);
}

$('composer').onsubmit = async (e) => {
  const sendBtn = $('composer').querySelector('.send');
  if ($('text').value.trim()) { sendBtn.classList.remove('sent'); void sendBtn.offsetWidth; sendBtn.classList.add('sent'); }
  e.preventDefault();
  const content = textArea.value.trim();
  const chatId = state.activeId;
  if (!content || !chatId) return;
  // Сразу забираем текст из поля: повторный Enter, пока идёт отправка, не пошлёт его второй раз
  const compose = state.compose;
  const payload = { t: content, r: replyRef() };
  textArea.value = '';
  autosize();
  setCompose(null);
  /** Не отправилось — вернуть текст в поле (если человек ещё в этом чате и ничего нового не набрал) */
  const restore = () => {
    if (state.activeId !== chatId || textArea.value) return;
    if (compose) setCompose(compose);
    textArea.value = content; autosize();
  };
  if (compose?.mode === 'edit' && compose.msg.p?.t === content) return;   // текст не поменялся — нечего сохранять
  if (!(await canSend(chatId))) return restore();
  if (compose?.mode === 'edit') {
    try { await editMessage(compose.msg, content); } catch (err) { restore(); inlineError(sendError(err)); }
    return;
  }
  // Сразу показываем сообщение с часиками — не ждём сервер (на мобильном это 0,5–2 с)
  const cid = uuid();
  const temp = { id: 'tmp-' + cid, cid, conversation_id: chatId, sender_id: state.me.id, p: payload, created_at: new Date().toISOString(), pending: true, key_version: currentVersion(chatId) };
  const hist = state.history.get(chatId);
  if (hist) { hist.push(temp); if (state.activeId === chatId) appendBubble(temp, true); }
  try {
    await addMessage(await insertMessage(chatId, payload, false, cid));
  } catch (err) {
    const h2 = state.history.get(chatId), k = h2 ? h2.indexOf(temp) : -1;
    if (k !== -1) h2.splice(k, 1);
    msgEl(temp.id)?.remove();
    restore();
    inlineError(sendError(err));
  }
};

function sendError(err) {
  const m = String(err?.message || err);
  if (/not banned/i.test(m)) return 'Не отправилось: аккаунт заблокирован создателем';
  if (/row-level security/i.test(m)) return 'Не отправилось: вы не можете писать в этот чат';
  return 'Не отправилось: ' + humanError(err);
}

const ALBUM_MAX = 10;
$('fileInput').onchange = async () => {
  const all = [...$('fileInput').files];
  $('fileInput').value = '';
  if (!all.length) return;
  const isPhoto = (f) => /^image\/(jpeg|png|webp|gif|heic|heif|avif)$/.test(f.type);
  for (const f of all.filter((f) => !isPhoto(f))) await sendFile(f);
  const files = all.filter(isPhoto);
  if (!files.length) return;
  if (!hasPlus() && files.length > 1) inlineError('Альбомы до 10 фото — с Плюсом. Отправляю первое фото.');
  const list = hasPlus() ? files.slice(0, ALBUM_MAX) : files.slice(0, 1);
  for (const f of list) await sendImage(f);
};

async function sendImage(file, target = null, extra = null, opts = {}) {
  const chatId = target || state.activeId;
  if (!chatId) return;
  if (!file.type.startsWith('image/')) return inlineError('Можно отправлять только картинки');
  if (!(await canSend(chatId))) return;
  // подпись — текст из поля (кроме стикеров и режима правки); поле очищаем сразу, чтобы набранное дальше не пропало
  const takeCaption = !extra && !opts.sticker && state.compose?.mode !== 'edit' && chatId === state.activeId;
  const caption = extra ? (extra.t || '') : takeCaption ? textArea.value.trim() : '';
  if (takeCaption && caption) { textArea.value = ''; autosize(); }
  $('uploading').hidden = false;
  let uploadedNodes = [], uploadedKey = null;
  try {
    const { blob, type, w, h: height } = opts.sticker ? await stickerImage(file) : await shrinkImage(file);
    if (blob.size > 6 * 1024 * 1024) throw new Error('Картинка слишком большая');
    const kv = currentVersion(chatId);
    const sealed = await E2E.sealBytes(chatKey(chatId, kv), await blob.arrayBuffer(), 'img|' + chatId);
    const bytes = new Uint8Array(sealed.data);
    const hash = await E2E.sha256hex(bytes);
    uploadedKey = `${chatId}/${hash}`;
    const img = { iv: sealed.iv, mime: type, w, h: height, a: 2, hash, kv };
    if (opts.sticker) img.st = 1;
    const nodes = await net.put(`${chatId}/${hash}`, bytes).catch(() => []);
    uploadedNodes = nodes;
    if (nodes.length) img.nodes = nodes;
    else {                                                // узлов нет — кладём в хранилище центра, как раньше
      img.path = `${chatId}/${uuid()}.bin`;
      const { error } = await sb.storage.from(BUCKET).upload(img.path, new Blob([bytes], { type: 'application/octet-stream' }),
        { contentType: 'application/octet-stream' });
      if (error) throw error;
    }
    state.images.set(img.path || hash, URL.createObjectURL(blob));
    const msg = await insertMessage(chatId, extra ? { t: caption, img, f: extra.f } : { t: caption, img, r: replyRef() });
    if (!extra && state.compose?.mode === 'reply') setCompose(null);
    addMessage(msg);
  } catch (err) {
    if (uploadedNodes.length && uploadedKey) net.del(uploadedNodes, uploadedKey);   // не оставляем фото без сообщения
    if (takeCaption && caption && !textArea.value) { textArea.value = caption; autosize(); }
    inlineError(sendError(err).replace('Не отправилось', 'Фото не отправилось'));
  } finally {
    $('uploading').hidden = true;
  }
}

/** Картинка из файла для рисования на canvas. createImageBitmap быстрый, но Safari на iOS 15 (iPhone 7)
 *  падает на части фото с камеры (HEIC и др.): «An error occured reading the Blob argument».
 *  Тогда — через обычный <img>: его Safari декодирует всегда (и сам поворачивает по EXIF). */
async function decodeImage(file) {
  try { return await createImageBitmap(file); } catch (e1) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.decoding = 'async';
      await new Promise((ok, bad) => { img.onload = ok; img.onerror = () => bad(new Error('Не получилось открыть эту картинку — попробуй другое фото или скриншот')); img.src = url; });
      try { await img.decode?.(); } catch {}
      if (!img.naturalWidth) throw new Error('Не получилось открыть эту картинку — попробуй другое фото или скриншот');
      return { width: img.naturalWidth, height: img.naturalHeight, src: img };
    } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
  }
}
const drawable = (b) => b.src || b;
/** canvas.toBlob на старых iPhone иногда отдаёт null — пробуем ещё раз через dataURL */
async function canvasBlob(canvas, type, q) {
  let blob = await new Promise((r) => canvas.toBlob(r, type, q));
  if (!blob) { const d = canvas.toDataURL(type, q); blob = await (await fetch(d)).blob(); }
  return blob;
}

/** Уменьшаем фото до 1600 px (с Плюсом — до 2560 px): экономит бесплатный 1 ГБ хранилища. */
async function shrinkImage(file) {
  const bmp = await decodeImage(file);
  if (file.type === 'image/gif' && file.size < 4 * 1024 * 1024) return { blob: file, type: 'image/gif', w: bmp.width, h: bmp.height };
  const max = hasPlus() ? 2560 : 1600;                   // с Плюсом — фото в высоком качестве
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const canvas = h('canvas', { width: Math.round(bmp.width * scale), height: Math.round(bmp.height * scale) });
  canvas.getContext('2d').drawImage(drawable(bmp), 0, 0, canvas.width, canvas.height);
  const blob = await canvasBlob(canvas, 'image/jpeg', hasPlus() ? 0.9 : 0.82);
  return { blob, type: 'image/jpeg', w: canvas.width, h: canvas.height };
}


/* =====================================================================
   Файлы: любые до 5 МБ, шифруются и хранятся у партнёров, как фото
   ===================================================================== */
const FILE_MAX = 5 * 1024 * 1024, FILE_MAX_PREMIUM = 25 * 1024 * 1024, FILE_PART = 4 * 1024 * 1024;
const fmtSize = (n) => (n < 1024 ? n + ' Б' : n < 1048576 ? (n / 1024).toFixed(n < 10240 ? 1 : 0).replace('.', ',') + ' КБ' : (n / 1048576).toFixed(1).replace('.', ',') + ' МБ');
function fileKind(name, mime) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (ext === 'pdf') return ['PDF', 0];
  if (['doc', 'docx', 'odt', 'rtf', 'txt', 'md'].includes(ext)) return ['DOC', 220];
  if (['xls', 'xlsx', 'ods', 'csv'].includes(ext)) return ['XLS', 140];
  if (['ppt', 'pptx', 'odp', 'key'].includes(ext)) return ['PPT', 25];
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return ['ZIP', 45];
  if (/^audio\//.test(mime) || ['mp3', 'wav', 'ogg', 'm4a', 'flac'].includes(ext)) return ['♪', 280];
  if (/^video\//.test(mime) || ['mp4', 'mov', 'webm', 'mkv'].includes(ext)) return ['▶', 320];
  if (['apk', 'exe', 'msi', 'dmg'].includes(ext)) return ['APP', 0];
  return [(ext || 'FILE').slice(0, 4).toUpperCase(), 230];
}
async function sendFile(file, target = null, extra = null) {
  const chatId = target || state.activeId;
  if (!chatId) return;
  if (file.size > (isPremium() ? FILE_MAX_PREMIUM : FILE_MAX)) return inlineError(isPremium() ? `«${file.name}» больше 25 МБ` : `«${file.name}» больше 5 МБ. С Премиумом можно до 25 МБ`);
  if (!file.size) return inlineError(`«${file.name}» пустой`);
  if (!(await canSend(chatId))) return;
  $('uploading').hidden = false;
  let uploadedNodes = [], key = null;
  try {
    const kv = currentVersion(chatId);
    const sealed = await E2E.sealBytes(chatKey(chatId, kv), await file.arrayBuffer(), 'file|' + chatId);
    const bytes = new Uint8Array(sealed.data);
    const hash = await E2E.sha256hex(bytes);
    key = `${chatId}/${hash}`;
    const meta = { name: String(file.name || 'файл').slice(0, 120), size: file.size, mime: file.type || 'application/octet-stream', iv: sealed.iv, hash, kv };
    if (bytes.length > FILE_PART) {
      // Большой файл (Премиум): узлы и хранилище принимают куски до 6–7 МБ, поэтому шифртекст режем на части
      meta.parts = []; key = null;
      for (let o = 0; o < bytes.length; o += FILE_PART) {
        const part = bytes.subarray(o, o + FILE_PART), ph = await E2E.sha256hex(part);
        const pn = await net.put(`${chatId}/${ph}`, part).catch(() => []);
        if (pn.length) meta.parts.push({ h: ph, n: pn });
        else {
          const path = `${chatId}/${uuid()}.bin`;
          const { error } = await sb.storage.from(BUCKET).upload(path, new Blob([part], { type: 'application/octet-stream' }), { contentType: 'application/octet-stream' });
          if (error) { await dropMedia(chatId, meta); throw error; }
          meta.parts.push({ h: ph, p: path });
        }
      }
    } else {
    const nodes = await net.put(key, bytes).catch(() => []);
    uploadedNodes = nodes;
    if (nodes.length) meta.nodes = nodes;
    else {
      meta.path = `${chatId}/${uuid()}.bin`;
      const { error } = await sb.storage.from(BUCKET).upload(meta.path, new Blob([bytes], { type: 'application/octet-stream' }), { contentType: 'application/octet-stream' });
      if (error) throw error;
    }
    }
    state.images.set('f:' + (meta.path || hash), URL.createObjectURL(file));
    const caption = extra ? extra.t || '' : '';
    const msg = await insertMessage(chatId, extra ? { file: meta, t: caption, f: extra.f } : { file: meta, r: replyRef() });
    if (!extra && state.compose?.mode === 'reply') setCompose(null);
    addMessage(msg);
  } catch (err) {
    if (uploadedNodes.length && key) net.del(uploadedNodes, key);
    inlineError(sendError(err).replace('Не отправилось', `«${file.name}» не отправился`));
  } finally {
    $('uploading').hidden = true;
  }
}
async function fileBlobUrl(m) {
  const fl = m.p.file, ref = 'f:' + (fl.path || fl.hash);
  if (state.images.has(ref)) return state.images.get(ref);
  const key = chatKey(m.conversation_id, fl.kv || m.key_version || 1);
  if (!key) throw new Error('нет ключа');
  let cipher;
  if (fl.parts) {
    const bufs = [];
    for (const pt of fl.parts) {
      let b;
      if (pt.p) {
        const { data, error } = await sb.storage.from(BUCKET).download(pt.p);
        if (error) throw error;
        b = await data.arrayBuffer();
      } else b = await net.get(pt.n || [], `${m.conversation_id}/${pt.h}`, pt.h);
      if (!b) throw new Error('missing');
      bufs.push(new Uint8Array(b));
    }
    const all = new Uint8Array(bufs.reduce((n, b) => n + b.length, 0));
    let o = 0;
    for (const b of bufs) { all.set(b, o); o += b.length; }
    cipher = all.buffer;
  } else if (fl.path) {
    const { data, error } = await sb.storage.from(BUCKET).download(fl.path);
    if (error) throw error;
    cipher = await data.arrayBuffer();
  } else {
    cipher = await net.get(fl.nodes || [], `${m.conversation_id}/${fl.hash}`, fl.hash);
    if (!cipher) throw new Error('missing');
  }
  const plain = await E2E.openBytes(key, cipher, fl.iv, 'file|' + m.conversation_id);
  const url = URL.createObjectURL(new Blob([plain], { type: fl.mime || 'application/octet-stream' }));
  state.images.set(ref, url);
  return url;
}
function fileBubble(m) {
  const fl = m.p.file;
  const [label, hue] = fileKind(fl.name, fl.mime);
  const status = h('small', { text: fmtSize(fl.size) });
  const open = async (e) => {
    e.stopPropagation();
    status.textContent = 'Расшифровываю…';
    try {
      const url = await fileBlobUrl(m);
      const a = h('a', { href: url, download: fl.name });
      document.body.append(a); a.click(); a.remove();
      status.textContent = fmtSize(fl.size) + ' · скачано';
    } catch (err) {
      status.textContent = /missing/.test(err?.message) ? 'Сейчас недоступен: узлы сети не отвечают' : 'Не получилось скачать';
    }
  };
  return h('button', { type: 'button', class: 'file-box', title: 'Скачать ' + fl.name, onclick: open },
    h('span', { class: 'file-ic', vars: { '--h': hue } }, h('b', { text: label })),
    h('span', { class: 'row-text' }, h('b', { class: 'file-name', text: fl.name }), status),
    h('span', { class: 'file-dl' }, icon('download')));
}
// файл, брошенный мимо чата, браузер открыл бы вместо мессенджера — не даём
addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); });
addEventListener('drop', (e) => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); });
// перетащить файлы в чат (на компьютере)
(() => {
  const zone = $('messages').parentElement;
  let depth = 0;
  zone.addEventListener('dragenter', (e) => { if (!state.activeId || !e.dataTransfer?.types?.includes('Files')) return; e.preventDefault(); depth++; zone.classList.add('dropping'); });
  zone.addEventListener('dragover', (e) => { if (state.activeId && e.dataTransfer?.types?.includes('Files')) e.preventDefault(); });
  zone.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; zone.classList.remove('dropping'); } });
  zone.addEventListener('drop', async (e) => {
    if (!state.activeId) return;
    e.preventDefault(); depth = 0; zone.classList.remove('dropping');
    for (const f of [...(e.dataTransfer?.files || [])]) await (/^image\/(jpeg|png|webp|gif)$/.test(f.type) ? sendImage(f) : sendFile(f));
  });
})();

/* =====================================================================
   Поиск. Идёт прямо на устройстве: сервер не видит текст, искать там нечего.
   ===================================================================== */
const normSearch = (t) => String(t || '').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
$('findInput').addEventListener('input', () => renderChats());
const search = { hits: [], i: -1, q: '' };
function msgSearchText(m) {
  const p = m.p;
  if (!p || p.bad || p.missing) return '';
  return normSearch([p.t ? stripMarkdown(p.t) : '', p.st ? stickerLabel(p.st) : '', p.file?.name || ''].join(' '));
}
function openSearch() {
  $('searchBar').hidden = false;
  $('searchInput').value = search.q || '';
  $('searchInput').focus();
  runSearch();
}
function closeSearch() {
  $('searchBar').hidden = true;
  search.hits = []; search.i = -1;
  clearSearchMarks();
  $('searchCount').textContent = '';
}
function clearSearchMarks() {
  try { CSS.highlights?.delete('search'); } catch {}
  for (const el of $('messages').querySelectorAll('.msg.search-hit')) el.classList.remove('search-hit', 'search-cur');
}
function runSearch(keepIndex = false) {
  const q = normSearch($('searchInput').value);
  search.q = $('searchInput').value;
  clearSearchMarks();
  if (q.length < 2) { search.hits = []; search.i = -1; $('searchCount').textContent = q ? 'от 2 букв' : ''; return; }
  const list = state.history.get(state.activeId) || [];
  const prevId = search.hits[search.i];
  search.hits = list.filter((m) => msgSearchText(m).includes(q)).map((m) => m.id);
  if (!search.hits.length) {
    search.i = -1;
    $('searchCount').replaceChildren(state.more.get(state.activeId)
      ? h('button', { type: 'button', class: 'link-btn', text: 'Не найдено · искать в старых', onclick: searchDeeper })
      : 'Не найдено');
    return;
  }
  search.i = keepIndex && search.hits.includes(prevId) ? search.hits.indexOf(prevId) : search.hits.length - 1;   // начинаем с самого нового
  showHit();
}
function showHit() {
  if (search.hits[search.i] != null) ensureRendered(search.hits[search.i]);
  const n = search.hits.length;
  $('searchCount').replaceChildren(`${search.i + 1} из ${n}`,
    state.more.get(state.activeId) ? h('button', { type: 'button', class: 'link-btn', text: ' · ещё', title: 'Искать в старых сообщениях', onclick: searchDeeper }) : '');
  const box = $('messages');
  const q = normSearch($('searchInput').value);
  const ranges = [];
  for (const id of search.hits) {
    const el = box.querySelector(`.msg[data-id="${CSS.escape(String(id))}"]`);
    if (!el) continue;
    el.classList.add('search-hit');
    // подсветка самих слов (где браузер умеет CSS Highlight)
    if (window.Highlight && CSS.highlights) {
      const walker = document.createTreeWalker(el.querySelector('.msg-text') || el, NodeFilter.SHOW_TEXT);
      for (let node; (node = walker.nextNode());) {
        const text = node.data.toLowerCase().replace(/ё/g, 'е');
        for (let at = text.indexOf(q); at !== -1; at = text.indexOf(q, at + q.length)) {
          const r = new Range(); r.setStart(node, at); r.setEnd(node, at + q.length); ranges.push(r);
        }
      }
    }
  }
  try { if (ranges.length) CSS.highlights.set('search', new Highlight(...ranges)); } catch {}
  const cur = box.querySelector(`.msg[data-id="${CSS.escape(String(search.hits[search.i]))}"]`);
  if (cur) { cur.classList.add('search-cur'); cur.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
}
/** После перерисовки ленты вернуть подсветку, не прокручивая */
function showHitQuiet() {
  const box = $('messages');
  for (const id of search.hits) box.querySelector(`.msg[data-id="${CSS.escape(String(id))}"]`)?.classList.add('search-hit');
  box.querySelector(`.msg[data-id="${CSS.escape(String(search.hits[search.i]))}"]`)?.classList.add('search-cur');
}
function stepSearch(dir) {
  if (!search.hits.length) return;
  search.i = (search.i + dir + search.hits.length) % search.hits.length;
  for (const el of $('messages').querySelectorAll('.msg.search-cur')) el.classList.remove('search-cur');
  showHit();
}
/** Догрузить старые сообщения (до 10 страниц) и искать снова */
async function searchDeeper() {
  const chatId = state.activeId;
  $('searchCount').textContent = 'Ищу в старых…';
  for (let k = 0; k < 10 && state.more.get(chatId) && state.activeId === chatId; k++) {
    const btn = h('button');
    await loadOlder(chatId, btn);
    const q = normSearch($('searchInput').value);
    if ((state.history.get(chatId) || []).some((m) => msgSearchText(m).includes(q))) break;
  }
  if (state.activeId === chatId) runSearch(true);
}
let searchTimer = null;
$('searchInput').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => runSearch(), 150); });
$('searchInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); stepSearch(e.shiftKey ? 1 : -1); }
  if (e.key === 'Escape') { e.stopPropagation(); closeSearch(); }
});
$('searchUp').onclick = () => stepSearch(-1);
$('searchDown').onclick = () => stepSearch(1);
$('searchClose').onclick = closeSearch;
$('searchBtn').onclick = () => ($('searchBar').hidden ? openSearch() : closeSearch());
addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && state.activeId && !$('modalRoot').children.length) { e.preventDefault(); openSearch(); }
});

/* =====================================================================
   Реакции. Эмодзи шифруется ключом чата — сервер не знает, чем отреагировали.
   ===================================================================== */
const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🔥'];
const reactAad = (msgId, uid) => `react|${msgId}|${uid}`;
async function decodeReaction(r) {
  if (!chatKey(r.conversation_id, r.kv)) await loadChatKeys();
  const v = await E2E.openJson(chatKey(r.conversation_id, r.kv), r.ct, r.iv, reactAad(r.message_id, r.user_id));
  return v && !v.bad && typeof v.e === 'string' && v.e.length <= 16 ? v.e : null;
}
/** Карточка плеера: по нажатию превращается в плеер сервиса */
function embedCard(m, emb) {
  const reused = embedPool.get(String(m.id));
  if (reused) { embedPool.delete(String(m.id)); return reused; }
  const card = h('button', { type: 'button', class: 'embed-card', vars: { '--svc': emb.color }, title: 'Открыть плеер ' + emb.service },
    h('span', { class: 'embed-play' }, icon('play')),
    h('span', { class: 'row-text' }, h('b', { text: emb.service }), h('small', { text: (emb.kind ? emb.kind[0].toUpperCase() + emb.kind.slice(1) : 'Ссылка') + (emb.kind === 'видео' ? ' · смотреть здесь' : ' · слушать здесь') })));
  card.onclick = (e) => {
    e.stopPropagation();
    const frame = h('iframe', { src: emb.src, loading: 'lazy', title: emb.service, allow: 'autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture',
      referrerpolicy: 'no-referrer', allowfullscreen: true });
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-presentation');
    if (emb.height) frame.style.height = emb.height + 'px';
    if (emb.ratio) frame.style.aspectRatio = emb.ratio;
    const wrap = h('div', { class: 'embed-open', dataset: { mid: String(m.id) } }, frame);
    card.replaceWith(wrap);
  };
  return card;
}

/** Обновить реакции только у одного сообщения, не трогая ленту (иначе прыгает прокрутка) */
function patchReactions(msgId) {
  const box = $('messages');
  const el = box.querySelector(`.msg[data-id="${CSS.escape(String(msgId))}"]`);
  if (!el) return;
  const m = (state.history.get(state.activeId) || []).find((x) => x.id === msgId);
  if (!m) return;
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  const cur = el.querySelector(':scope > .reactions');
  const had = new Set([...(cur?.querySelectorAll('.rx-e') || [])].map((x) => x.textContent));
  const next = reactionChips(m);
  const sig = (x) => (x ? [...x.querySelectorAll('.rx')].map((c) => c.className.replace(/\s*rx-new/, '') + c.textContent).join('|') : '');
  if (sig(cur) === sig(next)) return;                      // ничего не поменялось (например, сервер подтвердил нашу же реакцию)
  for (const chip of next?.querySelectorAll('.rx') || []) if (!had.has(chip.querySelector('.rx-e').textContent)) chip.classList.add('rx-new');   // анимируем только новую
  if (cur && next) cur.replaceWith(next);
  else if (cur) cur.remove();
  else if (next) el.insertBefore(next, el.querySelector(':scope > .msg-meta'));
  if (atBottom) box.scrollTop = box.scrollHeight;          // внизу ленты — остаёмся внизу
}
function setReaction(msgId, uid, emoji) {
  let mp = state.reactions.get(msgId);
  if (!mp) state.reactions.set(msgId, (mp = new Map()));
  if (emoji) mp.set(uid, emoji); else mp.delete(uid);
}
async function loadReactions(chatId, ids) {
  ids = ids.filter((x) => /^\d+$/.test(String(x)));
  for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await sb.from('reactions').select('message_id, conversation_id, user_id, ct, iv, kv')
      .eq('conversation_id', chatId).in('message_id', ids.slice(i, i + 150));
    if (error) return;                                     // база ещё без update-10
    for (const r of data || []) { setReaction(r.message_id, r.user_id, await decodeReaction(r)); if (state.activeId === chatId) patchReactions(r.message_id); }
  }
}
async function onReactionChange(p) {
  const r = p.eventType === 'DELETE' ? p.old : p.new;
  if (!r?.message_id) return;
  if (p.eventType === 'DELETE') {                         // приходят про все реакции подряд — берём только известные
    if (!state.reactions.get(r.message_id)?.has(r.user_id)) return;
    setReaction(r.message_id, r.user_id, null);
  }
  else setReaction(r.message_id, r.user_id, await decodeReaction(r));
  patchReactions(r.message_id);
}
async function react(m, emoji) {
  const me = state.me.id, chatId = m.conversation_id;
  const prev = state.reactions.get(m.id)?.get(me) || null;
  const next = prev === emoji ? null : emoji;
  setReaction(m.id, me, next);                             // сразу показываем, не дожидаясь сервера
  patchReactions(m.id);
  if (next) navigator.vibrate?.(10);
  try {
    if (!next) {
      const { error } = await sb.from('reactions').delete().eq('message_id', m.id).eq('user_id', me);
      if (error) throw error;
    } else {
      const kv = currentVersion(chatId);
      const { ct, iv } = await E2E.sealJson(chatKey(chatId, kv), { e: next }, reactAad(m.id, me));
      const { error } = await sb.from('reactions').upsert({ message_id: m.id, conversation_id: chatId, user_id: me, ct, iv, kv }, { onConflict: 'message_id,user_id' });
      if (error) throw error;
    }
  } catch (err) {
    setReaction(m.id, me, prev);
    patchReactions(m.id);
    toast(/reactions|relation|does not exist/i.test(err.message || '') ? 'Реакции заработают после обновления базы' : humanError(err));
  }
}
function reactionChips(m) {
  const mp = state.reactions.get(m.id);
  if (!mp || !mp.size) return null;
  const counts = new Map();
  for (const [uid, e] of mp) { if (!counts.has(e)) counts.set(e, []); counts.get(e).push(uid); }
  const mine = mp.get(state.me.id);
  return h('div', { class: 'reactions' }, ...[...counts].sort((a, b) => b[1].length - a[1].length).map(([e, who]) =>
    h('button', { type: 'button', class: 'rx' + (e === mine ? ' mine' : ''), title: who.map(nameOf).join(', '),
      onclick: (ev) => { ev.stopPropagation(); react(m, e); } }, h('span', { class: 'rx-e', text: e }), who.length > 1 ? h('span', { class: 'rx-n', text: String(who.length) }) : null)));
}
// двойной клик / двойное касание по сообщению — ❤️
let lastTap = { id: null, t: 0 };
$('messages').addEventListener('dblclick', (e) => {
  const el = e.target.closest('.msg[data-id]');
  if (!el || e.target.closest('button, a, img, .voice-box, .sticker-art')) return;
  const m = (state.history.get(state.activeId) || []).find((x) => String(x.id) === el.dataset.id);
  if (m?.p && !m.p.bad) { window.getSelection?.()?.removeAllRanges(); react(m, '❤️'); }
});
$('messages').addEventListener('touchend', (e) => {
  const el = e.target.closest('.msg[data-id]');
  if (!el || e.target.closest('button, a, img, .voice-box, .sticker-art')) return;
  const now = Date.now();
  if (lastTap.id === el.dataset.id && now - lastTap.t < 320) {
    const m = (state.history.get(state.activeId) || []).find((x) => String(x.id) === el.dataset.id);
    if (m?.p && !m.p.bad) { e.preventDefault(); react(m, '❤️'); }
    lastTap = { id: null, t: 0 };
  } else lastTap = { id: el.dataset.id, t: now };
}, { passive: false });

/* =====================================================================
   Автоочистка: свои фото и голосовые старше 30 дней убираем с узлов партнёров
   (у каждого узла всего 1 ГБ). Текст остаётся навсегда, «Избранное» не трогаем.
   ===================================================================== */
const MEDIA_TTL_DAYS = 30;
let cleaning = false;
async function cleanupOldMedia() {
  if (cleaning || !state.me || !state.savedId) return;     // ждём, пока узнаем «Избранное», чтобы его не тронуть
  cleaning = true;
  const me = state.me.id, cursorKey = 'cleanup-cursor-' + me;
  const cutoff = new Date(Date.now() - MEDIA_TTL_DAYS * 864e5).toISOString();
  let cursor = lsGet(cursorKey) || '1970-01-01T00:00:00Z';
  let cleaned = 0;
  try {
    for (let page = 0; page < 5; page++) {                  // не больше 500 сообщений за раз
      const { data, error } = await sb.from('messages').select(MSG_COLUMNS)
        .eq('sender_id', me).gt('created_at', cursor).lt('created_at', cutoff)
        .order('created_at', { ascending: true }).limit(100);
      if (error || !data?.length) break;
      for (const m of data) {
        cursor = m.created_at;
        if (m.conversation_id === state.savedId) continue;
        if (!chatKey(m.conversation_id, m.key_version)) continue;
        await decryptMessage(m).catch(() => {});
        const p = m.p;
        if (!p || p.bad || p.missing) continue;
        const media = p.img && !p.img.gone ? ['img', p.img] : p.v && !p.v.gone ? ['v', p.v] : p.file && !p.file.gone ? ['file', p.file] : null;
        if (!media) continue;
        const [kind, obj] = media;
        if (!(await dropMedia(m.conversation_id, obj))) continue;   // файл в центре без update-12 удалить нельзя — не трогаем
        const gone = { gone: 1, w: obj.w, h: obj.h, dur: obj.dur, st: obj.st, name: obj.name, size: obj.size };
        await updatePayload(m, { ...p, [kind]: gone }).catch(() => {});
        cleaned++;
      }
      lsSet(cursorKey, cursor);
      if (data.length < 100) break;
    }
  } catch {}
  cleaning = false;
  lsSet('cleanup-at-' + me, String(Date.now()));
  return cleaned;
}
function scheduleCleanup() {
  const last = +lsGet('cleanup-at-' + state.me.id) || 0;
  if (Date.now() - last > 864e5) setTimeout(cleanupOldMedia, 30000);   // раз в сутки, через 30 с после запуска
}

/* =====================================================================
   Стикеры: свой набор «Точка» + стикеры из своих картинок
   ===================================================================== */
const MY_STICKERS = 'my-stickers';
let stickerTab = 'dot';
/** Картинка → стикер: до 512 px, прозрачность сохраняется (WebP, а где не умеют — PNG) */
async function stickerImage(file) {
  const bmp = await decodeImage(file);
  const scale = Math.min(1, 512 / Math.max(bmp.width, bmp.height));
  const canvas = h('canvas', { width: Math.round(bmp.width * scale), height: Math.round(bmp.height * scale) });
  canvas.getContext('2d').drawImage(drawable(bmp), 0, 0, canvas.width, canvas.height);
  let blob = await new Promise((r) => canvas.toBlob(r, 'image/webp', 0.9));
  if (!blob || blob.type !== 'image/webp') blob = await canvasBlob(canvas, 'image/png');
  return { blob, type: blob.type, w: canvas.width, h: canvas.height };
}
/*
 * «Мои стикеры» лежат на устройстве (быстро) и копией в «Избранном» — скрытыми зашифрованными сообщениями {mst}.
 * Так они есть на всех устройствах и не пропадают, когда браузер чистит память (iPhone чистит сайты без
 * «На экран Домой» через 7 дней; у Safari и у приложения на экране «Домой» разная память).
 */
async function myStickers() { try { return (await E2E.store.get(MY_STICKERS)) || []; } catch { return []; } }
const saveMyStickers = (list) => E2E.store.set(MY_STICKERS, list.slice(0, 60));
async function addMySticker(blob) {
  const list = await myStickers();
  const st = { id: uuid(), blob, at: Date.now() };
  list.unshift(st);
  await saveMyStickers(list);
  uploadMySticker(st).then(() => syncStickers()).catch(() => {});   // не вышло сейчас — догрузит следующая сверка
}
async function removeMySticker(st) {
  await saveMyStickers((await myStickers()).filter((x) => x.id !== st.id));
  if (st.mid) {
    await sb.from('messages').delete().eq('id', st.mid);
    removeMessage(st.mid);
    if (st.img) dropMedia(state.savedId, st.img);
  }
}
/** Зашифровать картинку ключом «Избранного» и положить на узлы (или в центр) — как фото */
async function uploadMySticker(st) {
  const chatId = state.savedId;
  if (!chatId || st.mid || !(await ensureChatKey(chatId).catch(() => false))) return;   // ключ «Избранного» создаётся при первой записи
  const kv = currentVersion(chatId);
  const sealed = await E2E.sealBytes(chatKey(chatId, kv), await st.blob.arrayBuffer(), 'img|' + chatId);
  const bytes = new Uint8Array(sealed.data);
  const hash = await E2E.sha256hex(bytes);
  const img = { iv: sealed.iv, mime: st.blob.type || 'image/png', a: 2, hash, kv, st: 1 };
  // стикеры маленькие — храним в центре: узлы партнёров засыпают, и стикер «пропадал», пока узел спит
  img.path = `${chatId}/${uuid()}.bin`;
  const { error } = await sb.storage.from(BUCKET).upload(img.path, new Blob([bytes], { type: 'application/octet-stream' }), { contentType: 'application/octet-stream' });
  if (error) throw error;
  const m = await insertMessage(chatId, { mst: { id: st.id, img } });
  const list = await myStickers();
  const mine = list.find((x) => x.id === st.id);
  if (mine) { mine.mid = m.id; mine.img = img; await saveMyStickers(list); }
}
async function downloadMySticker(chatId, img) {
  let cipher;
  if (img.path) {
    const { data, error } = await sb.storage.from(BUCKET).download(img.path);
    if (error) throw error;
    cipher = await data.arrayBuffer();
  } else {
    cipher = await net.get(img.nodes || [], `${chatId}/${img.hash}`, img.hash);
    if (!cipher) throw new Error('missing');
  }
  const key = chatKey(chatId, img.kv || 1);
  if (!key) throw new Error('no key');
  return new Blob([await E2E.openBytes(key, cipher, img.iv, 'img|' + chatId)], { type: img.mime });
}
/** Сверка с «Избранным»: докачать добавленные на других устройствах, убрать удалённые, выгрузить свои старые */
async function syncStickers() {
  const chatId = state.savedId;
  if (!chatId || syncStickers.busy || !(await ensureChatKey(chatId).catch(() => false))) return;
  syncStickers.busy = true;
  try {
    // Какие копии уже были выгружены ДО запроса: убирать можно только их (иначе стикер, выгруженный
    // прямо во время сверки, считался «удалённым на другом устройстве» и пропадал)
    const known = new Set((await myStickers()).filter((x) => x.mid).map((x) => x.id));
    const { data, error } = await sb.from('messages').select(MSG_COLUMNS).eq('conversation_id', chatId).order('created_at', { ascending: false }).limit(500);
    if (error) return;
    await Promise.all(data.map((m) => decryptMessage(m).catch(() => m)));
    const remote = new Map(data.filter((m) => m.p?.mst?.id).map((m) => [m.p.mst.id, m]));
    // всё прочитали и всё расшифровалось — только тогда отсутствие копии значит «удалили»
    const complete = data.length < 500 && data.every((m) => m.p && !m.p.bad && !m.p.missing);
    const before = JSON.stringify((await myStickers()).map((x) => x.id + (x.mid || '')));
    const got = [];
    for (const [id, m] of remote) {
      if ((await myStickers()).some((x) => x.id === id)) continue;
      try { got.push({ id, blob: await downloadMySticker(chatId, m.p.mst.img), at: Date.parse(m.created_at) || Date.now(), mid: m.id, img: m.p.mst.img }); } catch {}
    }
    // сливаем со СВЕЖИМ списком: пока шла сверка, стикер могли добавить или удалить
    let list = await myStickers();
    if (complete) list = list.filter((x) => !(known.has(x.id) && !remote.has(x.id)));
    for (const x of list) { const m = remote.get(x.id); if (m && !x.mid) { x.mid = m.id; x.img = m.p.mst.img; } }
    for (const g of got) if (!list.some((x) => x.id === g.id)) list.push(g);
    list.sort((a, b) => b.at - a.at);
    await saveMyStickers(list);
    for (const st of list.filter((x) => !x.mid).slice(0, 10)) await uploadMySticker(st).catch(() => {});   // старые, сохранённые до синхронизации
    if (JSON.stringify((await myStickers()).map((x) => x.id + (x.mid || ''))) !== before && stickerTab === 'mine' && !$('stickerPanel').hidden) renderStickers();
  } finally { syncStickers.busy = false; }
}
async function saveCustomSticker(m) {
  const src = state.images.get(m.p.img.path || m.p.img.hash);
  if (!src) return toast('Стикер ещё не загрузился');
  await addMySticker(await (await fetch(src)).blob());
  toast('Добавлено в «Мои стикеры»');
}
const recentStickers = () => { try { return JSON.parse(localStorage.getItem('recent-stickers') || '[]'); } catch { return []; } };
function pushRecent(id) {
  try { localStorage.setItem('recent-stickers', JSON.stringify([id, ...recentStickers().filter((x) => x !== id)].slice(0, 8))); } catch {}
}
async function sendSticker(id) {
  const chatId = state.activeId;
  if (!chatId || !(await canSend(chatId))) return;
  closeStickers();
  pushRecent(id);
  try { addMessage(await insertMessage(chatId, { st: id, r: replyRef() })); if (state.compose?.mode === 'reply') setCompose(null); }
  catch (err) { inlineError(sendError(err)); }
}
async function renderStickers() {
  const panel = $('stickerPanel');
  const tabs = h('div', { class: 'sticker-tabs' },
    h('button', { type: 'button', class: stickerTab === 'dot' ? 'on' : '', text: 'Точка', onclick: () => { stickerTab = 'dot'; renderStickers(); } }),
    h('button', { type: 'button', class: stickerTab === 'mine' ? 'on' : '', text: 'Мои', onclick: () => { stickerTab = 'mine'; renderStickers(); } }),
    h('button', { type: 'button', class: 'icon-btn sticker-close', title: 'Закрыть', onclick: closeStickers }, icon('close')));
  const grid = h('div', { class: 'sticker-grid' });
  if (stickerTab === 'dot') {
    const recent = recentStickers().filter((id) => STICKERS.some((s) => s[0] === id));
    const tile = (id, label) => {
      const b = h('button', { type: 'button', class: 'sticker-tile', title: label, onclick: () => sendSticker(id) });
      b.innerHTML = stickerSvg(id, 72);
      return b;
    };
    if (recent.length) grid.append(h('div', { class: 'sticker-sub', text: 'Недавние' }), ...recent.map((id) => tile(id, stickerLabel(id))), h('div', { class: 'sticker-sub', text: 'Все' }));
    grid.append(...STICKERS.map(([id, label]) => tile(id, label)));
  } else {
    const input = h('input', { type: 'file', accept: 'image/*', hidden: true });
    input.onchange = async () => {
      const f = input.files[0]; input.value = '';
      if (!f) return;
      try {
        const { blob } = await stickerImage(f);
        await addMySticker(blob);
        renderStickers();
      } catch { toast('Не получилось сделать стикер из этой картинки'); }
    };
    grid.append(input, h('button', { type: 'button', class: 'sticker-tile sticker-add', title: 'Сделать стикер из картинки', onclick: () => input.click() }, icon('plus'), h('small', { text: 'Свой' })));
    for (const st of await myStickers()) {
      const url = URL.createObjectURL(st.blob);
      let lp = null;
      const askRemove = async () => { if (!confirm('Убрать стикер из «Моих» на всех устройствах?')) return; await removeMySticker(st); renderStickers(); };
      grid.append(h('button', {
        ontouchstart: () => { lp = setTimeout(() => { lp = 'done'; navigator.vibrate?.(10); askRemove(); }, 550); },
        ontouchend: (e) => { if (lp === 'done') e.preventDefault(); clearTimeout(lp); lp = null; },
        ontouchmove: () => { clearTimeout(lp); lp = null; }, type: 'button', class: 'sticker-tile', title: 'Отправить (долгое нажатие — удалить)',
        onclick: async () => { closeStickers(); await sendImage(new File([st.blob], 'sticker', { type: st.blob.type }), null, null, { sticker: true }); },
        oncontextmenu: (e) => { e.preventDefault(); if (lp) return; askRemove(); } }, h('img', { src: url, alt: '', draggable: false })));
    }
    grid.append(h('p', { class: 'muted sticker-hint', text: 'Совет: картинка с прозрачным фоном (PNG) выглядит как настоящий стикер. Чужой стикер можно сохранить: долгое нажатие на него → «В мои стикеры».' }));
  }
  panel.replaceChildren(tabs, grid);
}
function openStickers() { $('stickerPanel').hidden = false; $('stickerBtn').classList.add('on'); renderStickers(); syncStickers(); }
function closeStickers() { $('stickerPanel').hidden = true; $('stickerBtn').classList.remove('on'); }
$('stickerBtn').onclick = () => ($('stickerPanel').hidden ? openStickers() : closeStickers());

/* =====================================================================
   Звонки 1 на 1 (WebRTC) — переписано с нуля на основе первой стабильной версии.
   Звук и видео идут напрямую между устройствами (или через TURN, если напрямую нельзя),
   шифруются самим WebRTC (DTLS-SRTP). Сигналы шифруются ключом личного чата.
   Порядок: offer (с адресами внутри, повтор каждые 3 с) → ring → answer (повтор на каждый offer)
   → поздние адреса пачками {t:'ice'} → соединение. Соединение создаётся в момент ответа,
   чтобы взять самые свежие адреса TURN (никакого setConfiguration посреди звонка).
   ===================================================================== */
const ICE_SERVERS = CONFIG.ICE_SERVERS || DEFAULT_ICE_SERVERS;
const CLIENT_V = new URL(import.meta.url).searchParams.get('v') || '';
const RING_TIMEOUT = 45000;
const CONNECT_TIMEOUT = 30000;  // после ответа: не соединились за 30 с — «не удалось»
const ICE_WAIT = 2000;          // ждём сбор адресов, чтобы они попали прямо в offer/answer
/** Камера в HD: при слабом интернете браузер сам снизит качество, не обрывая звонок */
const camConstraints = (facing = 'user') => ({ facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } });
const VIDEO_BITRATE = 2_500_000;
/** Качество показа экрана: обычным 720p/30, Премиуму 1080p/60 */
function screenQuality(hq) { return hq ? { w: 1920, h: 1080, fps: 60, bitrate: 8_000_000 } : { w: 1280, h: 720, fps: 30, bitrate: VIDEO_BITRATE }; }
/** Дорожка экрана: не больше 720p/1080p и без «держать резкость любой ценой» (жалоба: «фпс оч плохо») */
async function tuneScreenSender(pc, track, Q) {
  try {
    const snd = pc.getSenders().find((x) => x.track === track);
    if (!snd) return;
    const prm = snd.getParameters();
    if (!prm.encodings?.length) prm.encodings = [{}];
    const w = track.getSettings().width || 0;
    prm.encodings[0].maxBitrate = Q.bitrate;
    prm.encodings[0].maxFramerate = Q.fps;
    prm.encodings[0].scaleResolutionDownBy = w > Q.w ? w / Q.w : 1;   // браузер не уменьшил захват сам — уменьшит кодер
    prm.degradationPreference = 'balanced';                           // слабая сеть — понемногу и кадры, и размер, а не 1 к/с
    await snd.setParameters(prm);
  } catch {}
}
async function tuneSenders(pc) {
  for (const sender of pc.getSenders()) {
    if (sender.track?.kind !== 'video') continue;
    if (call?.screenTrack && sender.track === call.screenTrack) continue;   // экран настраивает tuneScreenSender
    try {
      // Камера: при узком канале (звонки идут через бесплатный TURN, ~1 Мбит/с) «держать резкость»
      // превращало видео в слайд-шоу — пусть браузер понемногу снижает и размер, и кадры.
      sender.track.contentHint = 'motion';
      const prm = sender.getParameters();
      if (!prm.encodings || !prm.encodings.length) prm.encodings = [{}];
      prm.encodings[0].maxBitrate = VIDEO_BITRATE;
      prm.encodings[0].maxFramerate = 30;
      prm.encodings[0].scaleResolutionDownBy = 1;                     // после показа экрана камера — снова в полный размер
      prm.degradationPreference = 'balanced';
      await sender.setParameters(prm);
    } catch {}
  }
  for (const sender of pc.getSenders()) {                             // звук важнее картинки: ему место в канале в первую очередь
    if (sender.track?.kind !== 'audio') continue;
    try {
      const prm = sender.getParameters();
      if (!prm.encodings || !prm.encodings.length) continue;
      if (prm.encodings[0].priority === 'high') continue;
      prm.encodings[0].priority = 'high';
      prm.encodings[0].networkPriority = 'high';
      await sender.setParameters(prm);
    } catch {}
  }
}

/* ---------- Каналы Realtime ----------
   supabase-js возвращает УЖЕ существующий канал с тем же именем, пока старый не разобран
   (removeChannel асинхронный), а повторный subscribe() ничего не делает. Поэтому только так: */
const removingChannels = new Map();
const fullTopic = (c) => String(c.topic || '').replace(/^realtime:/, '');
function dropChannel(ch) {
  if (!ch) return Promise.resolve();
  const name = fullTopic(ch);
  const p = Promise.resolve().then(() => sb.removeChannel(ch)).catch(() => {}).finally(() => { if (removingChannels.get(name) === p) removingChannels.delete(name); });
  removingChannels.set(name, p);
  return p;
}
async function freshChannel(topic, opts) {
  await removingChannels.get(topic);
  for (const old of (sb.getChannels?.() || []).filter((c) => fullTopic(c) === topic)) await dropChannel(old);
  return sb.channel(topic, opts);
}

let call = null;
let callInbox = null;
const callOut = new Map();      // uid -> Promise<канал>
const seenSignals = new Set();
const DEVICE = uuid();          // эта вкладка: чтобы отличать свои другие устройства
const endedCalls = new Set();   // завершённые звонки: их запоздавшие повторы offer не должны звонить снова

/* ---------- Адреса STUN/TURN: берём заранее и держим свежими ---------- */
let iceServers = ICE_SERVERS, iceTimer = null, iceInfo = 'STUN';
async function refreshIce() {
  try {
    const c = await loadIceConfiguration(sb, ICE_SERVERS, state.me?.id || '');
    if (c?.iceServers?.length) { iceServers = c.iceServers; iceInfo = c.turnConfigured ? 'TURN' : 'STUN' + (c.turnError ? ' (' + c.turnError + ')' : ''); }
  } catch {}
}
const iceSoon = (ms = 2000) => Promise.race([refreshIce(), new Promise((r) => setTimeout(r, ms))]);

/** Входящие звонки. Если сервер закрыл канал (сеть, сон телефона) — подключаемся заново. */
let inboxRetry = null;
async function startCallInbox() {
  const me = state.me?.id;
  if (!me) return;
  const old = callInbox; callInbox = null;
  if (old) dropChannel(old);
  const ch = await freshChannel('call-' + me);
  if (state.me?.id !== me || callInbox) { dropChannel(ch); return; }
  callInbox = ch;
  ch.on('broadcast', { event: 'sig' }, ({ payload }) => onSignal(payload).catch((e) => console.warn('Сигнал звонка', e)))
    .subscribe((st) => {
      if (callInbox !== ch) return;
      if (st === 'SUBSCRIBED') { clearTimeout(inboxRetry); return; }
      if (st === 'CHANNEL_ERROR' || st === 'TIMED_OUT' || st === 'CLOSED') {
        clearTimeout(inboxRetry);
        inboxRetry = setTimeout(() => { if (callInbox === ch && state.me?.id === me) startCallInbox(); }, 3000);
      }
    });
  refreshIce();
  clearInterval(iceTimer);
  iceTimer = setInterval(refreshIce, 4 * 60 * 1000);
}
function reviveCalls() {
  if (!state.me) return;
  if (!callInbox || callInbox.state !== 'joined') startCallInbox();
  else refreshIce();
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reviveCalls(); });
addEventListener('online', reviveCalls);
addEventListener('pageshow', (e) => { if (e.persisted) reviveCalls(); });
function stopCalls() {
  if (call) finishCall('cancel', { silent: true });
  clearTimeout(inboxRetry); clearInterval(iceTimer);
  if (callInbox) { dropChannel(callInbox); callInbox = null; }
  for (const p of callOut.values()) p.then(dropChannel, () => {});
  callOut.clear();
  iceServers = ICE_SERVERS;
}
function outChannel(uid) {
  let p = callOut.get(uid);
  if (!p) {
    p = freshChannel('call-' + uid).then((ch) => new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('Нет связи с сервером звонков')), 6000);
      ch.subscribe((st) => {
        if (st === 'SUBSCRIBED') { clearTimeout(t); res(ch); }
        if (st === 'CHANNEL_ERROR' || st === 'TIMED_OUT' || st === 'CLOSED') {
          clearTimeout(t); if (callOut.get(uid) === p) callOut.delete(uid); rej(new Error('Нет связи с сервером звонков'));
        }
      });
    }));
    callOut.set(uid, p);
    p.catch(() => { if (callOut.get(uid) === p) callOut.delete(uid); });
  }
  return p;
}
async function seal(conv, msg) {
  const kv = currentVersion(conv), key = chatKey(conv, kv);
  if (!key) throw new Error('нет ключа');
  const sealed = await E2E.sealJson(key, { ...msg, dev: DEVICE, sid: uuid(), ts: Date.now() }, `call|${conv}|${state.me.id}`);
  return { from: state.me.id, conv, kv, ...sealed };
}
async function sendSignal(conv, to, msg) {
  const payload = await seal(conv, msg);
  const ch = await outChannel(to);
  const r = await ch.send({ type: 'broadcast', event: 'sig', payload });
  if (r !== 'ok') throw new Error('сигнал не ушёл: ' + r);
}
/** Сказать своим другим устройствам: этот входящий звонок уже обработан здесь */
async function tellMyDevices(conv, id) {
  if (!callInbox) return;
  await callInbox.send({ type: 'broadcast', event: 'sig', payload: await seal(conv, { t: 'taken', id }) });
}

async function onSignal(env) {
  if (!env || !state.me) return;
  const self = env.from === state.me.id;
  const c = state.chats.get(env.conv);
  if (!c || c.is_group || (!self && otherOf(c) !== env.from)) return;   // только из своего личного чата
  if (!chatKey(env.conv, env.kv)) await loadChatKeys();
  const msg = await E2E.openJson(chatKey(env.conv, env.kv), env.ct, env.iv, `call|${env.conv}|${env.from}`);
  if (!msg || msg.bad || Math.abs(Date.now() - msg.ts) > 90000) return;
  if (self) {
    if (msg.t === 'taken' && msg.dev !== DEVICE) {         // ответили/отклонили на другом моём устройстве
      endedCalls.add(msg.id);
      if (call?.id === msg.id && call.dir === 'in' && !call.answered) finishCall('cancel', { remote: true, silent: true });
    }
    return;
  }
  const tag = msg.sid || msg.t + ':' + msg.id + ':' + msg.ts;
  if (seenSignals.has(tag)) return;
  seenSignals.add(tag);
  if (seenSignals.size > 1000) seenSignals.clear();

  if (msg.t === 'offer') {
    if (endedCalls.has(msg.id)) return;
    if (call?.id === msg.id) {                              // повтор приглашения: ответ мог потеряться — шлём снова
      if (call.dir === 'in' && call.answerSdp) sendSignal(call.conv, call.peer, { t: 'answer', id: call.id, sdp: call.answerSdp }).catch(() => {});
      else if (call.dir === 'in' && !call.answered) sendSignal(env.conv, env.from, { t: 'ring', id: msg.id }).catch(() => {});
      return;
    }
    return incomingOffer(env.conv, env.from, msg);
  }
  if (!call || call.id !== msg.id) return;
  const cur = call;
  if (msg.t === 'ring' && cur.dir === 'out' && !cur.answered) { cur.ringing = true; cur.step = 'звонит у собеседника'; setCallStatus('Звонит…'); }
  if (msg.t === 'answer' && cur.dir === 'out' && !cur.answered) {
    cur.answered = true;
    cur.step = 'ответ получен';
    clearInterval(cur.resend); clearTimeout(cur.giveUp); stopTone();
    setCallStatus('Соединяю…');
    armConnectTimeout(cur);
    await cur.pc.setRemoteDescription({ type: 'answer', sdp: msg.sdp });
    await flushRemoteIce(cur);
  }
  if (msg.t === 'ice' || msg.t === 'candidate') {
    const list = msg.cands || (msg.candidate ? [msg.candidate] : []);
    cur.remoteIce.push(...list);
    if (cur.pc?.remoteDescription) await flushRemoteIce(cur);
  }
  if (msg.t === 'screen') { cur.remoteScreen = !!msg.on; if (msg.on) screenWatch(cur, 'in'); updateCallUi(); }
  if (msg.t === 'reoffer') onReoffer(cur, msg).catch((e) => console.warn('reoffer', e));
  if (msg.t === 'reanswer' && cur.reneg) cur.reneg(msg.sdp);
  if (msg.t === 'busy') finishCall('busy', { remote: true });
  if (msg.t === 'end') finishCall(msg.why === 'declined' ? 'declined' : cur.connectedAt ? 'ok' : cur.dir === 'in' ? 'missed' : 'cancel', { remote: true });
}

/** Адреса собеседника, пришедшие отдельно (после offer/answer) */
async function flushRemoteIce(cur) {
  while (cur.remoteIce.length && cur.pc?.remoteDescription) {
    const c = cur.remoteIce.shift();
    cur.remoteSeen.push(c);
    try { await cur.pc.addIceCandidate(c); } catch {}
  }
}
/** Свои поздние адреса — пачками раз в 300 мс (по одному на адрес ломало звонки на телефонах) */
function queueIce(cur, cand) {
  cur.localSeen.push(cand);
  if (!cur.sdpSent) return;                                 // ещё не отправили SDP — адрес и так попадёт в него
  cur.iceQueue.push(cand);
  if (cur.iceTimer) return;
  cur.iceTimer = setTimeout(() => {
    cur.iceTimer = null;
    const cands = cur.iceQueue.splice(0);
    if (cands.length && call === cur) sendSignal(cur.conv, cur.peer, { t: 'ice', id: cur.id, cands }).catch(() => {});
  }, 300);
}

/** Подсказка в SDP: разрешаем видео до VIDEO_BITRATE */
const withBitrate = (sdp) => sdp.replace(/(m=video[^\r\n]*\r?\n(?:(?!m=)[^\r\n]*\r?\n)*?c=[^\r\n]*\r?\n)/, `$1b=AS:${Math.round(VIDEO_BITRATE / 1000)}\r\n`);
const gathered = (pc, ms = ICE_WAIT) => new Promise((res) => {
  if (pc.iceGatheringState === 'complete') return res();
  const t = setTimeout(res, ms);
  pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); res(); } });
});

async function getMedia(video) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Браузер не даёт доступ к микрофону. Откройте сайт в Safari или Chrome.');
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: video ? camConstraints('user') : false,
    });
  } catch (e) {
    if (video) { toast('Камера недоступна — звоню без видео'); return getMedia(false); }
    throw new Error('Нет доступа к микрофону. Разрешите его в настройках браузера.');
  }
}

/** Создать соединение. Если браузер не принял какой-то адрес сервера — без него, в крайнем случае только STUN */
function newPeerConnection() {
  const tries = [iceServers, iceServers.filter((s) => (Array.isArray(s.urls) ? s.urls : [s.urls]).every((u) => /^(stun|turns?):[^?\s]+(\?transport=(udp|tcp))?$/i.test(u))), ICE_SERVERS, []];
  for (const list of tries) {
    try { return { pc: new RTCPeerConnection({ iceServers: list }), used: list === iceServers ? iceInfo : list.length ? 'STUN (запасной)' : 'без серверов' }; }
    catch (e) { console.warn('RTCPeerConnection не принял серверы', e); }
  }
  throw new Error('Этот браузер не умеет звонить');
}
function makePeer(cur) {
  const { pc, used } = newPeerConnection();
  cur.pc = pc;
  cur.iceUsed = used;
  pc.onicecandidate = (e) => { if (e.candidate && call === cur) queueIce(cur, e.candidate.toJSON ? e.candidate.toJSON() : e.candidate); };
  pc.ontrack = (e) => {
    for (const tr of (e.streams[0]?.getTracks() || [e.track])) if (!cur.remote.getTracks().includes(tr)) cur.remote.addTrack(tr);
    if (call === cur && cur.ui) { cur.ui.remote.srcObject = cur.remote; cur.ui.remote.play?.().catch(() => {}); playCallAudio(cur); updateCallUi(); }
  };
  const onState = () => {
    if (call !== cur || cur.pc !== pc) return;
    const st = pc.connectionState || pc.iceConnectionState;
    const ice = pc.iceConnectionState;
    if (st === 'connected' || ice === 'connected' || ice === 'completed') {
      clearTimeout(cur.lostTimer); clearTimeout(cur.connectTimer);
      if (!cur.connectedAt) {
        cur.connectedAt = Date.now(); cur.step = 'соединились';
        stopTone(); cur.clock = setInterval(updateCallUi, 1000); tuneSenders(pc); callWatch(cur);
        setTimeout(() => selectedRoute(pc).then((r) => { cur.route = r; }), 1500);
      }
      updateCallUi();
    } else if (st === 'disconnected' || ice === 'disconnected') {
      if (cur.connectedAt) {
        setCallStatus('Связь пропала…');
        clearTimeout(cur.lostTimer);
        cur.lostTimer = setTimeout(() => finishCall('ok'), 12000);
      }
    } else if (st === 'failed' || ice === 'failed') {
      finishCall(cur.connectedAt ? 'ok' : 'failed');
    }
  };
  pc.onconnectionstatechange = onState;
  pc.oniceconnectionstatechange = onState;
  return pc;
}
function armConnectTimeout(cur) {
  clearTimeout(cur.connectTimer); clearTimeout(cur.stuckTimer);
  // промежуточный отчёт: если человек закроет приложение на «Соединяю…», итоговый может не дойти
  cur.stuckTimer = setTimeout(() => { if (call === cur && !cur.connectedAt) sendCallReport(cur, 'stuck'); }, 15000);
  cur.connectTimer = setTimeout(() => { if (call === cur && !cur.connectedAt) finishCall('failed'); }, CONNECT_TIMEOUT);
}
const newCall = (fields) => ({ remote: new MediaStream(), remoteIce: [], remoteSeen: [], localSeen: [], iceQueue: [], startedAt: Date.now(), step: 'начало', ...fields });

async function startCall(video) {
  const c = state.chats.get(state.activeId);
  if (!c || c.is_group || isSaved(c)) return;
  if (call) return toast('Вы уже разговариваете');
  if (!window.RTCPeerConnection) return toast('Этот браузер не умеет звонить');
  const peer = otherOf(c);
  if (state.blocked.has(peer)) return toast('Вы заблокировали этого человека');
  if (!hasCurrentKey(c.id)) return toast('Ещё нет ключа шифрования — дождитесь, пока собеседник откроет приложение');
  const iceP = iceSoon();                                   // параллельно с запросом микрофона
  let local;
  try { local = await getMedia(video); } catch (e) { return toast(e.message); }
  if (call) { local.getTracks().forEach((t) => t.stop()); return; }
  video = local.getVideoTracks().length > 0;
  const id = uuid();
  const cur = call = newCall({ id, conv: c.id, peer, video, dir: 'out', local });
  showCallUi();
  setCallStatus('Звоню…');
  startTone('out');
  try {
    await iceP;
    if (call !== cur) return;
    const pc = makePeer(cur);
    local.getTracks().forEach((t) => pc.addTrack(t, local));
    await pc.setLocalDescription(await pc.createOffer());
    cur.step = 'сбор адресов';
    await gathered(pc);
    if (call !== cur) return;
    const sdp = withBitrate(pc.localDescription.sdp);
    cur.sdpSent = true;
    cur.step = 'приглашение отправлено';
    // запись о звонке в чате: заодно отправит push «новое сообщение», если приложение у собеседника закрыто
    cur.logP = insertMessage(c.id, { call: { id, v: video, s: 'ring' } }).then((m) => { addMessage(m); return m; }).catch(() => null);
    const offer = () => { if (call === cur && !cur.answered) sendSignal(c.id, peer, { t: 'offer', id, video, sdp }).catch((e) => { cur.err = String(e?.message || e); }); };
    offer();
    cur.resend = setInterval(offer, 3000);                  // повторяем, пока собеседник не откроет приложение
    cur.giveUp = setTimeout(() => { if (call === cur && !cur.answered) finishCall('missed'); }, RING_TIMEOUT);
  } catch (e) { cur.err = String(e?.message || e); finishCall('failed'); }
}

async function incomingOffer(conv, from, msg) {
  if (call) { sendSignal(conv, from, { t: 'busy', id: msg.id }).catch(() => {}); return; }
  if (state.blocked.has(from)) return;
  const cur = call = newCall({ id: msg.id, conv, peer: from, video: !!msg.video, dir: 'in', offer: msg.sdp, step: 'звонит' });
  cur.iceP = iceSoon(4000);                                 // пока звонит — обновляем TURN
  sendSignal(conv, from, { t: 'ring', id: msg.id }).catch(() => {});
  showCallUi();
  setCallStatus(msg.video ? 'Входящий видеозвонок' : 'Входящий звонок');
  startTone('in');
  navigator.vibrate?.([400, 300, 400, 300, 400]);
  flashTitle(msg.video ? '📹 Входящий видеозвонок' : '📞 Входящий звонок');
  if ((document.hidden || !document.hasFocus()) && 'Notification' in window && Notification.permission === 'granted') {
    try { (swReg || await navigator.serviceWorker.ready).showNotification(nameOf(from), { body: msg.video ? 'Входящий видеозвонок' : 'Входящий звонок', tag: 'call', renotify: true, requireInteraction: true, data: { conv } }); } catch {}
  }
  if (call !== cur) return;
  cur.giveUp = setTimeout(() => { if (call === cur && !cur.answered) finishCall('missed'); }, RING_TIMEOUT);
}

async function acceptCall(withVideo) {
  const cur = call;
  if (!cur || cur.dir !== 'in' || cur.answered) return;
  cur.answered = true;
  clearTimeout(cur.giveUp);
  stopTone(); stopTitle();
  setCallStatus('Соединяю…');
  updateCallUi();
  tellMyDevices(cur.conv, cur.id).catch(() => {});
  try {
    cur.step = 'микрофон';
    cur.local = await getMedia(withVideo && cur.video);   // первым делом — Safari требует жест пользователя
    if (call !== cur) { cur.local.getTracks().forEach((t) => t.stop()); return; }
    armConnectTimeout(cur);
    await cur.iceP;
    if (call !== cur) return;
    const pc = makePeer(cur);
    cur.local.getTracks().forEach((t) => pc.addTrack(t, cur.local));
    cur.step = 'обработка приглашения';
    await pc.setRemoteDescription({ type: 'offer', sdp: cur.offer });
    await flushRemoteIce(cur);
    await pc.setLocalDescription(await pc.createAnswer());
    cur.step = 'сбор адресов';
    await gathered(pc);
    if (call !== cur) return;
    cur.answerSdp = withBitrate(pc.localDescription.sdp);
    cur.sdpSent = true;
    cur.step = 'ответ отправлен';
    await sendSignal(cur.conv, cur.peer, { t: 'answer', id: cur.id, sdp: cur.answerSdp });
    updateCallUi();
  } catch (e) {
    cur.err = String(e?.message || e);
    if (call === cur) { toast(e.message || 'Не получилось ответить'); finishCall('failed'); }
  }
}

function hangUp(why = 'hangup') {
  const cur = call;
  if (!cur) return;
  sendSignal(cur.conv, cur.peer, { t: 'end', id: cur.id, why }).catch(() => {});
  if (cur.dir === 'in' && !cur.answered) tellMyDevices(cur.conv, cur.id).catch(() => {});
  finishCall(why === 'declined' ? 'declined' : cur.connectedAt ? 'ok' : cur.dir === 'in' ? 'declined' : 'cancel');
}

/** Качество самого звонка — только замер для отчёта (в звонке ничего не меняет). Каждые 3 с:
 *  звук (потери, дрожание), видео туда и обратно (размер, кадры, скорость, причина урезания), ширина канала. */
function callWatch(cur) {
  if (cur.qTimer) return;
  const q = cur.q = { n: 0, loss: 0, lossMax: 0, jit: 0, aKbps: 0, out: { n: 0, w: 0, h: 0, fps: 0, kbps: 0, lim: {} }, inn: { n: 0, w: 0, h: 0, fps: 0, kbps: 0 }, avail: 0, availN: 0, availMin: Infinity, last: {} };
  const rate = (key, bytes, ts) => { const l = q.last[key]; q.last[key] = { b: bytes, t: ts }; return l && ts > l.t ? Math.round((bytes - l.b) * 8 / (ts - l.t)) : null; };
  cur.qTimer = setInterval(async () => {
    if (call !== cur || !cur.pc) { clearInterval(cur.qTimer); return; }
    try {
      const st = await cur.pc.getStats();
      let aIn = null, vOut = null, vIn = null, pair = null;
      st.forEach((x) => {
        const kind = x.kind || x.mediaType;
        if (x.type === 'inbound-rtp' && kind === 'audio') aIn = x;
        if (x.type === 'outbound-rtp' && kind === 'video' && (!vOut || (x.bytesSent || 0) > (vOut.bytesSent || 0))) vOut = x;
        if (x.type === 'inbound-rtp' && kind === 'video' && (!vIn || (x.bytesReceived || 0) > (vIn.bytesReceived || 0))) vIn = x;
        if (x.type === 'candidate-pair' && (x.selected || (x.nominated && x.state === 'succeeded')) && x.availableOutgoingBitrate) pair = x;
      });
      q.n++;
      if (aIn) {
        const l = q.last.aLoss; q.last.aLoss = { lost: aIn.packetsLost || 0, got: aIn.packetsReceived || 0 };
        if (l) { const lost = Math.max(0, q.last.aLoss.lost - l.lost), got = q.last.aLoss.got - l.got; const pc = lost + got > 0 ? lost * 100 / (lost + got) : 0; q.loss += pc; q.lossMax = Math.max(q.lossMax, pc); }
        q.jit += (aIn.jitter || 0) * 1000;
        const k = rate('a', aIn.bytesReceived || 0, aIn.timestamp); if (k != null) q.aKbps += k;
      }
      if (vOut && vOut.frameWidth) {
        const k = rate('vo', vOut.bytesSent || 0, vOut.timestamp);
        if (k != null) { const o = q.out; o.n++; o.w += vOut.frameWidth; o.h += vOut.frameHeight || 0; o.fps += vOut.framesPerSecond || 0; o.kbps += k; const lim = vOut.qualityLimitationReason || '?'; o.lim[lim] = (o.lim[lim] || 0) + 1; }
      }
      if (vIn && vIn.frameWidth) {
        const k = rate('vi', vIn.bytesReceived || 0, vIn.timestamp);
        if (k != null) { const i = q.inn; i.n++; i.w += vIn.frameWidth; i.h += vIn.frameHeight || 0; i.fps += vIn.framesPerSecond || 0; i.kbps += k; }
      }
      if (pair) { const k = Math.round(pair.availableOutgoingBitrate / 1000); q.avail += k; q.availN++; q.availMin = Math.min(q.availMin, k); }
    } catch {}
  }, 3000);
}
function callSummary(q) {
  const r = (v, n) => Math.round(v / Math.max(1, n));
  const parts = [`звук: потери ${(q.loss / Math.max(1, q.n)).toFixed(1)}% (макс ${q.lossMax.toFixed(0)}%), дрожание ${r(q.jit, q.n)} мс, ${r(q.aKbps, q.n)} кбит/с`];
  const o = q.out, i = q.inn;
  if (o.n) parts.push(`видео шлю ${r(o.w, o.n)}×${r(o.h, o.n)}, ${r(o.fps, o.n)} к/с, ${r(o.kbps, o.n)} кбит/с, ограничение: ${Object.entries(o.lim).map(([k, v]) => k + ' ' + Math.round(v * 100 / o.n) + '%').join(', ')}`);
  if (i.n) parts.push(`видео принимаю ${r(i.w, i.n)}×${r(i.h, i.n)}, ${r(i.fps, i.n)} к/с, ${r(i.kbps, i.n)} кбит/с`);
  if (q.availN) parts.push(`канал ~${r(q.avail, q.availN)} кбит/с (мин ${q.availMin})`);
  return parts.join('; ') + `; ${q.n * 3} с`;
}
/** Качество показа экрана — только замер для отчёта (ничего в звонке не меняет).
 *  Каждые 3 с: разрешение, кадры, скорость и почему браузер урезал (сеть / процессор). */
function screenWatch(cur, dir) {
  if (cur.screenQTimer) return;
  cur.screenQ = { dir, n: 0, w: 0, h: 0, fps: 0, kbps: 0, minKbps: Infinity, lim: {}, last: null, codec: '' };
  cur.screenQTimer = setInterval(async () => {
    if (call !== cur || !cur.pc) { clearInterval(cur.screenQTimer); return; }
    if (dir === 'out' ? !cur.screenTrack : !cur.remoteScreen) return;
    try {
      const st = await cur.pc.getStats();
      let r = null, codecs = {};
      st.forEach((x) => {
        if (x.type === 'codec') codecs[x.id] = x.mimeType;
        if (x.type === (dir === 'out' ? 'outbound-rtp' : 'inbound-rtp') && x.kind === 'video' && (!r || (x.frameWidth || 0) > (r.frameWidth || 0))) r = x;
      });
      if (!r) return;
      const q = cur.screenQ, bytes = dir === 'out' ? r.bytesSent : r.bytesReceived;
      if (q.last) {
        const kbps = Math.round((bytes - q.last.b) * 8 / Math.max(1, r.timestamp - q.last.t));
        q.n++; q.w += r.frameWidth || 0; q.h += r.frameHeight || 0; q.fps += r.framesPerSecond || 0; q.kbps += kbps;
        q.minKbps = Math.min(q.minKbps, kbps);
        const lim = r.qualityLimitationReason || (dir === 'in' ? 'приём' : '?');
        q.lim[lim] = (q.lim[lim] || 0) + 1;
      }
      q.last = { b: bytes, t: r.timestamp };
      q.codec = (codecs[r.codecId] || '').replace('video/', '');
    } catch {}
  }, 3000);
}
function screenSummary(q) {
  if (!q.n) return (q.dir === 'out' ? 'показывал' : 'смотрел') + ', замеров нет';
  const a = (v) => Math.round(v / q.n);
  const lim = Object.entries(q.lim).map(([k, v]) => k + ' ' + Math.round(v * 100 / q.n) + '%').join(', ');
  return (q.dir === 'out' ? 'показывал' : 'смотрел') + ` ${a(q.w)}×${a(q.h)}, ${a(q.fps)} к/с, ${a(q.kbps)} кбит/с (мин ${q.minKbps}), ${q.codec || '?'}, ограничение: ${lim}, ${q.n * 3} с`;
}
const sdpCands = (sdp) => (sdp || '').split(/\r?\n/).filter((l) => l.startsWith('a=candidate:')).map((l) => l.slice(2));
/** Короткий отчёт для создателя (без IP): чтобы понять, почему не соединилось */
function sendCallReport(cur, status) {
  const pc = cur.pc;
  const report = [
    'Итог: ' + status, 'Версия: ' + CLIENT_V,
    'Этап: ' + cur.step, 'Соединились: ' + (cur.connectedAt ? 'да, ' + Math.round((Date.now() - cur.connectedAt) / 1000) + ' с' : 'нет'),
    'С начала: ' + Math.round((Date.now() - cur.startedAt) / 1000) + ' с',
    'Серверы: ' + (cur.iceUsed || 'соединение не создано'),
    'Состояние: ' + (pc ? pc.connectionState + ' / ICE ' + pc.iceConnectionState + ' / сбор ' + pc.iceGatheringState : '—'),
    'Свои адреса: ' + describeCandidates(cur.localSeen),
    'Адреса собеседника в SDP: ' + describeCandidates(sdpCands(pc?.remoteDescription?.sdp)),
    'TCP-адреса: свои ' + cur.localSeen.filter((c) => /\btcp\b/i.test(c.candidate || '')).length,
    'Чужие отдельно: ' + describeCandidates(cur.remoteSeen),
    'Маршрут: ' + (cur.route || 'не выбран'),
    'Ошибка: ' + (cur.err || 'нет'),
    cur.q?.n ? 'Качество: ' + callSummary(cur.q) : null,
    cur.screenQ ? 'Экран: ' + screenSummary(cur.screenQ) : null,
  ].filter(Boolean).join('\n');
  sb.from('call_reports').insert({ call_id: cur.id, dir: cur.dir, status, report: report.slice(0, 4000), ua: navigator.userAgent.slice(0, 300) }).then(() => {}, () => {});
}

function finishCall(status, { remote = false, silent = false } = {}) {
  const cur = call;
  if (!cur) return;
  call = null;
  endedCalls.add(cur.id);
  clearInterval(cur.resend); clearInterval(cur.screenQTimer); clearInterval(cur.qTimer); clearInterval(cur.clock); clearTimeout(cur.giveUp); clearTimeout(cur.lostTimer); clearTimeout(cur.connectTimer); clearTimeout(cur.stuckTimer); clearTimeout(cur.iceTimer);
  cur.unfit?.();
  stopTone(); stopTitle();
  if (cur.dir === 'in') (swReg ? Promise.resolve(swReg) : navigator.serviceWorker?.ready)?.then((r) => r?.getNotifications({ tag: 'call' }))
    .then((list) => list?.forEach((n) => n.close())).catch(() => {});
  navigator.vibrate?.(0);
  if (!silent || cur.answered) sendCallReport(cur, status);
  cur.local?.getTracks().forEach((t) => t.stop());
  cur.camTrack?.stop(); cur.screenTrack?.stop();
  callMediaSession(null);
  try { if (cur.ui?.audio) { cur.ui.audio.pause(); cur.ui.audio.srcObject = null; } } catch {}
  try { cur.pc?.close(); } catch {}
  if (!remote && (status === 'missed' || status === 'failed')) sendSignal(cur.conv, cur.peer, { t: 'end', id: cur.id, why: status }).catch(() => {});
  const dur = cur.connectedAt ? Math.round((Date.now() - cur.connectedAt) / 1000) : 0;
  const text = { ok: 'Звонок завершён · ' + fmtDur(dur), missed: cur.dir === 'out' ? 'Нет ответа' : 'Пропущенный звонок', declined: cur.dir === 'out' ? 'Звонок отклонён' : 'Вы отклонили звонок',
    busy: 'Собеседник занят', failed: 'Не удалось соединиться', cancel: 'Звонок отменён' }[status] || 'Звонок завершён';
  setTimeout(() => { if (!call) lockZoom(false); }, 950);
  if (cur.ui) {
    cur.ui.root.classList.add('ending');
    setTimeout(() => cur.ui.root.remove(), 900);
    cur.ui.status.textContent = text;
    cur.ui.controls.replaceChildren();
  }
  if (!silent && status === 'failed') toast('Не удалось соединиться. Попробуйте ещё раз или переключитесь на Wi-Fi.');
  // итог звонка записывает тот, кто звонил (после записи «звоню…», иначе итог мог потеряться)
  if (cur.dir === 'out' && cur.logP) cur.logP.then((m) => m && updatePayload(m, { call: { id: cur.id, v: cur.video, s: status === 'ok' ? 'ok' : status, d: dur } })).catch(() => {});
}

/* ---------- Звонок в фоне: звук идёт через <audio>, на экране блокировки — карточка звонка ---------- */
function playCallAudio(cur = call) {
  const a = cur?.ui?.audio;
  if (!a || call !== cur) return;
  if (a.srcObject !== cur.remote) a.srcObject = cur.remote;
  a.play?.().catch(() => {});
}
function callMediaSession(cur) {
  try {
    const ms = navigator.mediaSession;
    if (!ms) return;
    if (!cur) { ms.metadata = null; ms.playbackState = 'none'; for (const a of ['hangup', 'togglemicrophone', 'pause', 'stop']) { try { ms.setActionHandler(a, null); } catch {} } return; }
    if (window.MediaMetadata) ms.metadata = new MediaMetadata({ title: 'Звонок: ' + nameOf(cur.peer), artist: 'Мессенджер' });
    ms.playbackState = 'playing';
    const set = (a, fn) => { try { ms.setActionHandler(a, fn); } catch {} };
    set('hangup', () => hangUp());
    set('togglemicrophone', () => { const mic = cur.local?.getAudioTracks()[0]; if (mic) { mic.enabled = !mic.enabled; try { ms.setMicrophoneActive?.(mic.enabled); } catch {} updateCallUi(); } });
    set('pause', () => playCallAudio(cur));                 // «пауза» с гарнитуры/шторки не должна глушить собеседника
    set('stop', () => {});
  } catch {}
}
document.addEventListener('visibilitychange', () => {
  if (!call?.ui) return;
  playCallAudio(call);
  if (!document.hidden) call.ui.remote.play?.().catch(() => {});
});

/* ---------- Экран звонка ---------- */
function callButton(cls, ic, label, onclick) {
  return h('button', { class: 'call-ctl ' + cls, type: 'button', title: label, onclick }, h('span', { class: 'call-ctl-ic' }, icon(ic)), h('small', { text: label }));
}
/** На время звонка запрещаем масштаб (iPhone зумил экран звонка и страница так и оставалась увеличенной);
 *  после звонка возвращаем как было — iOS при этом сам сбрасывает зум к обычному. */
function lockZoom(on) {
  const meta = document.querySelector('meta[name=viewport]');
  if (!meta) return;
  lockZoom.orig ||= meta.content;
  meta.content = on ? lockZoom.orig.replace(/,?\s*maximum-scale=[^,]*/g, '') + ', maximum-scale=1' : lockZoom.orig;
}
function showCallUi() {
  const cur = call;
  lockZoom(true);
  const remote = h('video', { class: 'call-remote', autoplay: true, playsInline: true });
  remote.setAttribute('playsinline', '');
  const local = h('video', { class: 'call-local', autoplay: true, playsInline: true, muted: true });
  local.setAttribute('playsinline', ''); local.muted = true;
  // Звук собеседника — отдельным <audio>: <video> телефоны ставят на паузу, когда приложение свёрнуто или экран заблокирован
  const audio = h('audio', { autoplay: true });
  remote.muted = true;
  audio.addEventListener('pause', () => { if (call === cur && cur.connectedAt) setTimeout(() => playCallAudio(cur), 300); });
  const status = h('div', { class: 'call-status' });
  const controls = h('div', { class: 'call-controls' });
  const peerBox = h('div', { class: 'call-peer' }, userAvatar(cur.peer, 'xl'), h('div', { class: 'call-name', text: nameOf(cur.peer) }), status);
  const root = h('div', { class: 'call-screen' + (cur.video ? ' is-video' : ''), role: 'dialog', 'aria-label': 'Звонок' }, remote, peerBox, local, controls);
  const fit = () => {
    if (root.dataset.fill) return;
    const va = remote.videoWidth / (remote.videoHeight || 1), sa = innerWidth / (innerHeight || 1);
    root.classList.toggle('fit-contain', !!remote.videoWidth && (va / sa < 0.75 || va / sa > 1.6));
  };
  remote.addEventListener('resize', fit);
  remote.addEventListener('loadedmetadata', fit);
  addEventListener('resize', fit);
  cur.unfit = () => removeEventListener('resize', fit);
  remote.addEventListener('dblclick', () => { root.dataset.fill = '1'; root.classList.toggle('fit-contain'); });
  cur.ui = { root, remote, local, status, controls, audio };
  root.append(audio);
  document.body.append(root);
  callMediaSession(cur);
  updateCallUi();
}
function setCallStatus(t) { if (call?.ui && !call.connectedAt) call.ui.status.textContent = t; }
function updateCallUi() {
  const cur = call;
  if (!cur?.ui) return;
  const { ui } = cur;
  if (cur.local && ui.local.srcObject !== cur.local) { ui.local.srcObject = cur.local; ui.local.play?.().catch(() => {}); }
  // видео, появившееся посреди звонка (демонстрация экрана), показываем только пока она идёт
  const hasRemoteVideo = cur.remote.getVideoTracks().some((t) => t.readyState === 'live') && (!cur.lateVideo || !!cur.remoteScreen);
  ui.root.classList.toggle('remote-video', hasRemoteVideo && !!cur.connectedAt);
  ui.root.classList.toggle('remote-screen', hasRemoteVideo && !!cur.remoteScreen);
  ui.root.classList.toggle('local-screen', !!cur.screenTrack);
  ui.root.classList.toggle('local-video', !!cur.local?.getVideoTracks().length);
  if (cur.connectedAt) ui.status.textContent = fmtDur((Date.now() - cur.connectedAt) / 1000);
  const mic = cur.local?.getAudioTracks()[0], cam = cur.local?.getVideoTracks()[0];
  const btns = [];
  if (cur.dir === 'in' && !cur.answered) {
    btns.push(callButton('decline', 'phone', 'Отклонить', () => hangUp('declined')));
    if (cur.video) btns.push(callButton('accept', 'video', 'С видео', () => acceptCall(true)));
    btns.push(callButton('accept', 'phone', cur.video ? 'Без видео' : 'Принять', () => acceptCall(false)));
  } else {
    if (mic) btns.push(callButton(mic.enabled ? '' : 'off', 'mic', mic.enabled ? 'Микрофон' : 'Без звука', () => { mic.enabled = !mic.enabled; updateCallUi(); }));
    if (cam && !cur.screenTrack) {
      btns.push(callButton(cam.enabled ? '' : 'off', 'video', cam.enabled ? 'Камера' : 'Камера выкл.', () => { cam.enabled = !cam.enabled; updateCallUi(); }));
      btns.push(callButton('', 'flip', 'Сменить', () => flipCamera()));
    }
    if (cur.connectedAt && cur.pc) {
      // показать экран умеют не все браузеры (на Android — ни один); кнопку оставляем везде, чтобы было понятно почему
      const can = !!navigator.mediaDevices?.getDisplayMedia;
      btns.push(callButton(cur.screenTrack ? 'on' : can ? '' : 'dim', 'screen', cur.screenTrack ? 'Остановить' : 'Экран',
        () => (cur.screenTrack ? stopScreen() : can ? startScreen() : toast('Этот браузер не умеет показывать экран. Получится с компьютера или с iPhone на новой iOS в Safari. Смотреть чужой экран можно и отсюда.'))));
    }
    btns.push(callButton('decline', 'phone', 'Завершить', () => hangUp()));
  }
  ui.controls.replaceChildren(...btns);
}
async function flipCamera() {
  const cur = call;
  const old = cur?.local?.getVideoTracks()[0];
  if (!old || !cur.pc) return;
  cur.facing = cur.facing === 'environment' ? 'user' : 'environment';
  try {
    const s = await navigator.mediaDevices.getUserMedia({ video: { ...camConstraints(), facingMode: { exact: cur.facing } } });
    const track = s.getVideoTracks()[0];
    const sender = cur.pc.getSenders().find((x) => x.track?.kind === 'video');
    await sender?.replaceTrack(track);
    tuneSenders(cur.pc);
    cur.local.removeTrack(old); old.stop(); cur.local.addTrack(track);
    cur.ui.local.srcObject = null; updateCallUi();
  } catch { cur.facing = cur.facing === 'environment' ? 'user' : 'environment'; toast('Другой камеры нет'); }
}

/* ---------- Демонстрация экрана. Соединение звонка не трогает: в видеозвонке просто подменяет картинку камеры
   (replaceTrack), в аудиозвонке один раз добавляет видеодорожку отдельными сигналами reoffer/reanswer —
   если собеседник их не понял (старая версия), всё откатывается и звонок идёт как шёл. ---------- */
async function startScreen() {
  const cur = call;
  if (!cur?.pc || !cur.connectedAt || cur.screenTrack || cur.screenBusy) return;
  cur.screenBusy = true;
  let track = null;
  try {
    const hq = isPremium();                                 // Премиум: 1080p и 60 кадров, остальным — 720p 30 кадров
    const Q = screenQuality(hq);
    const s = await navigator.mediaDevices.getDisplayMedia({ video: { width: { ideal: Q.w, max: Q.w }, height: { ideal: Q.h, max: Q.h }, frameRate: { ideal: Q.fps, max: Q.fps } }, audio: false });
    track = s.getVideoTracks()[0];
    if (call !== cur || !track) { track?.stop(); return; }
    // Экран 2560×1440 при ~1 Мбит/с давал 14 к/с у показывающего и почти 0 у телефона-зрителя:
    // ограничиваем размер (браузер мог не послушать max) и просим держать кадры, а не резкость.
    try { if ((track.getSettings().width || 0) > Q.w) await track.applyConstraints({ width: { max: Q.w }, height: { max: Q.h }, frameRate: { max: Q.fps } }); } catch {}
    try { track.contentHint = 'motion'; } catch {}
    const pc = cur.pc;
    const cam = cur.local.getVideoTracks()[0];
    const sender = (cam && pc.getSenders().find((x) => x.track === cam)) || cur.screenSender;
    if (sender) await sender.replaceTrack(track);            // дорожка уже согласована — без переговоров
    else {
      cur.screenSender = pc.addTrack(track, cur.local);
      try { await renegotiate(cur); }
      catch (e) {
        try { if (pc.signalingState === 'have-local-offer') await pc.setLocalDescription({ type: 'rollback' }); } catch {}
        try { pc.removeTrack(cur.screenSender); } catch {}
        cur.screenSender = null;
        throw e;
      }
    }
    if (call !== cur) { track.stop(); return; }
    if (cam) { cur.camTrack = cam; cur.local.removeTrack(cam); }
    if (!cur.local.getTracks().includes(track)) cur.local.addTrack(track);
    cur.screenTrack = track;
    track.addEventListener('ended', () => { if (cur.screenTrack === track) stopScreen(cur); });
    await tuneSenders(pc);
    await tuneScreenSender(pc, track, Q);
    sendSignal(cur.conv, cur.peer, { t: 'screen', id: cur.id, on: true }).catch(() => {});
    screenWatch(cur, 'out');
    cur.ui.local.srcObject = null; updateCallUi();
  } catch (e) {
    track?.stop();
    if (e?.name === 'NotAllowedError' && !navigator.userActivation?.isActive && /Android|iPhone|iPad/i.test(navigator.userAgent)) toast('Этот браузер не дал показать экран');
    else if (e?.name !== 'NotAllowedError' && e?.name !== 'AbortError') toast(e?.message === 'no-reanswer' ? 'Не получилось показать экран: собеседнику нужно обновить приложение' : 'Не получилось показать экран');
  } finally { cur.screenBusy = false; }
}
async function stopScreen(cur = call) {
  const track = cur?.screenTrack;
  if (!track) return;
  cur.screenTrack = null;
  try {
    const sender = cur.pc?.getSenders().find((x) => x.track === track);
    await sender?.replaceTrack(cur.camTrack || null);
  } catch {}
  cur.local.removeTrack(track); track.stop();
  if (cur.camTrack) { cur.local.addTrack(cur.camTrack); cur.camTrack = null; }
  if (call !== cur) return;
  if (cur.pc) tuneSenders(cur.pc);
  sendSignal(cur.conv, cur.peer, { t: 'screen', id: cur.id, on: false }).catch(() => {});
  cur.ui.local.srcObject = null; updateCallUi();
}
/** Досогласовать новую дорожку посреди звонка. Ждём ответ 8 с */
async function renegotiate(cur) {
  const pc = cur.pc;
  if (pc.signalingState !== 'stable') throw new Error('busy');
  await pc.setLocalDescription(await pc.createOffer());
  const sdp = await new Promise((res, rej) => {
    const t = setTimeout(() => { cur.reneg = null; rej(new Error('no-reanswer')); }, 8000);
    cur.reneg = (v) => { clearTimeout(t); cur.reneg = null; res(v); };
    sendSignal(cur.conv, cur.peer, { t: 'reoffer', id: cur.id, sdp: pc.localDescription.sdp }).catch(() => {});
  });
  if (call !== cur) throw new Error('ended');
  await pc.setRemoteDescription({ type: 'answer', sdp });
}
async function onReoffer(cur, msg) {
  const pc = cur.pc;
  if (!pc || !cur.connectedAt || pc.signalingState !== 'stable') return;   // заняты своим — тот попробует ещё раз
  if (!cur.remote.getVideoTracks().some((t) => t.readyState === 'live')) cur.lateVideo = true;
  await pc.setRemoteDescription({ type: 'offer', sdp: msg.sdp });
  await pc.setLocalDescription(await pc.createAnswer());
  if (call !== cur) return;
  await sendSignal(cur.conv, cur.peer, { t: 'reanswer', id: cur.id, sdp: pc.localDescription.sdp });
}

/** Мигающий заголовок вкладки, пока звонят */
let titleTimer = null;
function flashTitle(text) {
  stopTitle();
  const orig = document.title;
  let on = false;
  titleTimer = setInterval(() => { document.title = (on = !on) ? text : orig; if (!call || call.answered) stopTitle(orig); }, 900);
  flashTitle.orig = orig;
}
function stopTitle(orig = flashTitle.orig) {
  if (!titleTimer) return;
  clearInterval(titleTimer); titleTimer = null;
  if (orig) document.title = orig;
  if (state.me) renderChats();
}

/* ---------- Гудки ----------
   Один общий AudioContext: iOS даёт создать лишь несколько, и звук разрешает только после касания —
   поэтому «разблокируем» его при первом касании экрана, чтобы входящий звонок звенел. */
let toneCtx = null, tone = null;
function sharedAudio() {
  try { toneCtx ||= new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; }
  if (toneCtx.state === 'suspended') toneCtx.resume().catch(() => {});
  return toneCtx;
}
for (const ev of ['pointerdown', 'touchend', 'keydown']) addEventListener(ev, () => sharedAudio(), { passive: true });
function startTone(kind) {
  stopTone();
  const ctx = sharedAudio();
  if (!ctx) return;
  const beep = () => {
    try {
      const t = ctx.currentTime;
      const notes = kind === 'in' ? [[0, 660], [0.18, 880], [0.36, 660], [0.54, 880]] : [[0, 425]];
      for (const [d, f] of notes) {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.value = f;
        const len = kind === 'in' ? 0.16 : 1;
        g.gain.setValueAtTime(0.0001, t + d);
        g.gain.exponentialRampToValueAtTime(kind === 'in' ? 0.18 : 0.08, t + d + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + d + len);
        o.connect(g).connect(ctx.destination);
        o.start(t + d); o.stop(t + d + len + 0.05);
      }
    } catch {}
  };
  beep();
  tone = { timer: setInterval(beep, kind === 'in' ? 1600 : 4000) };
}
function stopTone() { if (!tone) return; clearInterval(tone.timer); tone = null; }

/* ---------- Запись о звонке в чате ---------- */
function callLabel(cl, mine) {
  const kind = cl.v ? 'Видеозвонок' : 'Звонок';
  if (cl.s === 'ring') return (cl.v ? '📹 ' : '📞 ') + kind;
  if (cl.s === 'ok') return (cl.v ? '📹 ' : '📞 ') + kind + ' · ' + fmtDur(cl.d);
  if (cl.s === 'missed' || cl.s === 'cancel' || cl.s === 'busy') return mine === false ? '📵 Пропущенный звонок' : mine ? (cl.s === 'busy' ? '📵 Собеседник занят' : '📵 Нет ответа') : '📵 Пропущенный звонок';
  if (cl.s === 'declined') return '📵 Звонок отклонён';
  if (cl.s === 'failed') return '📵 Звонок не соединился';
  return '📞 ' + kind;
}
function callBubble(m) {
  const cl = m.p.call, mine = m.sender_id === state.me.id;
  const bad = cl.s && cl.s !== 'ok' && cl.s !== 'ring';
  const title = callLabel(cl, mine).replace(/^\S+\s/, '');
  const sub = cl.s === 'ok' ? (mine ? 'Исходящий' : 'Входящий') + ' · ' + fmtDur(cl.d) : mine ? 'Исходящий' : 'Входящий';
  return h('div', { class: 'call-box' + (bad ? ' bad' : '') },
    h('span', { class: 'call-box-ic' }, icon(cl.v ? 'video' : 'phone')),
    h('div', { class: 'row-text' }, h('b', { text: title.replace(/ · .*/, '') }), h('small', { text: sub })),
    h('button', { class: 'btn call-again', type: 'button', title: 'Позвонить', onclick: (e) => { e.stopPropagation(); startCall(!!cl.v); } }, icon(cl.v ? 'video' : 'phone')));
}

$('callAudioBtn').onclick = () => startCall(false);
$('callVideoBtn').onclick = () => startCall(true);
addEventListener('beforeunload', () => { if (call) hangUp(); });
addEventListener('pagehide', (e) => { if (call && !e.persisted) hangUp(); });   // свернули/заблокировали (страница жива) — звонок не рвём

/* =====================================================================
   Голосовые сообщения
   ===================================================================== */
const VOICE_MAX = 300;          // 5 минут
const WAVE_BARS = 40;
let rec = null;
// WebM/Opus надёжнее там, где есть (Chrome, Android, Firefox); Safari умеет только MP4 — он и выберется
const pickVoiceMime = () => ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4']
  .find((t) => window.MediaRecorder?.isTypeSupported?.(t)) || '';

let recStarting = false;        // пока спрашиваем микрофон: второе нажатие не должно начать вторую запись
async function startVoice() {
  if (rec || recStarting) return;
  const chatId = state.activeId;
  if (!chatId) return;
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return inlineError('Этот браузер не умеет записывать голос');
  recStarting = true;
  let stream;
  try {
    if (!(await canSend(chatId))) return;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
    catch { return inlineError('Нет доступа к микрофону. Разрешите его: значок замка у адреса сайта → Микрофон (на iPhone: Настройки → Safari → Микрофон).'); }
  } finally { recStarting = false; }
  if (state.activeId !== chatId) { stream.getTracks().forEach((t) => t.stop()); return; }   // пока разрешали — ушли из чата
  const mime = pickVoiceMime();
  let mr;
  try { mr = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : undefined); }
  catch { mr = new MediaRecorder(stream); }
  const AC = window.AudioContext || window.webkitAudioContext;
  const ctx = new AC();
  const an = ctx.createAnalyser(); an.fftSize = 512;
  ctx.createMediaStreamSource(stream).connect(an);
  const buf = new Uint8Array(an.fftSize);
  const chunks = [];
  rec = { mr, stream, ctx, an, chunks, levels: [], start: Date.now(), chat: chatId };
  mr.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
  // Без нарезки на кусочки: Safari при записи кусочками повторяет и перекрывает фрагменты звука
  mr.start();
  $('composer').classList.add('recording');
  $('recBar').hidden = false;
  $('recWave').replaceChildren();
  rec.timer = setInterval(() => {
    if (!rec) return;
    an.getByteTimeDomainData(buf);
    let sum = 0;
    for (const v of buf) sum += (v - 128) ** 2;
    const level = Math.min(1, Math.sqrt(sum / buf.length) / 40);
    rec.levels.push(level);
    const sec = (Date.now() - rec.start) / 1000;
    $('recTime').textContent = fmtDur(sec);
    const bar = h('i'); bar.style.height = Math.max(3, Math.round(level * 26)) + 'px';
    const w = $('recWave'); w.append(bar);
    while (w.children.length > 60) w.firstChild.remove();
    if (sec >= VOICE_MAX) stopVoice(true);
  }, 100);
  sendTyping();
}

async function stopVoice(send) {
  const r = rec;
  if (!r) return;
  rec = null;
  clearInterval(r.timer);
  const stopped = new Promise((res) => { r.mr.onstop = res; });
  try { if (r.mr.state !== 'inactive') r.mr.stop(); else r.mr.onstop(); } catch {}
  await Promise.race([stopped, new Promise((res) => setTimeout(res, 4000))]);
  await new Promise((res) => setTimeout(res, 0));          // последний кусок приходит прямо перед stop
  r.stream.getTracks().forEach((t) => t.stop());
  r.ctx.close().catch(() => {});
  $('composer').classList.remove('recording');
  $('recBar').hidden = true;
  const dur = (Date.now() - r.start) / 1000;
  if (!send) return;
  if (dur < 0.8 || !r.chunks.length) return toast('Слишком коротко — держите запись хотя бы секунду');
  const blob = new Blob(r.chunks, { type: r.mr.mimeType || r.chunks[0].type || 'audio/webm' });
  await sendVoice(blob, dur, waveOf(r.levels), r.chat);
}

/** Сжать уровни громкости до WAVE_BARS столбиков 0…31 */
function waveOf(levels) {
  const peak = Math.max(0.05, ...levels);
  levels = levels.map((x) => x / peak);                    // тихая запись тоже даёт заметную волну
  const out = [];
  for (let i = 0; i < WAVE_BARS; i++) {
    const a = Math.floor((i * levels.length) / WAVE_BARS), b = Math.max(a + 1, Math.floor(((i + 1) * levels.length) / WAVE_BARS));
    const part = levels.slice(a, b);
    out.push(Math.max(2, Math.round(31 * Math.min(1, part.length ? Math.max(...part) : 0))));
  }
  return out;
}

async function sendVoice(blob, dur, wave, chatId, extra = null) {
  if (!(await canSend(chatId))) return;
  if (blob.size > 6 * 1024 * 1024) return inlineError('Голосовое слишком длинное');
  $('uploading').hidden = false;
  let uploadedNodes = [], key = null;
  try {
    const kv = currentVersion(chatId);
    const sealed = await E2E.sealBytes(chatKey(chatId, kv), await blob.arrayBuffer(), 'voice|' + chatId);
    const bytes = new Uint8Array(sealed.data);
    const hash = await E2E.sha256hex(bytes);
    key = `${chatId}/${hash}`;
    const v = { iv: sealed.iv, mime: blob.type, dur: Math.round(dur * 10) / 10, w: wave, hash, kv };
    const nodes = await net.put(key, bytes).catch(() => []);
    uploadedNodes = nodes;
    if (nodes.length) v.nodes = nodes;
    else {
      v.path = `${chatId}/${uuid()}.bin`;
      const { error } = await sb.storage.from(BUCKET).upload(v.path, new Blob([bytes], { type: 'application/octet-stream' }), { contentType: 'application/octet-stream' });
      if (error) throw error;
    }
    state.images.set('v:' + (v.path || hash), URL.createObjectURL(blob));
    const msg = await insertMessage(chatId, extra ? { v, f: extra.f } : { v, r: replyRef() });
    if (!extra && state.compose?.mode === 'reply') setCompose(null);
    addMessage(msg);
  } catch (err) {
    if (uploadedNodes.length && key) net.del(uploadedNodes, key);
    inlineError(sendError(err).replace('Не отправилось', 'Голосовое не отправилось'));
  } finally {
    $('uploading').hidden = true;
  }
}

/** Расшифрованное голосовое (кешируется на время сеанса) */
async function voiceBlobUrl(m) {
  const v = m.p.v, ref = 'v:' + (v.path || v.hash);
  if (state.images.has(ref)) return state.images.get(ref);
  const key = chatKey(m.conversation_id, v.kv || m.key_version || 1);
  if (!key) throw new Error('нет ключа');
  let cipher;
  if (v.path) {
    const { data, error } = await sb.storage.from(BUCKET).download(v.path);
    if (error) throw error;
    cipher = await data.arrayBuffer();
  } else {
    cipher = await net.get(v.nodes || [], `${m.conversation_id}/${v.hash}`, v.hash);
    if (!cipher) throw new Error('missing');
  }
  const plain = await E2E.openBytes(key, cipher, v.iv, 'voice|' + m.conversation_id);
  const url = URL.createObjectURL(new Blob([plain], { type: v.mime || 'audio/mp4' }));
  state.images.set(ref, url);
  return url;
}
const voiceBlob = async (m) => (await fetch(await voiceBlobUrl(m))).blob();

let playing = null;             // { audio, stop } — одновременно играет одно голосовое
const voiceAudio = new Map();   // ref -> Audio (чтобы перерисовка не сбивала воспроизведение)
function voiceBubble(m) {
  const v = m.p.v, ref = 'v:' + (v.path || v.hash);
  const bars = h('div', { class: 'voice-wave', title: 'Перемотать' }, ...(v.w || new Array(WAVE_BARS).fill(4)).map((x) => {
    const b = h('i'); b.style.height = Math.max(3, Math.round((x / 31) * 24)) + 'px'; return b;
  }));
  const time = h('span', { class: 'voice-time', text: fmtDur(v.dur) });
  const btn = h('button', { class: 'voice-play', type: 'button', title: 'Слушать' }, icon('play'));
  const speed = h('button', { class: 'voice-speed', type: 'button', title: 'Скорость', text: '1×' });
  const paint = (a) => {
    const ratio = a && a.duration && isFinite(a.duration) ? a.currentTime / a.duration : a ? a.currentTime / (v.dur || 1) : 0;
    const n = Math.round(ratio * bars.children.length);
    [...bars.children].forEach((b, i) => b.classList.toggle('on', i < n));
    time.textContent = a && !a.paused ? fmtDur(a.currentTime) : fmtDur(v.dur);
    btn.replaceChildren(icon(a && !a.paused ? 'pause' : 'play'));
    speed.textContent = (a?.playbackRate || 1) + '×';
  };
  const getAudio = async () => {
    let a = voiceAudio.get(ref);
    if (a) return a;
    btn.classList.add('loading');
    try { a = new Audio(await voiceBlobUrl(m)); } finally { btn.classList.remove('loading'); }
    a.preload = 'auto';
    voiceAudio.set(ref, a);
    a.ontimeupdate = () => a._paint?.(a);
    a.onended = () => { a.currentTime = 0; a._paint?.(a); if (playing?.audio === a) playing = null; };
    a.onpause = () => a._paint?.(a);
    a.onplay = () => a._paint?.(a);
    return a;
  };
  const existing = voiceAudio.get(ref);
  if (existing) { existing._paint = paint; paint(existing); }
  btn.onclick = async (e) => {
    e.stopPropagation();
    try {
      const a = await getAudio();
      a._paint = paint;
      if (!a.paused) return a.pause();
      if (playing && playing.audio !== a) playing.audio.pause();
      playing = { audio: a };
      await a.play();
    } catch (err) {
      toast(/missing/.test(err?.message) ? 'Голосовое сейчас недоступно: узлы сети не отвечают' : 'Не получилось воспроизвести на этом устройстве');
    }
  };
  bars.onclick = async (e) => {
    e.stopPropagation();
    const a = await getAudio().catch(() => null);
    if (!a) return;
    a._paint = paint;
    const r = bars.getBoundingClientRect();
    const total = a.duration && isFinite(a.duration) ? a.duration : v.dur;
    a.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * total;
    paint(a);
  };
  speed.onclick = async (e) => {
    e.stopPropagation();
    const a = await getAudio().catch(() => null);
    if (!a) return;
    a._paint = paint;
    a.playbackRate = a.playbackRate === 1 ? 1.5 : a.playbackRate === 1.5 ? 2 : 1;
    paint(a);
  };
  return h('div', { class: 'voice-box' }, btn, h('div', { class: 'voice-mid' }, bars, h('div', { class: 'voice-meta' }, time, speed)));
}

$('micBtn').onclick = () => startVoice();
$('recCancel').onclick = () => stopVoice(false);
$('recSend').onclick = () => stopVoice(true);

/* =====================================================================
   Реальное время
   ===================================================================== */
async function subscribe() {
  const me = state.me.id;
  if (state.channel) { dropChannel(state.channel); state.channel = null; }
  const ch = await freshChannel('inbox-' + me);
  if (state.me?.id !== me || state.channel) { dropChannel(ch); return; }
  let subscribedOnce = false;
  state.channel = ch
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, (p) => addMessage(p.new, true))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'reactions' }, (p) => onReactionChange(p))
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages' }, async (p) => {
      const m = p.new;
      if (!m?.id) return;
      if (!state.history.get(m.conversation_id)?.some((x) => x.id === m.id)) {   // не загружено — нужен только список
        const c = state.chats.get(m.conversation_id);
        if (c?.last_cid && c.last_cid === m.cid) { setLast(c, await decryptMessage({ ...m, p: null })); renderChats(); }
        return;
      }
      if (!chatKey(m.conversation_id, m.key_version)) await loadChatKeys();
      upsertMessage(await decryptMessage({ ...m, p: null }));
    })
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'messages' }, (p) => { if (p.old?.id) removeMessage(p.old.id); })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'conversation_members' }, (p) => {
      const r = p.new;
      if (!r) return;
      if (r.conversation_id === state.activeId && r.user_id !== me && state.reads.get(r.user_id) !== r.last_read_at) {
        state.reads.set(r.user_id, r.last_read_at); patchTicks();
      }
      const c = state.chats.get(r.conversation_id);
      if (r.user_id === me && c && (c.archived !== r.archived || ('pin_order' in r && (c.pin_order || null) !== (r.pin_order ?? null)))) {
        c.archived = r.archived; if ('pin_order' in r) c.pin_order = r.pin_order ?? null; renderChats();
      }
    })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'conversation_members' }, async (p) => {
      const r = p.new;
      if (!r?.conversation_id) return;
      if (r.user_id === me) { await loadChats(); shareAllChatKeys(); return; }   // меня добавили в чат
      const c = state.chats.get(r.conversation_id);                              // в мою группу добавили человека
      if (!c || (c.member_ids || []).includes(r.user_id)) return;
      c.member_ids = [...(c.member_ids || []), r.user_id];
      await loadPeople([r.user_id]);
      if (c.id === state.activeId) renderHeader();
    })
    // Удаления приходят без фильтра и только с ключом строки (чат + человек): берём лишь свои чаты
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'conversation_members' }, (p) => {
      const r = p.old, c = r && state.chats.get(r.conversation_id);
      if (!c) return;
      if (r.user_id === me) return forgetChat(c.id);           // чат удалили (или вышли с другого устройства)
      c.member_ids = (c.member_ids || []).filter((id) => id !== r.user_id);
      if (c.id === state.activeId) renderHeader();
      if (c.is_group) loadChats();                           // ключ группы сменился — узнаём новую версию
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'conversation_keys', filter: `user_id=eq.${me}` },
      () => onChatKeysArrived())
    .on('postgres_changes', { event: '*', schema: 'public', table: 'user_keys' }, async (p) => {
      const uid = p.new?.user_id;
      if (!uid || uid === me) return;
      await loadPubKeys([uid], true);
      for (const c of state.chats.values()) if ((c.member_ids || []).includes(uid)) shareChatKey(c.id).catch(() => {});
    })
    .subscribe((status) => {
      if (status !== 'SUBSCRIBED' || state.me?.id !== me) return;
      if (subscribedOnce) {
        loadChats().catch((err) => console.warn('Ошибка обновления чатов после восстановления связи', err));
      }
      subscribedOnce = true;
    });
}

async function onChatKeysArrived() {
  const got = await loadChatKeys();
  if (!got.length) return;
  for (const id of got) {
    const c = state.chats.get(id);
    if (c && c.last_sender) c.last_p = (await decryptMessage(lastMessageOf(c))).p;
    // только то, что ещё не открылось: уже расшифрованное заново с узлов не качаем
    await Promise.all((state.history.get(id) || []).filter((m) => !m.p || m.p.bad || m.p.missing).map((m) => { m.p = null; return decryptMessage(m); }));
    shareChatKey(id).catch(() => {});
  }
  renderChats();
  if (got.includes(state.activeId)) renderMessages();
}

/** Заменить изменённое сообщение в истории и в списке */
function upsertMessage(m) {
  const list = state.history.get(m.conversation_id);
  const i = list ? list.findIndex((x) => x.id === m.id) : -1;
  if (i !== -1) list[i] = m;
  const c = state.chats.get(m.conversation_id);
  if (c && list && list[list.length - 1]?.id === m.id) setLast(c, m);
  if (m.conversation_id === state.activeId && i !== -1) replaceBubble(m);
  renderChats();
}

async function addMessage(m, fromServer = false) {
  if (!state.me) return;
  let c = state.chats.get(m.conversation_id);
  if (!c) { await loadChats(); c = state.chats.get(m.conversation_id); if (!c) return; }
  await loadPeople([m.sender_id]);
  if (!chatKey(c.id, m.key_version)) await loadChatKeys();
  await decryptMessage(m);
  if (!state.me) return;
  c = state.chats.get(m.conversation_id) || c;             // список могли перезагрузить, пока расшифровывали
  if ((m.key_version || 1) > (c.key_version || 1)) c.key_version = m.key_version;   // ключ группы сменился

  const hist = state.history.get(c.id);
  const pi = hist && m.cid ? hist.findIndex((x) => x.pending && x.cid === m.cid) : -1;
  if (pi !== -1) {                                         // пришёл настоящий вместо «отправляется…»
    const tmpId = hist[pi].id;
    if (hist.some((x) => x.id === m.id)) hist.splice(pi, 1); else hist[pi] = m;
    hist.sort(byTime);
    c.last_message_at = m.created_at; setLast(c, m); c.last_read_at = m.created_at;
    if (c.id === state.activeId) { if (msgEl(tmpId)) replaceBubble(m, tmpId); }
    renderChats();
    return;
  }
  const isNew = !hist || !hist.some((x) => x.id === m.id);
  if (hist && isNew) { hist.push(m); hist.sort(byTime); }

  if (!c.last_message_at || ts(c.last_message_at) <= ts(m.created_at)) {
    c.last_message_at = m.created_at;
    setLast(c, m);
  }
  if (m.sender_id === state.me.id) c.last_read_at = m.created_at;

  const visible = c.id === state.activeId && !document.hidden;
  if (c.id === state.activeId) {
    if (hist && isNew && !m.p?.mst) appendBubble(m, m.sender_id === state.me.id);
    if (m.p?.mst && m.sender_id === state.me.id && fromServer) syncStickers();   // добавили стикер на другом устройстве   // повтор своего же с сервера — ничего не меняем
    if (m.sender_id !== state.me.id) markRead(c.id);
  }
  if (fromServer && isNew && m.sender_id !== state.me.id && !visible && prefs.sound && !state.blocked.has(m.sender_id)) ding();
  if (NATIVE && fromServer && isNew && document.hidden && m.sender_id !== state.me.id && !m.p?.mst && !state.blocked.has(m.sender_id)) nativeNotify(c, m);
  if (m.sender_id !== state.me.id && state.typing.who === m.sender_id) { state.typing.until = 0; renderHeader(); }
  renderChats();
}

/* =====================================================================
   Приложение для iPhone (TrollStore): window.webkit.messageHandlers.native
   Само приложение в фоне спрашивает сервер (app_poll) и пишет «от кого»;
   если страница ещё не уснула — подменяет уведомление текстом (тот же id чата).
   ===================================================================== */
const NATIVE = (() => { try { return window.webkit?.messageHandlers?.native || null; } catch { return null; } })();
const nativeSay = (msg) => { try { NATIVE?.postMessage(msg); } catch {} };
const nativeKey = () => 'app-secret:' + (state.me?.id || '');
async function nativeRegister() {
  if (!NATIVE || !state.me) return;
  let secret = null;
  try { secret = localStorage.getItem(nativeKey()); } catch {}
  if (!secret) {
    const { data, error } = await sb.rpc('app_register');
    if (error || !data) return;            // до update-24 функции нет — приложение просто без фоновых уведомлений
    secret = data;
    try { localStorage.setItem(nativeKey(), secret); } catch {}
  }
  nativeSay({ t: 'device', secret, api: SUPABASE_URL, key: SUPABASE_KEY });
}
async function nativeUnregister() {
  if (!NATIVE) return;
  let secret = null;
  try { secret = localStorage.getItem(nativeKey()); localStorage.removeItem(nativeKey()); } catch {}
  nativeSay({ t: 'device', secret: null });
  if (secret) await sb.rpc('app_unregister', { p_secret: secret }).then(() => {}, () => {});
}
function nativeNotify(c, m) {
  const title = c.is_group ? (c.title || 'Группа') : nameOf(m.sender_id);
  const body = (c.is_group ? nameOf(m.sender_id) + ': ' : '') + (previewText(m.p || {}) || 'Новое сообщение');
  nativeSay({ t: 'notify', conv: c.id, title, body: String(body).slice(0, 200) });
}
if (NATIVE) {
  window.nativeOpenChat = (id) => { if (state.me && /^[0-9a-f-]{36}$/.test(id)) openChat(id); };
  document.documentElement.classList.add('native-app');
}

/* =====================================================================
   Звук и push
   ===================================================================== */
function ding() {
  try {
    const ctx = sharedAudio();             // общий с гудками; на старых Safari — webkitAudioContext
    if (!ctx) return;
    const t = ctx.currentTime;
    for (const [delay, freq] of [[0, 880], [0.12, 1320]]) {
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t + delay);
      gain.gain.exponentialRampToValueAtTime(0.16, t + delay + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + delay + 0.25);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t + delay);
      osc.stop(t + delay + 0.3);
    }
  } catch {}
}

/** Что показать в «Уведомлениях»: на iPhone объясняем, почему push может не работать. */
function pushBlock(standalone, pushToggle, msg) {
  const row = (title, sub, right) => h('div', { class: 'row' }, h('div', { class: 'row-text' }, h('b', { text: title }), h('small', { text: sub })), right);
  if (iosVersion && (iosVersion[0] < 16 || (iosVersion[0] === 16 && iosVersion[1] < 4))) {
    return h('div', { class: 'push-help' },
      h('b', { text: `На этом iPhone push невозможен (iOS ${iosVersion.join('.')})` }),
      h('small', { text: 'Apple добавила уведомления для веб-приложений только в iOS 16.4. iPhone 7 и старше обновить до неё нельзя. Сообщения приходят, пока приложение открыто.' }));
  }
  if (isIOS && !standalone) {
    return h('div', { class: 'push-help' },
      h('b', { text: 'Чтобы получать уведомления на iPhone:' }),
      h('ol', {},
        h('li', { text: 'Откройте мессенджер именно в Safari (не в Telegram и не в Chrome).' }),
        h('li', { text: 'Нажмите «Поделиться» (квадрат со стрелкой) → «На экран „Домой“».' }),
        h('li', { text: 'Если есть переключатель «Открыть как веб-приложение» — включите его.' }),
        h('li', { text: 'Запустите мессенджер с иконки на экране и включите уведомления здесь.' })));
  }
  const status = h('small', { class: 'push-status' });
  (async () => {
    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window)) return status.textContent = 'Браузер не поддерживает push';
      const reg = swReg || await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      status.textContent = sub && Notification.permission === 'granted' ? '✓ Подписка на этом устройстве активна' : 'На этом устройстве выключены';
    } catch { status.textContent = ''; }
  })();
  const test = h('button', { class: 'btn', text: 'Проверить', onclick: async () => {
    try {
      if (Notification.permission !== 'granted') return say(msg, 'Сначала включите уведомления');
      const reg = swReg || await navigator.serviceWorker.ready;
      await reg.showNotification('Мессенджер', { body: 'Уведомления работают ✓', icon: 'icon-192.png', tag: 'test' });
      say(msg, 'Отправил проверочное уведомление', 'ok');
    } catch (e) { say(msg, 'Не получилось показать уведомление: ' + (e.message || e)); }
  } });
  return h('div', { style: { display: 'grid', gap: '8px' } },
    row('Push-уведомления', 'Приходят, даже когда приложение закрыто', pushToggle),
    h('div', { class: 'inline push-test' }, status, test));
}

async function setupPush(enable) {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    throw new Error(isIOS
      ? 'На iPhone сначала установите приложение: «Поделиться» → «На экран Домой», и откройте его с иконки'
      : 'Этот браузер не поддерживает push-уведомления');
  }
  if (enable) {
    // На iPhone запрос разрешения должен идти сразу после нажатия — без ожиданий перед ним
    const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    if (perm !== 'granted') throw new Error(isIOS
      ? 'Разрешите уведомления: Настройки iPhone → Уведомления → Мессенджер'
      : 'Разрешите уведомления в настройках браузера');
    const reg = swReg || await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription())
      || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: E2E.b64urlToBytes(VAPID_PUBLIC_KEY) });
    const j = sub.toJSON();
    const { error } = await sb.rpc('save_push_subscription', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth });
    if (error) throw error;
  } else {
    const reg = swReg || await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      await sb.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
      await sub.unsubscribe();
    }
  }
}

/* =====================================================================
   Новая группа
   ===================================================================== */
async function missingNicks(nicks) {
  if (!nicks.length) return [];
  const { data } = await sb.from('profiles').select('username').in('username', nicks);
  const found = new Set((data || []).map((p) => p.username));
  return nicks.filter((n) => !found.has(n));
}

$('newGroupBtn').onclick = () => {
  const title = h('input', { placeholder: 'Например, «Друзья»', maxLength: 60 });
  const nicks = h('input', { placeholder: 'anya max_dev', autocapitalize: 'off', spellcheck: 'false' });
  const msg = note();
  const create = h('button', { class: 'btn btn-primary btn-block', text: 'Создать группу' });
  openModal({ title: 'Новая группа' },
    h('label', { class: 'field' }, h('span', { text: 'Название' }), title),
    h('label', { class: 'field' }, h('span', { text: 'Ники участников через пробел' }), nicks),
    create, msg);
  title.focus();
  create.onclick = async () => {
    if (!title.value.trim()) return say(msg, 'Придумайте название группы');
    create.disabled = true;
    const list = parseNicks(nicks.value);
    const missing = await missingNicks(list);
    const { data, error } = await sb.rpc('create_group', { group_title: title.value.trim(), usernames: list });
    create.disabled = false;
    if (error) return say(msg, humanError(error));
    closeModal();
    await loadChats();
    await openChat(data);
    if (missing.length) toast('Не нашли: ' + missing.map((n) => '@' + n).join(', '));
  };
};

/* =====================================================================
   Действия: архив, блокировка, удаление
   ===================================================================== */
async function setArchived(chatId, value) {
  const c = state.chats.get(chatId);
  const { error } = await sb.from('conversation_members').update({ archived: value })
    .eq('conversation_id', chatId).eq('user_id', state.me.id);
  if (error) throw error;
  if (c) c.archived = value;
  if (value && state.activeId === chatId) closeChat();
  renderChats();
}

async function setBlocked(userId, value) {
  const r = value
    ? await sb.from('blocks').insert({ blocker: state.me.id, blocked: userId })
    : await sb.from('blocks').delete().eq('blocker', state.me.id).eq('blocked', userId);
  if (r.error && !/duplicate/i.test(r.error.message)) throw r.error;
  value ? state.blocked.add(userId) : state.blocked.delete(userId);
  renderChats();
  if (state.activeId) { renderComposer(); renderMessages(); }
}

function closeChat() {
  state.activeId = null;
  document.body.classList.remove('in-chat');
  showPlaceholder();
}

function forgetChat(chatId) {
  state.chats.delete(chatId); state.history.delete(chatId);
  for (const k of [...keys.chat.keys()]) if (k.startsWith(chatId + ':')) keys.chat.delete(k);
  if (state.activeId === chatId) closeChat();
  renderChats();
}

/** Кнопка-действие для окна: подпись, иконка, обработчик, сообщение об ошибке в msg */
const actionBtn = (label, ic, msg, fn, cls = '') => h('button', { class: 'btn btn-block ' + cls, onclick: async () => {
  try { await fn(); } catch (err) { say(msg, humanError(err)); }
} }, icon(ic), label);

/* =====================================================================
   О чате
   ===================================================================== */
async function openChatInfo(id) {
  const c = state.chats.get(id);
  if (!c) return;
  if (isSaved(c)) {
    openModal({ title: 'Избранное' },
      h('div', { class: 'profile-head' }, savedAvatar('lg')),
      h('p', { text: 'Чат только для вас: заметки, ссылки, фото. Сохранить сюда чужое сообщение — долгое нажатие на него → «В избранное». Всё зашифровано, как и остальные чаты.' }));
    return;
  }
  if (!c.is_group) {
    const other = otherOf(c);
    await Promise.all([loadPubKeys([other], true), refreshPerson(other)]);
    const theirs = keys.pub.get(other);
    const codeBox = theirs?.fp
      ? h('div', { class: 'safety' }, ...(await E2E.safetyCode(keys.fp, theirs.fp)).map((g) => h('span', { text: g })))
      : h('p', { text: 'Собеседник ещё не включил шифрование — попросите его открыть новую версию приложения.' });
    const msg = note();
    const blocked = state.blocked.has(other);
    openModal({ title: 'Профиль' },
      h('div', { class: 'profile-head' }, zoomAvatar(userAvatar(other, 'lg'), other),
        h('div', { class: 'profile-name', text: nameOf(other) }), h('div', { class: 'name-line' }, roleBadge(other)), h('div', { class: 'profile-nick', text: nickOf(other) })),
      gifts.off ? null : h('button', { class: 'btn btn-gift btn-block', type: 'button', onclick: () => giftDialog(state.people.get(other)?.username) }, icon('gift'), 'Подарить подарок'),
      giftsShelf(other, false),
      section('Код безопасности', codeBox,
        h('p', { text: 'Сравните с кодом на телефоне друга — при встрече или по звонку. Совпадает — значит, переписку никто не подменяет.' })),
      msg,
      actionBtn(c.archived ? 'Вернуть из архива' : 'В архив', 'archive', msg, async () => { await setArchived(id, !c.archived); closeModal(); }),
      actionBtn(blocked ? 'Разблокировать' : 'Заблокировать', 'block', msg, async () => {
        if (!blocked && !confirm(`Заблокировать ${nameOf(other)}? Он не сможет вам писать и добавлять вас в группы.`)) return;
        await setBlocked(other, !blocked); openChatInfo(id);
      }),
      actionBtn('Удалить чат', 'trash', msg, async () => {
        if (!confirm(`Удалить чат с ${nameOf(other)}? Переписка удалится у вас обоих.`)) return;
        const { error } = await sb.rpc('delete_dm', { conv: id });
        if (error) throw error;
        closeModal(); forgetChat(id);
      }, 'btn-danger'));
    return;
  }

  await loadPubKeys(c.member_ids || []);
  const title = h('input', { value: c.title || '', maxLength: 60 });
  const add = h('input', { placeholder: 'Ник', autocapitalize: 'off', spellcheck: 'false' });
  const msg = note();
  const members = (c.member_ids || []).map((uid) => h('div', { class: 'member clickable', title: 'Открыть профиль', onclick: () => openUserProfile(uid, id) }, userAvatar(uid, 'xs'),
    h('div', { class: 'row-text' },
      h('b', {}, nickLine(uid, nameOf(uid) + (uid === state.me.id ? ' (вы)' : ''), roleBadge(uid, true))),
      h('small', { text: nickOf(uid) + (keys.pub.get(uid)?.fp ? '' : ' · ещё не включил шифрование') }))));

  const officialRow = roleOf(state.me.id) === 'creator'
    ? section('Команда', h('div', { class: 'row' },
        h('div', { class: 'row-text' }, h('b', { text: 'Официальный чат' }), h('small', { text: 'Галочка, закреплён сверху, писать может только команда' })),
        toggle(!!c.is_official, async (e) => {
          const { error } = await sb.rpc('set_official', { conv: id, value: e.target.checked });
          if (error) { e.target.checked = !e.target.checked; return say(msg, humanError(error)); }
          c.is_official = e.target.checked;
          renderChats(); renderHeader(); renderComposer();
        })))
    : null;

  openModal({ title: c.is_official ? 'Официальный чат' : 'Группа' },
    h('div', { class: 'profile-head' }, chatAvatar(c, 'lg')),
    officialRow,
    section('Название', h('div', { class: 'inline' }, title, h('button', { class: 'btn', text: 'Сохранить', onclick: async () => {
      const { error } = await sb.rpc('rename_group', { conv: id, new_title: title.value });
      if (error) return say(msg, humanError(error));
      await loadChats(); renderHeader(); say(msg, 'Название сохранено', 'ok');
    } }))),
    section(`Участники · ${members.length}`, ...members,
      h('div', { class: 'inline' }, add, h('button', { class: 'btn', title: 'Добавить', onclick: async () => {
        const list = parseNicks(add.value);
        if (!list.length) return;
        const missing = await missingNicks(list);
        const { error } = await sb.rpc('add_group_members', { conv: id, usernames: list });
        if (error) return say(msg, humanError(error));
        await loadChats(); renderHeader();
        await shareChatKey(id).catch(() => {});
        await openChatInfo(id);
        if (missing.length) toast('Не нашли: ' + missing.map((n) => '@' + n).join(', '));
      } }, icon('plus')))),
    msg,
    actionBtn(c.archived ? 'Вернуть из архива' : 'В архив', 'archive', msg, async () => { await setArchived(id, !c.archived); closeModal(); }),
    actionBtn('Выйти из группы', 'trash', msg, async () => {
      if (!confirm(`Выйти из группы «${c.title || ''}»?`)) return;
      const { error } = await sb.from('conversation_members').delete().eq('conversation_id', id).eq('user_id', state.me.id);
      if (error) throw error;
      closeModal(); forgetChat(id);
    }, 'btn-danger'));
}

/* =====================================================================
   Настройки
   ===================================================================== */
$('settingsBtn').onclick = () => openSettings();
$('meBtn').onclick = () => openProfile();

/* =====================================================================
   Настройки (страница-меню → разделы) и отдельно «Профиль»
   ===================================================================== */
const setRow = (ico, title, sub, fn, extra = null, tone = '') => h('button', { class: 'set-row', type: 'button', onclick: fn, dataset: { tone } },
  h('span', { class: 'set-ico' }, icon(ico)),
  h('span', { class: 'row-text' }, h('b', { text: title }), sub ? h('small', { text: sub }) : null),
  extra, h('span', { class: 'set-arrow' }, icon('back')));
const setGroup = (title, ...rows) => {
  const list = rows.filter(Boolean);
  return list.length ? h('div', { class: 'set-group' }, title ? h('div', { class: 'section-title', text: title }) : null, h('div', { class: 'set-list' }, ...list)) : null;
};

/* Owner Shield, phase 1: native Supabase Auth MFA enrollment. No custom OTP secrets or persistence. */
async function openOwnerShield() {
  const uid = state.me?.id;
  if (!uid) return;
  const status = h('div', { class: 'shield-status', text: 'Проверяем состояние…', 'aria-live': 'polite' });
  const actions = h('div', { class: 'shield-form' });
  openModal({ title: 'Owner Shield', overlay: true },
    mfaHero('Безопасность аккаунта', 'Двухфакторный вход через Supabase Auth.'),
    status, actions,
    h('p', { class: 'muted', text: 'Сохраните резервную копию аутентификатора в защищённом месте. Не отправляйте QR, секрет или коды другим людям. После настройки другие сессии могут завершиться.' }),
    h('p', { class: 'muted', text: 'Этап 1: настройка TOTP и проверка входа. Обязательная серверная защита административных запросов будет включена отдельно после проверки восстановления.' }));
  try {
    const { data, error } = await sb.auth.mfa.listFactors();
    if (error || !data) throw new Error('MFA unavailable');
    if (!status.isConnected || state.me?.id !== uid) return;
    const verified = (data.totp || []).filter(f => f.status === 'verified');
    status.dataset.enabled = verified.length ? 'yes' : 'no';
    status.textContent = verified.length ? 'TOTP настроен · устройств: ' + verified.length : 'TOTP ещё не настроен';
    const list = verified.map((f, i) => h('div', { class: 'shield-device' }, icon('shield'), h('span', { text: f.friendly_name || 'Аутентификатор ' + (i + 1) })));
    actions.replaceChildren(...list, h('button', { class: 'btn btn-primary btn-block', text: verified.length ? 'Добавить резервный аутентификатор' : 'Настроить двухфакторный вход', onclick: enrollOwnerShield }));
  } catch { if (status.isConnected) status.textContent = 'Не удалось проверить состояние TOTP. Закройте окно и повторите попытку.'; }
}
async function enrollOwnerShield() {
  const uid = state.me?.id;
  if (!uid) return;
  const msg = note(), code = mfaInput(), secret = h('code', { class: 'shield-secret' });
  const qr = h('img', { class: 'shield-qr', alt: 'QR для приложения-аутентификатора' });
  let factorId = null, confirmed = false;
  const verify = h('button', { class: 'btn btn-primary btn-block', disabled: true, text: 'Подтвердить настройку', onclick: async () => {
    if (!factorId || !/^\d{6}$/.test(code.value)) return say(msg, 'Введите 6 цифр');
    const value = code.value; code.value = '';
    try {
      const { error } = await sb.auth.mfa.challengeAndVerify({ factorId, code: value });
      if (error) return say(msg, 'Код не принят. Проверьте время на телефоне и попробуйте новый код.');
      confirmed = true;
      qr.removeAttribute('src'); secret.textContent = '';
      await openOwnerShield();
    } catch { say(msg, 'Не удалось подтвердить настройку.'); }
  } });
  const cancel = h('button', { class: 'btn btn-block', disabled: true, text: 'Отменить настройку', onclick: async () => {
    if (factorId && !confirmed) {
      // Only remove this newly created, unverified factor. Never remove an existing factor.
      const { data, error } = await sb.auth.mfa.listFactors();
      if (error) return say(msg, 'Не удалось проверить фактор. Повторите попытку.');
      if ((data?.all || []).some(f => f.id === factorId && f.status === 'unverified')) {
        const { error: removeError } = await sb.auth.mfa.unenroll({ factorId });
        if (removeError) return say(msg, 'Не удалось отменить настройку. Повторите попытку.');
      }
    }
    await openOwnerShield();
  } });
  openModal({ title: 'Настройка TOTP', locked: true, onClose: () => {
    qr.removeAttribute('src'); secret.textContent = ''; code.value = '';
  } }, mfaHero('Добавьте аутентификатор', 'Отсканируйте QR в приложении или введите секрет вручную.'),
    h('div', { class: 'shield-enroll' }, qr, secret), code, verify, cancel, msg);
  code.onkeydown = (e) => { if (e.key === 'Enter') verify.click(); };
  try {
    const { data, error } = await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'DeLtA ' + new Date().toISOString().slice(0, 19) + ' ' + uuid().slice(0, 8) });
    if (error || !data?.id || !data.totp) throw new Error('Enrollment unavailable');
    if (!qr.isConnected || state.me?.id !== uid) return;
    factorId = data.id;
    // Render as an image, never inject the returned SVG as executable markup.
    const raw = data.totp.qr_code || '';
    if (raw.startsWith('data:image/svg+xml')) qr.src = raw;
    else if (raw.startsWith('<svg')) qr.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(raw);
    else qr.hidden = true;
    secret.textContent = data.totp.secret || '';
    verify.disabled = false; code.focus();
  } catch { say(msg, 'Не удалось создать фактор. Проверьте доступность MFA в Supabase.'); }
  finally { cancel.disabled = false; }
}

function openSettings(sub = null) {
  if (!state.me) return;
  if (page.tab !== 'settings') { showTab('settings'); if (!sub) return; }
  if (sub) return settingsSub(sub);
  const me = state.me.id, p = state.people.get(me), lvl = modLevel(), kind = perkOf(me);
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  openModal({ title: 'Настройки' },
    h('button', { class: 'set-me', type: 'button', onclick: () => goTab('profile') },
      userAvatar(me, 'md'),
      h('span', { class: 'row-text' }, h('b', {}, nickLine(me, nameOf(me), roleBadge(me, true, 2))), h('small', { text: '@' + p.username })),
      h('span', { class: 'set-me-edit', title: 'Профиль' }, icon('edit'), h('span', { class: 'set-me-edit-t', text: 'Профиль' }))),
    setGroup('Плюшки',
      setRow('premium', 'Премиум', isPremium() ? 'Включён — спасибо за поддержку' : 'Темы, цветной ник, файлы до 25 МБ', () => settingsSub('premium'), null, 'gold'),
      setRow('star', 'Партнёрство и Плюс', kind === 'partner' ? 'Вы партнёр сети ' + ({ gold: '· золото', silver: '· серебро' }[tierOf(me)] || '') : kind === 'plus' ? 'У вас Плюс' : 'Бесплатно: держите узел — получайте Плюс', () => settingsSub('perks'), null, 'violet'),
      setRow('relay', 'Помочь со звонками', 'Свой TURN — значок «Связь»', () => openCallsHelp(), null, 'green'),
      state.settings?.donate_url ? setRow('heart', 'Поддержать проект', 'Донат на сервер и развитие', () => settingsSub('donate'), null, 'pink') : null),
    setGroup('Приложение',
      setRow('palette', 'Оформление', 'Тема, светлая или тёмная, акцент', () => goTab('themes'), null, 'blue'),
      setRow('bell', 'Уведомления и звук', prefs.notify ? 'Push включены' : 'Push выключены', () => settingsSub('notify'), null, 'red'),
      setRow('lock', 'Конфиденциальность', 'Время визита, заблокированные', () => settingsSub('privacy'), null, 'gray'),
      setRow('shield', 'Шифрование', 'Секретный код и ключ устройства', () => settingsSub('crypto'), null, 'teal'),
      setRow('screen', 'Сеть партнёров', 'Узлы, где лежат зашифрованные файлы', () => settingsSub('network'), null, 'orange'),
      setRow('edit', 'Как оформлять текст', 'Жирный, спойлер, код, цитата', () => settingsSub('md'), null, 'gray'),
      setRow('download', 'Приложение на телефон', standalone ? 'Установлено' : 'Как установить', () => settingsSub('app'), null, 'blue')),
    lvl ? setGroup('Управление',
      setRow('shield', lvl === 3 ? 'Админка' : 'Модерация', lvl === 3 ? 'Заявки, люди, события, статистика' : 'Люди и баны', () => goTab('admin'), null, 'violet'),
      roleOf(me) === 'creator' ? setRow('users', 'Команда', 'Тестеры', () => settingsSub('team'), null, 'teal') : null) : null,
    setGroup('Аккаунт',
      setRow('users', 'Аккаунт', state.me.email || '', () => settingsSub('account'), null, 'gray'),
      setRow('shield', 'Owner Shield', 'Двухфакторный вход · TOTP', openOwnerShield, null, 'violet')),
    h('button', { class: 'btn btn-danger btn-block', type: 'button', text: 'Выйти из аккаунта', onclick: signOut }));
}
function settingsSub(sub) {
  const me = state.me.id, msg = note();
  setTimeout(() => { if (page.tab === 'settings') { page.sub = sub; saveNav(); } }, 0);
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const show = (title, ...body) => openModal({ title }, ...body, msg);
  if (sub === 'premium') return show('Премиум', premiumSection(msg));
  if (sub === 'perks') return show('Партнёрство и Плюс', perksSection(msg));
  if (sub === 'donate') return show('Поддержать проект', donateSection(msg));
  if (sub === 'notify') {
    const pushOn = prefs.notify && 'Notification' in window && Notification.permission === 'granted';
    const pushToggle = toggle(pushOn, async (e) => {
      const want = e.target.checked;
      try {
        await setupPush(want);
        prefs.notify = want; savePrefs();
        say(msg, want ? 'Push-уведомления включены' : 'Push-уведомления выключены', 'ok');
      } catch (err) { e.target.checked = !want; say(msg, humanError(err)); }
    });
    return show('Уведомления и звук', section('Уведомления',
      pushBlock(standalone, pushToggle, msg),
      h('div', { class: 'row' }, h('div', { class: 'row-text' }, h('b', { text: 'Звук' }), h('small', { text: 'Когда приложение открыто' })),
        toggle(prefs.sound, (e) => { prefs.sound = e.target.checked; savePrefs(); if (prefs.sound) ding(); }))));
  }
  if (sub === 'privacy') {
    const blockedList = h('div', { style: { display: 'grid', gap: '10px' } }, h('p', { class: 'muted', text: 'Загружаю…' }));
    (async () => {
      await loadPeople([...state.blocked]);
      blockedList.replaceChildren(...(state.blocked.size ? [...state.blocked].map((uid) => h('div', { class: 'member' },
        userAvatar(uid, 'xs'),
        h('div', { class: 'row-text', style: { flex: '1' } }, h('b', { text: nameOf(uid) }), h('small', { text: nickOf(uid) })),
        h('button', { class: 'btn', text: 'Разблокировать', onclick: async () => {
          try { await setBlocked(uid, false); settingsSub('privacy'); } catch (err) { say(msg, humanError(err)); }
        } }))) : [h('p', { class: 'muted', text: 'Никого нет.' })]));
    })();
    return show('Конфиденциальность', privacySection(msg), section('Заблокированные', blockedList));
  }
  if (sub === 'crypto') {
    const oldCode = h('input', { type: 'password', placeholder: 'Текущий код', autocomplete: 'off' });
    const newCode = h('input', { type: 'password', placeholder: 'Новый код', autocomplete: 'new-password' });
    const codeBtn = h('button', { class: 'btn', text: 'Сменить' });
    codeBtn.onclick = async () => {
      if (newCode.value.length < 8) return say(msg, 'Новый код должен быть от 8 символов');
      codeBtn.disabled = true;
      say(msg, 'Проверяю код…', 'ok');
      try {
        const { data: b, error } = await sb.from('key_backups').select('backup').eq('user_id', me).single();
        if (error) throw error;
        let jwk;
        try { jwk = await E2E.openBackup(b.backup, oldCode.value); } catch { throw new Error('Текущий код неверный'); }
        const backup = await E2E.sealBackup(jwk, newCode.value);
        const r = await sb.from('key_backups').update({ backup, updated_at: new Date().toISOString() }).eq('user_id', me);
        if (r.error) throw r.error;
        oldCode.value = ''; newCode.value = '';
        say(msg, 'Секретный код изменён', 'ok');
      } catch (err) { say(msg, humanError(err)); }
      codeBtn.disabled = false;
    };
    return show('Шифрование', section('Ключ этого устройства',
      h('span', { class: 'fp', text: (keys.fp || '').slice(0, 24).replace(/(.{4})/g, '$1 ').trim() }),
      h('small', { class: 'muted', text: 'Сравните с кодом в профиле у друга — если совпадает, вас никто не подслушивает.' })),
    section('Секретный код', h('small', { class: 'muted', text: 'Нужен для входа с нового устройства.' }), oldCode, h('div', { class: 'inline' }, newCode, codeBtn)));
  }
  if (sub === 'network') return show('Сеть партнёров', networkSection(msg));
  if (sub === 'md') return show('Как оформлять текст', section('', h('div', { class: 'md-help' }, ...[
    ['**жирный**'], ['*курсив*'], ['__подчёркнутый__'], ['~~зачёркнутый~~'], ['||спойлер||'], ['`код`'],
    ['> цитата'], ['- список'], ['[ссылка](https://example.com)'],
  ].map(([src]) => h('div', { class: 'md-help-row' }, h('code', { text: src }), h('div', { class: 'md' }, renderMarkdown(src))))),
  isDesktop() ? h('p', { class: 'muted', text: 'Горячие клавиши: Ctrl+B, Ctrl+I, Ctrl+U, Ctrl+E (код), Ctrl+Shift+X (зачеркнуть), Ctrl+Shift+P (спойлер).' }) : null));
  if (sub === 'app') {
    let appBlock;
    if (standalone) appBlock = h('p', { text: 'Приложение установлено.' });
    else if (installPrompt) appBlock = h('button', { class: 'btn btn-primary btn-block', text: 'Установить приложение', onclick: async () => {
      installPrompt.prompt(); await installPrompt.userChoice; installPrompt = null; settingsSub('app');
    } });
    else if (isIOS) appBlock = h('p', { text: 'На iPhone: «Поделиться» → «На экран Домой». Push-уведомления на iPhone работают только в установленном приложении.' });
    else appBlock = h('p', { text: 'В Chrome или Edge: значок установки справа в адресной строке. На Android: меню ⋮ → «Установить приложение».' });
    return show('Приложение на телефон', section('', appBlock));
  }
  if (sub === 'team') return show('Команда', teamSection(msg));
  if (sub === 'account') {
    const pass = h('input', { type: 'password', placeholder: 'Новый пароль', autocomplete: 'new-password' });
    const p = state.people.get(me);
    return show('Аккаунт',
      section('Почта', h('b', { text: state.me.email || '' })),
      section('Пароль', h('div', { class: 'inline' }, pass, h('button', { class: 'btn', text: 'Сменить', onclick: async () => {
        if (pass.value.length < 6) return say(msg, 'Пароль должен быть от 6 символов');
        const { error } = await sb.auth.updateUser({ password: pass.value });
        if (error) return say(msg, humanError(error));
        pass.value = '';
        say(msg, 'Пароль изменён', 'ok');
      } }))),
      h('button', { class: 'btn btn-danger btn-block', text: 'Выйти из аккаунта', onclick: signOut }),
      h('button', { class: 'btn btn-danger btn-block', text: 'Удалить аккаунт', onclick: () => deleteAccountDialog(p.username) }));
  }
}
function teamSection(msg) {
  const teamList = h('div', { style: { display: 'grid', gap: '10px' } });
  const nick = h('input', { placeholder: 'Ник тестера', autocapitalize: 'off', spellcheck: 'false' });
  const drawTeam = async () => {
    const { data } = await sb.from('profiles').select('id, username, display_name, avatar_hue, role').in('role', ['creator', 'tester']);
    for (const pp of data || []) state.people.set(pp.id, { ...state.people.get(pp.id), ...pp });
    teamList.replaceChildren(...(data || []).map((pp) => h('div', { class: 'member' },
      userAvatar(pp.id, 'xs'),
      h('div', { class: 'row-text', style: { flex: '1' } }, h('b', {}, nameLine(nameOf(pp.id), roleBadge(pp.id, true))), h('small', { text: nickOf(pp.id) })),
      pp.role === 'tester' ? h('button', { class: 'btn', text: 'Убрать', onclick: async () => {
        const { error } = await sb.rpc('set_role', { p_username: pp.username, p_role: null });
        if (error) return say(msg, humanError(error));
        state.people.get(pp.id).role = null; drawTeam(); renderMe(); renderChats();
      } }) : null)));
  };
  drawTeam();
  return section('Команда', teamList, h('div', { class: 'inline' }, nick, h('button', { class: 'btn', text: 'Сделать тестером', onclick: async () => {
    const u = nick.value.trim().replace(/^@/, '').toLowerCase();
    if (!u) return;
    const { error } = await sb.rpc('set_role', { p_username: u, p_role: 'tester' });
    if (error) return say(msg, /not found/i.test(error.message) ? `Не нашли @${u}` : humanError(error));
    nick.value = '';
    for (const pp of state.people.values()) if (pp.username === u) pp.role = 'tester';
    say(msg, `@${u} теперь тестер`, 'ok');
    drawTeam(); renderChats();
  } })),
  h('p', { text: 'Тестеры получают значок и могут писать в официальные чаты.' }));
}
/** «Профиль» — отдельная страница: фото, имя, ник, цвет, рамка, цвет ника, какие значки видны */
function openProfile() {
  if (!state.me) return;
  if (page.tab !== 'profile') return showTab('profile');
  const me = state.me.id, p = state.people.get(me), msg = note();
  let hue = p.avatar_hue ?? hueOf(p.username);
  const avatarSlot = h('span', { class: 'profile-avatar' });
  const name = h('input', { value: p.display_name || '', maxLength: 40, placeholder: 'Имя, которое видят друзья' });
  const drawAvatar = () => avatarSlot.replaceChildren(zoomAvatar(avatar(name.value.trim() || p.username, hue, 'lg', null, frameOf(me) ? 'frame frame-' + frameOf(me) : '', photoOf(me)), me));
  const swatches = h('div', { class: 'swatches' });
  const drawSwatches = () => swatches.replaceChildren(...HUES.map((hh) => h('button', {
    class: 'swatch' + (hh === hue ? ' on' : ''), vars: { '--h': hh }, title: 'Цвет', type: 'button',
    onclick: () => { hue = hh; drawSwatches(); drawAvatar(); },
  })));
  const heroName = h('div', { class: 'profile-name', text: nameOf(me) });
  name.oninput = () => { drawAvatar(); heroName.textContent = name.value.trim() || p.username; };
  state.redrawProfileAvatar = drawAvatar;
  drawAvatar(); drawSwatches();
  const save = h('button', { class: 'btn btn-primary btn-block', type: 'button', text: 'Сохранить', onclick: async () => {
    const display_name = name.value.trim() || null;
    const { error } = await sb.from('profiles').update({ display_name, avatar_hue: hue }).eq('id', me);
    if (error) return say(msg, humanError(error));
    Object.assign(state.people.get(me), { display_name, avatar_hue: hue });
    heroName.textContent = nameOf(me);
    delete page.mem.settings;                              // в шапке настроек — новое имя
    renderMe(); renderChats();
    if (state.activeId) { renderHeader(); renderMessages({ keepScroll: true }); }
    say(msg, 'Профиль сохранён', 'ok'); toast('Профиль сохранён');
  } });
  openModal({ title: 'Профиль' },
    h('div', { class: 'profile-head profile-hero' }, avatarSlot,
      heroName,
      h('div', { class: 'name-line' }, roleBadge(me)), h('div', { class: 'profile-nick', text: '@' + p.username })),
    section('Фото', photoControls(msg, drawAvatar) || h('small', { class: 'muted', text: 'Фото заработает после обновления сервера' })),
    section('Имя и ник', name, nickRow(msg)),
    section('Цвет аватарки', h('small', { class: 'muted', text: 'Виден, когда нет фото' }), swatches),
    save, msg,
    framesSection(msg, drawAvatar),
    nickColorSection(msg),
    badgeVisibilitySection(msg),
    giftsShelf(me, true));
}
/** Рамка аватарки (Плюс; Огонь и Призма — Премиум) */
function framesSection(msg, redraw) {
  const me = state.me.id;
  if (!perkOf(me)) return section('Рамка аватарки', h('small', { class: 'muted', text: 'Рамки — с Плюсом или Премиумом.' }));
  const frames = h('div', { class: 'frames' });
  const draw = () => frames.replaceChildren(...[...FRAMES, ...(isPremium() ? PREMIUM_FRAMES : [])].map(([f, label]) => h('button', {
    class: 'frame-pick' + ((state.people.get(me)?.frame || null) === f ? ' on' : ''), title: label, type: 'button',
    onclick: async () => {
      const { error } = await sb.from('profiles').update({ frame: f }).eq('id', me);
      if (error) return say(msg, humanError(error));
      state.people.get(me).frame = f;
      draw(); renderMe(); renderChats(); redraw?.();
      if (state.activeId) { renderHeader(); renderMessages({ keepScroll: true }); }
      say(msg, f ? 'Рамка «' + label + '» включена' : 'Рамка убрана', 'ok');
    },
  }, avatar(nameOf(me), hueOfUser(me), 'xs', null, f ? 'frame frame-' + f : '', photoOf(me)), h('small', { text: label }))));
  draw();
  return section('Рамка аватарки', h('small', { class: 'muted', text: 'Видна всем, пока у вас есть Плюс' }), frames);
}
/** Цвет ника — только с Премиумом */
function nickColorSection(msg) {
  const me = state.me.id;
  if (!isPremium()) return null;
  const colors = h('div', { class: 'nick-colors' });
  const draw = () => colors.replaceChildren(...NICK_COLORS.map(([c, label]) => h('button', {
    type: 'button', class: 'nick-pick' + ((nickColorOf(me) || null) === c ? ' on' : ''),
    onclick: async () => {
      const { error } = await sb.rpc('set_nick_color', { p_color: c });
      if (error) return say(msg, humanError(error));
      state.premium.set(me, c); draw(); renderMe(); renderChats();
      if (state.activeId) { renderHeader(); renderMessages({ keepScroll: true }); }
    },
  }, h('span', { class: c ? 'nick-c nick-' + c : '', text: label }))));
  draw();
  return section('Цвет ника', h('small', { class: 'muted', text: 'Так ваше имя видят все' }), colors);
}

/* =====================================================================
   Сеть партнёров
   ===================================================================== */
/* =====================================================================
   Награды партнёрам: «Партнёр» и «Плюс»
   ===================================================================== */
const FRAMES = [[null, 'Нет'], ['gold', 'Золото'], ['aurora', 'Сияние'], ['neon', 'Неон'], ['dots', 'Точки']];
const PREMIUM_FRAMES = [['fire', 'Огонь'], ['prism', 'Призма']];
const PERKS = [
  'Значок у ника — его видят все',
  'Фото в высоком качестве и альбомы до 10 фото',
  'До 100 групп и до 500 человек в группе',
  'Свой цвет акцента, темы «Бумага» и «Неон», рамки аватарки',
];

function perksSection(msg) {
  const me = state.me.id;
  const kind = perkOf(me);
  const body = h('div', { style: { display: 'grid', gap: '12px' } });

  const tier = tierOf(me);
  const status = kind === 'partner'
    ? h('div', { class: 'perk-card on' }, h('b', {}, 'Вы партнёр сети ', badgeEl(tier)), h('small', { text: 'Ваш узел в сети — все награды включены. Спасибо!' }))
    : kind === 'plus'
      ? h('div', { class: 'perk-card on' }, h('b', { text: 'У вас Плюс' }), h('small', { text: state.perks.get(me) ? 'Подарок от партнёра. Действует, пока его узел в сети.' : 'Входит в ваш Премиум.' }))
      : h('div', { class: 'perk-card' }, h('b', { text: 'Обычный аккаунт' }),
        h('small', { text: 'Всё общение бесплатно и без ограничений. Партнёры сети получают сверху:' }));
  const list = h('ul', { class: 'perk-list' }, ...PERKS.map((t) => h('li', { class: kind ? 'on' : '' }, kind ? '✓ ' : '· ', t)));
  body.append(status, list);

  if (!kind) {
    body.append(
      h('button', { class: 'btn btn-primary btn-block', onclick: partnerDialog }, 'Стать партнёром — это бесплатно'),
      h('p', { class: 'muted', text: 'Или попросите друга-партнёра подарить вам Плюс.' }));
  } else {
    body.append(h('div', { class: 'inline' },
      h('button', { class: 'btn', type: 'button', text: 'Рамка аватарки', onclick: () => goTab('profile') }),
      h('button', { class: 'btn', type: 'button', text: 'Темы и акцент', onclick: () => goTab('themes') })));
  }

  body.append(tierLadder(msg));
  if (kind === 'partner') body.append(giftsBlock(msg));
  body.append(topBlock());
  return section('Партнёрство', body);
}

/* ---------- Уровни партнёра и TURN для звонков ---------- */
const TURN_STATE = { active: 'работает', failing: 'не отвечает', pending: 'проверяется', disabled: 'отключён создателем' };
function tierLadder(msg) {
  const me = state.me.id;
  const wrap = h('div', { class: 'tier-ladder' });
  const draw = async () => {
    const { data: ps } = await sb.from('partner_state').select('active, turn_active, silver_since, tier').eq('user_id', me).maybeSingle();
    const node = ps ? !!ps.active : perkOf(me) === 'partner';   // до update-14 колонок нет — берём из значков
    const turn = !!ps?.turn_active || badgesOf(me).get('relay') === false;   // «Связь» заработана, а не выдана
    const days = ps?.silver_since ? Math.floor((Date.now() - ts(ps.silver_since)) / 86400000) : 0;
    const step = (kind, done, title, sub, extra) => h('div', { class: 'tier-step' + (done ? ' done' : '') },
      badgeEl(kind, true), h('div', { class: 'row-text' }, h('b', { text: title }), h('small', { text: sub })),
      h('span', { class: 'tier-mark', text: done ? '✓' : '' }), extra || null);
    const goldPct = Math.min(100, Math.round((days / 30) * 100));
    wrap.replaceChildren(
      h('b', { text: 'Уровни партнёра' }),
      step('bronze', node, 'Бронза', node ? 'Ваш узел в сети' : 'Подключите узел сети'),
      step('silver', node && turn, 'Серебро', turn ? (node ? 'Узел и «Связь» работают' : '«Связь» есть — нужен ещё узел') : 'Узел + значок «Связь» (свой TURN)',
        turn ? null : h('button', { class: 'btn', type: 'button', text: 'Помочь со звонками', onclick: () => openCallsHelp() })),
      step('gold', ps?.tier === 'gold', 'Золото',
        ps?.tier === 'gold' ? 'Серебро больше 30 дней — вы опора сети' : node && turn ? `Серебро ${days} из 30 дней` : 'Серебро 30 дней подряд',
        node && turn && ps?.tier !== 'gold' ? h('div', { class: 'tier-progress' }, h('span', { style: { width: goldPct + '%' } })) : null));
  };
  draw();
  return wrap;
}

function turnBlock(list, msg, redraw) {
  const urls = h('input', { placeholder: 'turn:relay1.expressturn.com:3478', autocapitalize: 'off', spellcheck: 'false' });
  const user = h('input', { placeholder: 'Логин (Username)', autocapitalize: 'off', spellcheck: 'false', autocomplete: 'off' });
  const pass = h('input', { placeholder: 'Пароль (Password)', type: 'password', autocomplete: 'new-password' });
  const add = h('button', { class: 'btn btn-primary', type: 'button', text: 'Добавить и проверить' });
  const rows = list.map((t) => h('div', { class: 'turn-row' },
    h('div', { class: 'row-text' }, h('b', { text: t.urls[0].replace(/^turns?:/, '').replace(/\?transport=.*$/, '') + (t.urls.length > 1 ? ` +${t.urls.length - 1}` : '') }),
      h('small', { text: t.status === 'active' && t.last_ok ? 'Проверен ' + shortTime(t.last_ok) : t.last_error || 'Ждёт проверки' })),
    h('span', { class: 'turn-state ' + t.status, text: TURN_STATE[t.status] || t.status }),
    h('div', { class: 'inline', style: { gridColumn: '1 / -1' } },
      h('button', { class: 'btn', type: 'button', text: 'Проверить', onclick: (e) => checkTurnNow(t.id, msg, redraw, e.currentTarget) }),
      h('button', { class: 'btn btn-danger', type: 'button', text: 'Удалить', onclick: async () => {
        if (!confirm('Удалить этот TURN-сервер?')) return;
        const { error } = await sb.rpc('delete_turn', { p_id: t.id });
        if (error) return say(msg, humanError(error));
        redraw();
      } }))));
  add.onclick = async () => {
    const list = urls.value.split(/[\s,]+/).map((u) => u.trim()).filter(Boolean)
      .map((u) => (/^turns?:/i.test(u) ? u : 'turn:' + u));
    if (!list.length || !user.value.trim() || !pass.value) return say(msg, 'Заполните адрес, логин и пароль');
    add.disabled = true;
    const { data: id, error } = await sb.rpc('register_turn', { p_urls: list, p_username: user.value.trim(), p_credential: pass.value });
    add.disabled = false;
    if (error) return say(msg, humanError(error));
    urls.value = user.value = pass.value = '';
    await checkTurnNow(id, msg, redraw);
  };
  return h('div', { class: 'turn-form' },
    h('div', { class: 'row-text' }, h('b', {}, icon('relay'), ' TURN для звонков'),
      h('small', { text: 'Когда телефоны не видят друг друга напрямую (часто на мобильном интернете), звонок идёт через TURN. Добавьте свой — получите значок «Связь», а с узлом — серебро.' })),
    ...rows,
    list.length < 2 ? h('div', { class: 'turn-form' }, urls, user, pass, add,
      h('small', { class: 'muted', text: 'Бесплатно: expressturn.com (1 ТБ в месяц). Звук и видео идут зашифрованными — TURN их не слышит и не видит, но знает IP-адреса собеседников. Пароль хранится на сервере и никому не показывается.' })) : null);
}

async function checkTurnNow(id, msg, redraw, btn) {
  if (btn) btn.disabled = true;
  say(msg, 'Проверяем TURN-сервер…', 'ok');
  const { data, error } = await sb.functions.invoke('turn-check', { body: { id } }).catch((e) => ({ error: e }));
  if (btn) btn.disabled = false;
  const r = data?.results?.[0];
  if (error || !data) say(msg, 'Проверка сейчас недоступна — сервер проверит сам в течение 6 часов');
  else if (!r) say(msg, 'Проверяли только что — подождите 20 секунд');
  else say(msg, r.ok ? 'TURN работает ✓ Уровень обновится в течение пары минут' : 'TURN не отвечает: ' + (r.error || 'ошибка'), r.ok ? 'ok' : 'err');
  await loadPerks().catch(() => {});
  document.querySelectorAll('.profile-head .name-line').forEach((el) => el.replaceWith(h('div', { class: 'name-line' }, roleBadge(state.me.id))));
  redraw();
}

/* ---------- Помочь со звонками: свой TURN → значок «Связь» (можно без узла) ---------- */
function callsHelpSection() {
  const has = hasBadge(state.me.id, 'relay');
  return section('Помочь со звонками',
    h('div', { class: 'row' },
      h('div', { class: 'row-text' }, h('b', {}, icon('relay'), has ? ' Ваш TURN помогает звонкам' : ' Свой TURN для звонков'),
        h('small', { text: has ? 'У вас значок «Связь». Спасибо!' : 'Бесплатно, 5 минут. Дадим значок «Связь», а с узлом — серебро.' })),
      h('button', { class: 'btn', type: 'button', text: 'Открыть', onclick: () => openCallsHelp() })));
}
function openCallsHelp() {
  const msg = note();
  const body = h('div', { class: 'calls-help' });
  const draw = async () => {
    const { data: turns, error } = await sb.from('turn_providers').select('id, urls, status, last_ok, last_error, created_at')
      .eq('owner', state.me.id).order('created_at', { ascending: true });
    if (!body.isConnected && body.dataset.drawn) return;
    body.dataset.drawn = '1';
    body.replaceChildren(
      h('div', { class: 'tier-step' + (hasBadge(state.me.id, 'relay') ? ' done' : '') }, badgeEl('relay', true),
        h('div', { class: 'row-text' }, h('b', { text: 'Значок «Связь»' }),
          h('small', { text: hasBadge(state.me.id, 'relay') ? 'Есть — ваш TURN работает' : 'Появится, когда сервер проверит ваш TURN' })),
        h('span', { class: 'tier-mark', text: hasBadge(state.me.id, 'relay') ? '✓' : '' })),
      h('ol', { class: 'howto' },
        h('li', {}, 'Откройте ', h('a', { href: 'https://www.expressturn.com/', target: '_blank', rel: 'noopener noreferrer', text: 'expressturn.com' }), ' и зарегистрируйтесь (бесплатно, без карты).'),
        h('li', { text: 'Нажмите Dashboard — там TURN Servers, Username и Password.' }),
        h('li', { text: 'Скопируйте их в поля ниже и нажмите «Добавить и проверить».' })),
      error ? h('p', { class: 'muted', text: 'Скоро заработает — ждём обновления сервера.' }) : turnBlock(turns || [], msg, draw),
      msg);
  };
  openModal({ title: 'Помочь со звонками' }, body,
    h('button', { class: 'btn btn-block to-settings', type: 'button', text: '← Назад в настройки', onclick: () => openSettings() }));
  draw();
}

/* ---------- Поддержать проект ---------- */
/** Просьба поддержать: плашка над списком чатов. Висит, пока человек сам не закроет крестиком; после этого не
 *  показывается. Показать всем заново (по просьбе владельца) — поднять номер в ключе: donate-ask-2 и т.д. */
function donateBanner() {
  const url = state.settings.donate_url, me = state.me?.id;
  if (!me || !/^https:\/\//i.test(url || '') || roleOf(me) === 'creator' || document.querySelector('.donate-pill')) return;
  const key = 'donate-ask-2:' + me;
  try { if (localStorage.getItem(key)) return; } catch { return; }
  const pill = h('div', { class: 'donate-pill', role: 'status' },
    icon('heart'),
    h('span', {}, h('b', { text: 'Проекту нужна твоя помощь! ' }), 'Помоги нам, ',
      h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', text: 'скинув' }), ' хотя бы 100 ₽. Если закинешь — поможешь нам!'),
    h('button', { class: 'icon-btn', type: 'button', title: 'Закрыть', onclick: () => { try { localStorage.setItem(key, '1'); } catch {} pill.remove(); } }, icon('close')));
  $('chatList')?.before(pill);
}
function donateSection(msg) {
  const url = state.settings.donate_url;
  const text = state.settings.donate_text || 'Мессенджер бесплатный и без рекламы. Если он вам нравится — поддержите проект: деньги идут на серверы и развитие.';
  const body = h('div', { class: 'donate-card' },
    h('b', {}, icon('heart'), ' Поддержать проект'),
    h('small', { text: text }),
    url ? h('a', { class: 'btn btn-primary btn-block', href: url, target: '_blank', rel: 'noopener noreferrer', text: 'Поддержать' })
      : h('small', { class: 'muted', text: 'Ссылка для поддержки скоро появится.' }),
    h('small', { class: 'muted' }, 'Тем, кто поддержал, создатель выдаёт значок ', badgeEl('donor'), '. Напишите @deltaofishal после доната.'));
  return section('Поддержать проект', body);
}
/** Для создателя: ссылка на донаты и значки донатерам */
function donateAdmin(msg) {
  const link = h('input', { placeholder: 'https://… (DonationAlerts, Boosty, ЮMoney)', value: state.settings.donate_url || '', autocapitalize: 'off', spellcheck: 'false' });
  const note = h('textarea', { placeholder: 'Текст рядом с кнопкой (необязательно)', rows: 2, value: state.settings.donate_text || '' });
  const nick = h('input', { placeholder: 'Ник донатера', autocapitalize: 'off', spellcheck: 'false' });
  const list = h('div', { style: { display: 'grid', gap: '8px' } });
  const drawDonors = async () => {
    const ids = [...state.badges].filter(([, b]) => b.has('donor')).map(([uid]) => uid);
    await loadPeople(ids);
    list.replaceChildren(...(ids.length ? ids.map((uid) => h('div', { class: 'member' }, userAvatar(uid, 'xs'),
      h('div', { class: 'row-text', style: { flex: '1' } }, h('b', { text: nameOf(uid) }), h('small', { text: nickOf(uid) })),
      h('button', { class: 'btn', type: 'button', text: 'Убрать', onclick: async () => {
        const { error } = await sb.rpc('set_badge', { p_username: state.people.get(uid)?.username, p_kind: 'donor', p_on: false });
        if (error) return say(msg, humanError(error));
        await loadPerks(); drawDonors();
      } }))) : [h('small', { class: 'muted', text: 'Донатеров пока нет.' })]));
  };
  drawDonors();
  return section('Донаты (видно только вам)',
    h('div', { class: 'row-text' }, h('b', { text: 'Ссылка «Поддержать»' }), h('small', { text: 'Её увидят все в настройках' })),
    link, note,
    h('button', { class: 'btn btn-block', type: 'button', text: 'Сохранить ссылку', onclick: async () => {
      const a = await sb.rpc('set_app_setting', { p_key: 'donate_url', p_value: link.value.trim() });
      const b = a.error ? a : await sb.rpc('set_app_setting', { p_key: 'donate_text', p_value: note.value.trim() });
      if (b.error) return say(msg, /bad donate url/.test(b.error.message) ? 'Ссылка должна начинаться с https://' : humanError(b.error));
      await loadPerks(); say(msg, 'Ссылка сохранена', 'ok');
    } }),
    h('div', { class: 'row-text' }, h('b', { text: 'Значок «Донатер»' })),
    list,
    h('div', { class: 'inline' }, nick, h('button', { class: 'btn', type: 'button', text: 'Выдать', onclick: async () => {
      const u = nick.value.trim().replace(/^@/, '').toLowerCase();
      if (!u) return;
      const { error } = await sb.rpc('set_badge', { p_username: u, p_kind: 'donor', p_on: true });
      if (error) return say(msg, /not found/i.test(error.message) ? `Не нашли @${u}` : humanError(error));
      nick.value = ''; say(msg, `@${u} получил значок «Донатер»`, 'ok');
      await loadPerks(); drawDonors(); renderChats();
    } })));
}

/** Какие значки показывать у ника: видно всем. Скрытый значок не пропадает — его можно вернуть в любой момент */
function badgeVisibilitySection(msg) {
  const me = state.me.id;
  const prof = () => state.people.get(me);                // объект профиля могут подменить свежим — берём каждый раз
  const all = badgeKinds(me, true);
  if (!all.length) return null;
  const box = h('div', { class: 'badge-vis' });
  const refreshHeads = () => {
    document.querySelectorAll('.modal .profile-head .name-line').forEach((el) => el.replaceWith(h('div', { class: 'name-line' }, roleBadge(me))));
    renderMe(); renderChats();
  };
  const save = async (hidden) => {
    const before = prof().hidden_badges || [];
    prof().hidden_badges = hidden; draw(); refreshHeads();
    const { error } = await sb.from('profiles').update({ hidden_badges: hidden }).eq('id', me);
    if (error) {
      prof().hidden_badges = before; draw(); refreshHeads();
      toast(/hidden_badges|column|schema/i.test(error.message || '') ? 'Выбор значков заработает после обновления сервера (update-17)' : 'Не сохранилось: ' + humanError(error));   // тост — подпись внизу настроек не видно
    }
  };
  const draw = () => {
    const hidden = prof().hidden_badges || [];
    box.replaceChildren(
      ...all.map((kind) => h('div', { class: 'row' + (hidden.includes(kind) ? ' off' : '') },
        h('div', { class: 'row-text' }, h('span', { class: 'name-line' }, badgeEl(kind))),
        toggle(!hidden.includes(kind), (e) => save(e.target.checked ? hidden.filter((x) => x !== kind) : [...hidden, kind])))),
      h('div', { class: 'inline' },
        h('button', { class: 'btn', type: 'button', text: 'Показать все', disabled: !hidden.length, onclick: () => save([]) }),
        h('button', { class: 'btn', type: 'button', text: 'Скрыть все', disabled: hidden.length >= all.length, onclick: () => save([...all]) })));
  };
  draw();
  return section('Значки у ника',
    h('small', { class: 'muted', text: 'Выберите, какие значки видят все рядом с вашим именем. Скрытые остаются вашими.' }), box);
}

/** Ник: менять раз в 30 дней, старый ещё 30 дней ведёт сюда */
function nickRow(msg) {
  const p = state.people.get(state.me.id);
  return h('div', { class: 'row' },
    h('div', { class: 'row-text' }, h('b', { text: '@' + p.username }), h('small', { text: 'Ник можно менять раз в 30 дней' })),
    h('button', { class: 'btn', type: 'button', text: 'Сменить', onclick: () => changeNickDialog() }));
}
function changeNickDialog() {
  const p = state.people.get(state.me.id);
  const input = h('input', { value: p.username, maxLength: 24, autocapitalize: 'off', spellcheck: 'false', placeholder: 'новый_ник' });
  const msg = note();
  const save = async () => {
    const want = input.value.trim().toLowerCase().replace(/^@/, '');
    if (!/^[a-z0-9_]{3,24}$/.test(want)) return say(msg, 'Ник: латиница, цифры и _, от 3 до 24 символов');
    if (want === p.username) return closeModal();
    if (!confirm(`Сменить ник на @${want}? Следующий раз — через 30 дней.`)) return;
    const { data, error } = await sb.rpc('change_username', { p_new: want });
    if (error) return say(msg, /change_username|function/i.test(error.message || '') && !/too soon|taken|bad username/i.test(error.message) ? 'Смена ника заработает после обновления сервера' : humanError(error));
    p.username = data || want;
    renderMe(); renderChats();
    toast('Теперь вы @' + p.username + '. Старый ник ещё 30 дней ведёт к вам');
    openProfile();
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
  openModal({ title: 'Сменить ник' },
    h('p', { text: 'Латиница, цифры и _. Менять можно раз в 30 дней. Старый ник ещё 30 дней будет вести к вам — друзья не потеряют.' }),
    input, msg,
    h('button', { class: 'btn btn-primary btn-block', type: 'button', text: 'Сохранить', onclick: save }),
    h('button', { class: 'btn btn-block', type: 'button', text: 'Назад', onclick: () => openProfile() }));
  setTimeout(() => input.focus(), 50);
}

/* ---------- Админка (только создатель): люди, роли, значки, бан, статистика ---------- */
/* ---------- Магазин лимитированных статусов. Деньги приложение не видит: человек платит донатом,
   присылает подтверждение, создатель проверяет и выдаёт. Перепродажа — напрямую между людьми: продавец сам
   подтверждает, что получил деньги, и статус переходит. Комиссии нет. ---------- */
/* ---------- Премиум: платная подписка. Оплата как у лимиток — донатом, выдаёт создатель ---------- */
const NICK_COLORS = [[null, 'Обычный'], ['gold', 'Золото'], ['fire', 'Огонь'], ['ocean', 'Океан'], ['mint', 'Мята'], ['violet', 'Фиалка'], ['rose', 'Роза'], ['rainbow', 'Радуга']];
const PREMIUM_PERKS = ['Значок «Премиум» у ника', 'Всё из Плюса: темы, альбомы, большие группы, рамки', 'Темы «Закат» и «Бездна», рамки «Огонь» и «Призма»', 'Цветной ник', 'Файлы до 25 МБ', 'Демонстрация экрана 1080p, 60 кадров', 'Скидка 10% на лимитки'];
/** За 3 дня до конца подписки — напоминание раз в сутки */
async function premiumReminder() {
  if (!isPremium()) return;
  try {
    const key = 'premium-remind:' + state.me.id, today = new Date().toISOString().slice(0, 10);
    if (localStorage.getItem(key) === today) return;
    const { data } = await sb.rpc('premium_me');
    const until = data?.[0]?.until && new Date(data[0].until);
    if (!until || until - Date.now() > 3 * 864e5) return;
    localStorage.setItem(key, today);
    toast('Премиум закончится ' + fmtDate(until.toISOString()) + '. Продлить — в магазине');
  } catch {}
}
function premiumSection(msg) {
  const on = isPremium();
  const body = h('div', { style: { display: 'grid', gap: '12px' } });
  const info = h('small', { text: on ? 'Спасибо, что поддерживаете проект!' : '2 000 ₽ за месяц или 24 000 ₽ за год' });
  body.append(h('div', { class: 'perk-card' + (on ? ' on' : '') }, h('b', {}, on ? 'У вас ' : '', badgeEl('premium')), info),
    h('ul', { class: 'perk-list' }, ...PREMIUM_PERKS.map((t) => h('li', { class: on ? 'on' : '' }, on ? '✓ ' : '· ', t))));
  if (on) {
    sb.rpc('premium_me').then(({ data }) => { if (data?.[0]?.until) info.textContent = 'Действует до ' + fmtDate(data[0].until) + '. Спасибо за поддержку!'; });
    body.append(h('div', { class: 'inline' },
      h('button', { class: 'btn', type: 'button', text: 'Цвет ника и рамка', onclick: () => goTab('profile') }),
      h('button', { class: 'btn', type: 'button', text: 'Темы «Закат» и «Бездна»', onclick: () => goTab('themes') })));
  }
  body.append(h('button', { class: 'btn btn-primary btn-block', type: 'button', text: on ? 'Продлить' : 'Оформить Премиум', onclick: () => openShop('shop') }));
  return section('Премиум', body);
}
function premiumBuyDialog(months, price) {
  const url = state.settings.donate_url, msg = note();
  const proof = h('textarea', { rows: 3, maxLength: 300, placeholder: 'Ссылка на донат или: имя в донате, сумма и время' });
  openModal({ title: 'Премиум на ' + (months === 12 ? 'год' : 'месяц') },
    h('div', { class: 'shop-card' }, h('div', { class: 'shop-badge' }, badgeEl('premium')), h('div', { class: 'shop-line' }, h('b', { text: rub(price) }), h('small', { text: months === 12 ? '12 месяцев' : '1 месяц' }))),
    h('ol', { class: 'shop-steps' },
      h('li', {}, `Отправьте донат на ${rub(price)} — ровно эту сумму. `, url ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', text: 'Открыть страницу оплаты' }) : 'Ссылку на оплату спросите у @deltaofishal.'),
      h('li', { text: 'В сообщении к донату напишите свой ник в мессенджере.' }),
      h('li', { text: 'Вставьте сюда ссылку или опишите донат, чтобы создатель его нашёл.' }),
      h('li', { text: 'Создатель проверит оплату и включит Премиум. Если он уже есть — срок прибавится.' })),
    proof, msg,
    h('small', { class: 'muted', text: 'Возврата нет. Подписка сама выключится, когда срок закончится, — деньги автоматически не списываются.' }),
    h('button', { class: 'btn btn-primary btn-block', type: 'button', text: 'Я оплатил — отправить заявку', onclick: async (e) => {
      if (proof.value.trim().length < 5) return say(msg, 'Напишите, как найти ваш донат: ссылку или имя и время (от 5 символов)');
      e.target.disabled = true;
      const { error } = await sb.rpc('premium_order', { p_months: months, p_proof: proof.value.trim() });
      e.target.disabled = false;
      if (error) return say(msg, humanError(error));
      toast('Заявка отправлена — ждите проверки'); openShop('mine');
    } }),
    h('button', { class: 'btn btn-block', type: 'button', text: 'Назад', onclick: () => openShop('shop') }));
}
const shopOld = (error) => /limited_/i.test(error?.message || '') && /function|schema cache|does not exist/i.test(error?.message || '');
/* =====================================================================
   Ивент «Фортуна» (update-26): рулетка статусов на 4 недели.
   Что выпало, решает сервер (fortune_spin) — здесь только показ.
   ===================================================================== */
const fortune = { state: null, prizes: [], off: true };
const FORTUNE_EMPTY = { kind: null, name: 'Пусто', icon: 'close' };
const fortuneTileOf = (kind) => (kind ? LIMITED_BY.get(kind) : FORTUNE_EMPTY);
const pct = (bp) => (bp / 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + '%';
async function loadFortune() {
  if (!state.me) return;
  const [st, pr] = await Promise.all([sb.rpc('fortune_state'), sb.rpc('fortune_prizes_list')]);
  if (st.error || pr.error || !st.data?.[0]) { fortune.off = true; return; }   // до update-26 функций нет — ивента не видно
  fortune.state = st.data[0]; fortune.prizes = pr.data || []; fortune.off = false;
  fortunePill();
}
const fortuneActive = () => !fortune.off && fortune.state?.active;
function fortuneLeftText() {
  const ms = new Date(fortune.state.ends_at) - Date.now(), d = Math.floor(ms / 864e5), hrs = Math.floor(ms / 36e5) % 24;
  return ms <= 0 ? 'закончился' : d ? `ещё ${d} дн. ${hrs} ч` : `ещё ${hrs} ч ${Math.floor(ms / 6e4) % 60} мин`;
}
/** Плашка над чатами: есть бесплатные крутки — зовём крутить (крестик прячет до завтра) */
function fortunePill() {
  document.querySelector('.fortune-pill')?.remove();
  if (!fortuneActive() || !(fortune.state.free_left > 0)) return;
  const key = 'fortune-pill:' + state.me.id + ':' + new Date().toLocaleDateString('ru-RU', { timeZone: 'Europe/Moscow' });
  try { if (localStorage.getItem(key)) return; } catch {}
  const pill = h('div', { class: 'fortune-pill', role: 'button', tabindex: '0', onclick: (e) => { if (!e.target.closest('.icon-btn')) openFortune(); } },
    h('span', { class: 'fortune-pill-ico' }, icon('sparkle')),
    h('span', {}, h('b', { text: '«Фортуна» ' }), `${fortune.state.free_left} бесплатн${fortune.state.free_left === 1 ? 'ая крутка ждёт' : 'ые крутки ждут'}. Вдруг «Удача»?`),
    h('button', { class: 'icon-btn', type: 'button', title: 'Скрыть до завтра', onclick: () => { try { localStorage.setItem(key, '1'); } catch {} pill.remove(); } }, icon('close')));
  $('chatList')?.before(pill);
}
/** Карточка на витрине магазина и в настройках */
function fortuneCard() {
  if (!fortuneActive()) return null;
  return h('div', { class: 'shop-card fortune-card', role: 'button', tabindex: '0', onclick: () => openFortune() },
    h('div', { class: 'fortune-card-top' }, badgeEl('l_luck'), h('b', { text: '🎰 Фортуна' })),
    h('small', { text: `Ивент: ${fortuneLeftText()}. Крути рулетку — Клевер, Подкова, Кости, Бурмалда, Джекпот и сверхредкая «Удача» (3 шт.). ${fortune.state.free_left} бесплатных круток сегодня.` }),
    h('div', { class: 'shop-actions' }, h('button', { class: 'btn btn-primary', type: 'button', text: 'Крутить' })));
}
function fortuneTile(kind) {
  const t = fortuneTileOf(kind);
  return h('div', { class: 'reel-tile ' + (kind ? 't-' + kind.slice(2) : 't-empty') }, icon(t.icon), h('small', { text: t.name }));
}
/** Случайная (для красоты) лента: вес как у настоящих шансов, но «Удача» и «Джекпот» мелькают почаще — для азарта */
function fortuneFiller() {
  const pool = [[null, 28], ['l_clover', 24], ['l_horseshoe', 15], ['l_dice', 11], ['l_burmalda', 10], ['l_jackpot', 8], ['l_luck', 5]];
  let r = Math.random() * 101;
  for (const [k, w] of pool) { if ((r -= w) < 0) return k; }
  return null;
}
async function openFortune() {
  await loadFortune();
  if (fortune.off) return toast('«Фортуна» заработает после обновления сервера');
  const st = fortune.state;
  const info = h('div', { class: 'fortune-info' });
  const reel = h('div', { class: 'reel-track' });
  const win = h('div', { class: 'reel', 'aria-live': 'polite' }, reel, h('div', { class: 'reel-marker' }));
  const result = h('div', { class: 'fortune-result' });
  const spinBtn = h('button', { class: 'btn btn-primary btn-block fortune-spin', type: 'button' });
  const buyBtn = h('button', { class: 'btn btn-block', type: 'button', text: 'Докупить крутки', onclick: () => fortuneBuyDialog() });
  const prizes = h('div', { class: 'fortune-prizes' });
  const drawInfo = () => {
    const s = fortune.state;
    info.replaceChildren(
      h('span', {}, icon('clock'), ' ', fortuneLeftText()),
      h('span', {}, h('b', { text: String(s.free_left) }), ' бесплатных'),
      h('span', {}, h('b', { text: String(s.paid_left) }), ' купленных'));
    const any = s.free_left + s.paid_left > 0;
    spinBtn.disabled = !s.active || !any;
    spinBtn.textContent = !s.active ? 'Ивент закончился' : s.free_left ? 'Крутить бесплатно' : s.paid_left ? 'Крутить (купленная)' : 'Новые бесплатные — в 00:00';
    buyBtn.hidden = !s.active;
  };
  const drawPrizes = () => {
    prizes.replaceChildren(h('b', { text: 'Что можно выбить' }),
      ...fortune.prizes.map((p) => {
        const left = Math.max(0, p.total - p.given);
        return h('div', { class: 'fortune-prize' },
          badgeEl(p.kind),
          h('span', { class: 'fortune-odds' }, h('b', { text: pct(p.chance_bp) }), h('small', { text: left ? `осталось ${left} из ${p.total}` : 'все разобраны' })),
          p.buyable && left && st.active
            ? h('button', { class: 'btn', type: 'button', text: rub(isPremium() ? Math.round(p.price * 0.9) : p.price), title: 'Купить без рулетки', onclick: () => buyDialog({ kind: p.kind, price: isPremium() ? Math.round(p.price * 0.9) : p.price }, () => openShop('mine')) })
            : h('small', { class: 'muted', text: p.buyable ? '' : 'только выбить' }));
      }),
      h('small', { class: 'muted', text: `Остальное — пусто (${pct(10000 - fortune.prizes.reduce((a, p) => a + p.chance_bp, 0))}). Шансы честные: что выпало, решает сервер. Разобрали тираж — этот приз больше не выпадает. Выпал второй такой же статус — его можно продать с рук.` }));
  };
  const fill = () => reel.replaceChildren(...Array.from({ length: 9 }, () => fortuneTile(fortuneFiller())));
  let busy = false;
  spinBtn.onclick = async () => {
    if (busy) return;
    busy = true; spinBtn.disabled = true; result.replaceChildren();
    const { data, error } = await sb.rpc('fortune_spin');
    if (error) { busy = false; toast(humanError(error)); await loadFortune(); drawInfo(); return; }
    const r = data?.[0] || {};
    // лента: 40 случайных + выигрыш на 34-м месте, потом ещё несколько
    const WIN = 34, tiles = Array.from({ length: 40 }, (_, i) => fortuneTile(i === WIN ? r.kind : fortuneFiller()));
    reel.replaceChildren(...tiles);
    reel.style.transform = 'translateX(0)';
    const tw = tiles[0].getBoundingClientRect().width + 8, center = win.clientWidth / 2;
    const target = -(WIN * tw + tw / 2 - center) + (Math.random() * 0.5 - 0.25) * tw;
    const dur = r.kind === 'l_luck' || r.kind === 'l_jackpot' ? 6200 : 4600;
    const anim = reel.animate?.([{ transform: 'translateX(0)' }, { transform: `translateX(${target}px)` }], { duration: dur, easing: 'cubic-bezier(.08, .7, .12, 1)', fill: 'forwards' });
    if (anim) await anim.finished.catch(() => {}); else reel.style.transform = `translateX(${target}px)`;
    tiles[WIN].classList.add('won');
    fortune.state = { ...fortune.state, free_left: r.free_left ?? 0, paid_left: r.paid_left ?? 0 };
    if (r.kind) {
      const p = fortune.prizes.find((x) => x.kind === r.kind); if (p) p.given++;
      result.replaceChildren(h('div', { class: 'fortune-win' }, h('small', { text: 'Выпало!' }), badgeEl(r.kind), h('b', { text: `№${r.serial}` })));
      if (r.kind === 'l_luck') luckBurst(r.serial); else if (r.kind === 'l_jackpot') luckBurst(r.serial, true);
      else if (prefs.sound) ding();
      loadPerks().then(() => renderChats()).catch(() => {});
    } else result.replaceChildren(h('small', { class: 'muted', text: 'В этот раз пусто. Ещё разок?' }));
    drawInfo(); drawPrizes(); fortunePill();
    busy = false;
  };
  const mine = h('button', { class: 'btn btn-block', type: 'button', text: 'Мои статусы и заявки', onclick: () => openShop('mine') });
  openModal({ title: '🎰 Фортуна' }, h('div', { class: 'fortune' },
    h('p', { class: 'muted shop-hint', text: 'Ивент на 4 недели: 3 бесплатные крутки каждый день (обновляются в полночь по Москве), можно докупить ещё. Главный приз — «Удача»: всего 3 на весь мессенджер.' }),
    info, win, result, spinBtn, buyBtn, prizes, mine));
  fill(); drawInfo(); drawPrizes();
}
function fortuneBuyDialog() {
  const s = fortune.state, url = state.settings.donate_url;
  const cost = (n) => Math.floor(n / s.pack_size) * s.pack_price + (n % s.pack_size) * s.spin_price;
  const count = h('input', { type: 'number', min: 1, max: 10000, value: s.pack_size, inputmode: 'numeric' });
  const total = h('b', {});
  const upd = () => { const n = Math.max(1, Math.min(10000, parseInt(count.value, 10) || 1)); total.textContent = `${n} круток — ${rub(cost(n))}`; return n; };
  count.oninput = upd;
  const preset = (n) => h('button', { class: 'btn', type: 'button', text: n === 1 ? `1 — ${rub(s.spin_price)}` : `${n} — ${rub(cost(n))}`, onclick: () => { count.value = n; upd(); } });
  const proof = h('textarea', { rows: 3, maxLength: 300, placeholder: 'Ссылка на донат или: имя в донате, сумма и время' });
  const msg = note();
  openModal({ title: 'Купить крутки' },
    h('div', { class: 'shop-actions' }, preset(1), preset(s.pack_size), preset(s.pack_size * 5)),
    h('label', { class: 'field' }, h('span', { text: 'Сколько круток' }), count), total,
    h('small', { class: 'muted', text: `Одна — ${rub(s.spin_price)}, пачка из ${s.pack_size} — ${rub(s.pack_price)}.` }),
    h('ol', { class: 'shop-steps' },
      h('li', {}, 'Отправьте донат ровно на эту сумму. ', url ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', text: 'Открыть страницу оплаты' }) : 'Ссылку спросите у @deltaofishal.'),
      h('li', { text: 'В сообщении к донату напишите свой ник в мессенджере.' }),
      h('li', { text: 'Вставьте сюда ссылку или опишите донат. Создатель проверит и начислит крутки.' })),
    proof, msg,
    h('button', { class: 'btn btn-primary btn-block', type: 'button', text: 'Отправить заявку', onclick: async (e) => {
      if (proof.value.trim().length < 5) return say(msg, 'Напишите, как найти ваш донат: ссылку или имя и время (от 5 символов)');
      e.target.disabled = true;
      const { error } = await sb.rpc('fortune_order', { p_spins: upd(), p_proof: proof.value.trim() });
      e.target.disabled = false;
      if (error) return say(msg, humanError(error));
      toast('Заявка отправлена — крутки начислят после проверки'); openFortune();
    } }),
    h('button', { class: 'btn btn-block', type: 'button', text: 'Назад', onclick: () => openFortune() }));
  upd();
}
/** Выпала «Удача» (или Джекпот — потише): экран темнеет, лучи, золотые искры, большой значок */
function luckBurst(serial, small = false) {
  const layer = h('div', { class: 'luck-burst' + (small ? ' small' : ''), onclick: () => layer.remove() },
    h('div', { class: 'luck-rays' }),
    h('div', { class: 'luck-center' },
      h('div', { class: 'luck-title', text: small ? 'ДЖЕКПОТ!' : 'УДАЧА!' }),
      badgeEl(small ? 'l_jackpot' : 'l_luck'),
      h('div', { class: 'luck-sub', text: small ? `№${serial}` : `№${serial} из 3 на весь мессенджер` })));
  const N = small ? 26 : 60;
  for (let i = 0; i < N; i++) {
    const p = h('span', { class: 'luck-spark' });
    const ang = Math.random() * Math.PI * 2, dist = 120 + Math.random() * (small ? 160 : 280);
    layer.append(p);
    p.animate?.([
      { transform: 'translate(-50%, -50%) scale(.2)', opacity: 1 },
      { transform: `translate(calc(-50% + ${Math.cos(ang) * dist}px), calc(-50% + ${Math.sin(ang) * dist}px)) scale(${0.6 + Math.random()})`, opacity: 1, offset: 0.6 },
      { transform: `translate(calc(-50% + ${Math.cos(ang) * dist * 1.2}px), calc(-50% + ${Math.sin(ang) * dist * 1.2 + 80}px)) scale(.3)`, opacity: 0 },
    ], { duration: 1600 + Math.random() * 1400, delay: Math.random() * (small ? 200 : 700), easing: 'cubic-bezier(.1, .8, .3, 1)', fill: 'both' });
  }
  document.body.append(layer);
  if (prefs.sound) { ding(); setTimeout(ding, 220); if (!small) setTimeout(ding, 440); }
  try { navigator.vibrate?.(small ? [80, 60, 80] : [120, 80, 120, 80, 300]); } catch {}
  setTimeout(() => layer.classList.add('out'), small ? 2600 : 4200);
  setTimeout(() => layer.remove(), small ? 3100 : 4800);
}

function shopSection() {
  return section('Магазин',
    h('div', { class: 'row' },
      h('div', { class: 'row-text' },
        h('b', {}, icon('gem'), ' Лимитированные статусы'),
        h('small', { text: 'Премиум и редкие значки к нику. Тираж лимиток ограничен: разберут — останется только с рук.' })),
      h('button', { class: 'btn btn-primary', type: 'button', text: 'Открыть', onclick: () => openShop() })),
    fortuneActive() ? h('div', { class: 'row' },
      h('div', { class: 'row-text' },
        h('b', {}, icon('sparkle'), ' Фортуна'),
        h('small', { text: 'Рулетка редких статусов: ' + fortuneLeftText() + '. Бесплатных круток сегодня: ' + fortune.state.free_left + '.' })),
      h('button', { class: 'btn btn-primary', type: 'button', text: 'Крутить', onclick: () => openFortune() })) : null);
}
function openShop(tab = 'shop') {
  const creator = roleOf(state.me.id) === 'creator';
  const body = h('div', { class: 'shop' });
  const tabsList = [['shop', 'Витрина'], ['market', 'С рук'], ['mine', 'Мои'], creator ? ['orders', 'Заявки'] : null].filter(Boolean);
  const fail = (error) => body.replaceChildren(h('p', { class: 'muted', text: shopOld(error) ? 'Магазин заработает после обновления сервера (update-19)' : humanError(error) }));
  const card = (kind, ...rest) => h('div', { class: 'shop-card' + (WINTER_KINDS.has(kind) ? ' winter-card' : ''), dataset: { kind } }, h('div', { class: 'shop-badge' }, kind === 'l_cinema' ? (preloadCinema(), badgeEl(kind, false, { role: 'button', onclick: (e) => cinemaBurst(e.currentTarget) })) : badgeEl(kind)), ...rest.filter(Boolean));
  const draw = async (v) => {
    tab = v;
    body.dataset.view = v;
    body.replaceChildren(h('p', { class: 'muted', text: 'Загружаю…' }));
    if (v === 'shop') {
      const [{ data, error }, pm] = await Promise.all([sb.rpc('limited_catalog'), sb.rpc('premium_me')]);
      if (error) return fail(error);
      const prem = isPremium(), off = (n) => (prem ? Math.round(n * 0.9) : n), pme = pm.data?.[0];
      const premCard = pm.error ? null : h('div', { class: 'shop-card premium-card' },
        h('div', { class: 'shop-badge' }, badgeEl('premium')),
        h('small', { text: pme?.until && new Date(pme.until) > new Date() ? 'У вас действует до ' + fmtDate(pme.until) + '. Купите ещё — срок прибавится.' : 'Темы, рамки, цветной ник, файлы до 25 МБ, экран в 1080p и скидка 10% на лимитки.' }),
        h('div', { class: 'shop-actions' },
          h('button', { class: 'btn btn-primary', type: 'button', text: 'Месяц — ' + rub(pme.price_month), onclick: () => premiumBuyDialog(1, pme.price_month) }),
          h('button', { class: 'btn btn-primary', type: 'button', text: 'Год — ' + rub(pme.price_year), onclick: () => premiumBuyDialog(12, pme.price_year) })),
        creator ? (() => {
          const nick = h('input', { placeholder: 'Ник — подарить или снять Премиум', autocapitalize: 'off', spellcheck: 'false' });
          const give = async (days) => {
            const { error: e } = await sb.rpc('premium_grant', { p_username: nick.value.trim(), p_days: days });
            if (e) return toast(humanError(e));
            toast(days ? 'Премиум выдан на ' + days + ' дн.' : 'Премиум снят'); await loadPerks().catch(() => {}); renderChats();
          };
          return h('div', { class: 'premium-gift' }, nick, h('div', { class: 'shop-actions' },
            h('button', { class: 'btn', type: 'button', text: '+30 дней', onclick: () => give(30) }),
            h('button', { class: 'btn', type: 'button', text: '+365 дней', onclick: () => give(365) }),
            h('button', { class: 'btn', type: 'button', text: 'Снять', onclick: () => give(0) })));
        })() : null);
      const winterRows = (data || []).filter((r) => WINTER_KINDS.has(r.kind));
      const winterHero = winterRows.length ? h('section', { class: 'winter-hero' },
        h('span', { class: 'winter-kicker', text: 'DeLtA / Сезон 01' }),
        h('h2', { text: 'Полярная ночь' }),
        h('p', { text: 'Зимняя коллекция 2027 · шесть новых статусов' })) : null;
      const catalogCards = (data || []).filter((r) => LIMITED_BY.has(r.kind) && !LIMITED_BY.get(r.kind).fortune).sort((x, y) => Number(WINTER_KINDS.has(y.kind)) - Number(WINTER_KINDS.has(x.kind)) || y.price - x.price).map((r) => {
          const l = LIMITED_BY.get(r.kind), left = Math.max(0, r.total - r.sold - r.pending);
          return card(r.kind,
            h('small', { text: l.text }),
            h('div', { class: 'shop-line' }, h('b', {}, rub(off(r.price)), prem ? h('s', { class: 'old-price', text: ' ' + rub(r.price) }) : null),
              h('small', { class: left ? '' : 'sold-out', text: left ? `осталось ${left} из ${r.total}` : r.sold >= r.total ? `все ${r.total} разобраны` : 'все в заявках' })),
            h('div', { class: 'shop-actions' },
              left ? h('button', { class: 'btn btn-primary', type: 'button', text: 'Купить', onclick: () => buyDialog({ kind: r.kind, price: off(r.price) }, () => openShop('mine')) })
                : h('button', { class: 'btn', type: 'button', text: 'Искать с рук', onclick: () => draw('market') }),
              creator ? h('button', { class: 'btn', type: 'button', text: 'Изменить', onclick: () => editLimited(r, () => openShop('shop')) }) : null));
        });
      body.replaceChildren(...[winterHero].filter(Boolean), h('p', { class: 'muted shop-hint', text: 'Статус — это украшение к нику, прав он не даёт. Оплата — донатом, выдаёт создатель после проверки. Возврата нет.' + (prem ? ' Ваша скидка Премиума 10% уже учтена.' : '') }),
        ...catalogCards.filter((el) => WINTER_KINDS.has(el.dataset.kind)),
        ...[premCard, fortuneCard(), giftsShopCard()].filter(Boolean),
        ...catalogCards.filter((el) => !WINTER_KINDS.has(el.dataset.kind)));
    } else if (v === 'market') {
      const { data, error } = await sb.rpc('limited_market');
      if (error) return fail(error);
      await loadPeople((data || []).map((r) => r.seller));
      body.replaceChildren(h('p', { class: 'muted shop-hint', text: 'Здесь люди продают свои статусы друг другу. Об оплате вы договариваетесь с продавцом сами — он передаёт статус кнопкой, когда получит деньги. Создатель за такие сделки не отвечает: покупайте у тех, кому доверяете.' }),
        ...(data || []).filter((r) => LIMITED_BY.has(r.kind)).map((r) => card(r.kind,
          h('small', { text: `№${r.serial} · продаёт ${nickOf(r.seller)}` }),
          h('div', { class: 'shop-line' }, h('b', { text: rub(r.price) }), r.reserved ? h('small', { class: 'sold-out', text: 'уже в заявке' }) : null),
          r.seller === state.me.id || r.reserved ? null
            : h('button', { class: 'btn btn-primary', type: 'button', text: 'Купить', onclick: () => buyDialog({ kind: r.kind, price: r.price, item: r.item_id, serial: r.serial, seller: r.seller }, () => openShop('mine')) })))
          .concat(data?.length ? [] : [h('p', { class: 'muted', text: 'Пока никто ничего не продаёт' })]));
    } else if (v === 'mine') {
      const [it, od, rq, po, fm, gm] = await Promise.all([sb.rpc('limited_mine'), sb.rpc('limited_my_orders'), sb.rpc('limited_requests'), sb.rpc('premium_my_orders'), sb.rpc('fortune_my_orders'), sb.rpc('gifts_my_orders')]);
      if (it.error || od.error || rq.error) return fail(it.error || od.error || rq.error);
      await loadPeople((rq.data || []).map((r) => r.buyer));
      const decide = async (id, ok) => {
        const { error } = await sb.rpc('limited_decide', { p_id: id, p_ok: ok, p_note: null });
        if (error) return toast(humanError(error));
        toast(ok ? 'Статус передан' : 'Заявка отклонена');
        await loadPerks().catch(() => {}); renderChats(); draw('mine');
      };
      const ST = { pending: 'ждёт проверки', approved: 'выдан', rejected: 'отклонена', cancelled: 'отменена' };
      body.replaceChildren(
        ...(rq.data?.length ? [h('b', { text: 'Хотят купить у вас' })] : []),
        ...(rq.data || []).map((r) => h('div', { class: 'order-card' },
          h('div', {}, h('b', { text: `${LIMITED_BY.get(r.kind)?.name || r.kind} №${r.serial} · ${rub(r.price)}` })),
          h('small', { text: `покупатель ${nickOf(r.buyer)} · ${fmtWhen(r.created_at)}` }),
          r.proof ? h('div', { class: 'order-proof', text: r.proof }) : null,
          h('small', { class: 'order-pay', text: 'Передавайте только после того, как деньги реально пришли. Отменить передачу нельзя.' }),
          h('div', { class: 'shop-actions' },
            h('button', { class: 'btn btn-primary', type: 'button', text: 'Деньги получил — передать', onclick: () => { if (confirm(`Передать статус ${nickOf(r.buyer)}? Вернуть его будет нельзя.`)) decide(r.id, true); } }),
            h('button', { class: 'btn', type: 'button', text: 'Отказать', onclick: () => decide(r.id, false) })))),
        h('b', { text: 'Мои статусы' }),
        ...(it.data || []).filter((r) => LIMITED_BY.has(r.kind)).map((r) => card(r.kind,
          h('small', { text: `№${r.serial} · с ${fmtDate(r.acquired_at)}` + (r.sale_price ? ` · продаётся за ${rub(r.sale_price)}` : '') + (r.reserved ? ' · на него есть заявка' : '') }),
          r.reserved ? null : h('div', { class: 'shop-actions' },
            h('button', { class: 'btn', type: 'button', text: r.sale_price ? 'Изменить цену' : 'Продать', onclick: () => sellDialog(r, () => openShop('mine')) }),
            r.sale_price ? h('button', { class: 'btn', type: 'button', text: 'Снять с продажи', onclick: async () => {
              const { error } = await sb.rpc('limited_sell', { p_item: r.item_id, p_price: null });
              if (error) return toast(humanError(error));
              draw('mine');
            } }) : null)))
          .concat(it.data?.length ? [] : [h('p', { class: 'muted', text: 'Пока ни одного. Загляните на витрину.' })]),
        h('b', { text: 'Мои заявки' }),
        ...(gm.data || []).map((o) => h('div', { class: 'log-row' },
          h('span', {}, h('b', { text: `🎁 ${GIFT_INFO[o.kind]?.name || o.kind} → @${o.recipient || '—'}` }), ` · ${rub(o.price)} · ${({ sent: 'подарено', cancelled: 'отменена' })[o.status] || ST[o.status] || o.status}` + (o.note ? ` (${o.note})` : '')),
          h('small', { text: fmtWhen(o.created_at) }),
          o.status === 'pending' ? h('button', { class: 'btn', type: 'button', text: 'Отменить заявку', onclick: async () => {
            const { error } = await sb.rpc('gift_cancel', { p_id: o.id });
            if (error) return toast(humanError(error));
            draw('mine');
          } }) : null)),
        ...(fm.data || []).map((o) => h('div', { class: 'log-row' },
          h('span', {}, h('b', { text: `🎰 ${o.spins} круток` }), ` · ${rub(o.price)} · ${ST[o.status] || o.status}` + (o.note ? ` (${o.note})` : '')),
          h('small', { text: fmtWhen(o.created_at) }),
          o.status === 'pending' ? h('button', { class: 'btn', type: 'button', text: 'Отменить заявку', onclick: async () => {
            const { error } = await sb.rpc('fortune_cancel', { p_id: o.id });
            if (error) return toast(humanError(error));
            draw('mine');
          } }) : null)),
        ...(po.data || []).map((o) => h('div', { class: 'log-row' },
          h('span', {}, h('b', { text: 'Премиум на ' + (o.months === 12 ? 'год' : 'месяц') }), ` · ${rub(o.price)} · ${ST[o.status] || o.status}` + (o.note ? ` (${o.note})` : '')),
          h('small', { text: fmtWhen(o.created_at) }),
          o.status === 'pending' ? h('button', { class: 'btn', type: 'button', text: 'Отменить заявку', onclick: async () => {
            const { error } = await sb.rpc('premium_cancel', { p_id: o.id });
            if (error) return toast(humanError(error));
            draw('mine');
          } }) : null)),
        ...(od.data || []).map((o) => h('div', { class: 'log-row' },
          h('span', {}, h('b', { text: LIMITED_BY.get(o.kind)?.name || o.kind }), ` · ${rub(o.price)}${o.resale ? ' · с рук' : ''} · ${ST[o.status] || o.status}` + (o.note ? ` (${o.note})` : '')),
          h('small', { text: fmtWhen(o.created_at) }),
          o.status === 'pending' ? h('button', { class: 'btn', type: 'button', text: 'Отменить заявку', onclick: async () => {
            const { error } = await sb.rpc('limited_cancel', { p_id: o.id });
            if (error) return toast(humanError(error));
            draw('mine');
          } }) : null))
          .concat(od.data?.length || po.data?.length || fm.data?.length || gm.data?.length ? [] : [h('p', { class: 'muted', text: 'Заявок нет' })]));
    } else {
      const [{ data, error }, pa, fo, go] = await Promise.all([sb.rpc('limited_orders_admin', { p_all: false }), sb.rpc('premium_orders_admin'), sb.rpc('fortune_orders_admin', { p_all: false }), sb.rpc('gifts_orders_admin')]);
      if (error) return fail(error);
      const act = async (fn, args) => {
        const { error: e } = await sb.rpc(fn, args);
        if (e) return toast(humanError(e));
        await loadPerks().catch(() => {}); renderChats(); draw('orders');
      };
      body.replaceChildren(h('p', { class: 'muted shop-hint', text: 'Проверьте, что донат на эту сумму действительно пришёл, и только потом выдавайте. Сделки «с рук» сюда не попадают — их подтверждает продавец.' }),
        ...(go.data || []).map((o) => h('div', { class: 'order-card gift-order' },
          h('img', { class: 'gift-order-img', src: giftUrl(o.kind), alt: '' }),
          h('div', {}, h('b', { text: `🎁 ${GIFT_INFO[o.kind]?.name || o.kind} · ${rub(o.price)}` })),
          h('small', { text: `@${o.sender || '—'} → @${o.recipient || '—'}${o.anonymous ? ' · анонимно' : ''} · ${fmtWhen(o.created_at)}` }),
          o.message ? h('small', { class: 'muted', text: '«' + o.message + '»' }) : null,
          h('div', { class: 'order-proof' }, /^https:\/\/[^\s]+$/i.test(o.proof) ? h('a', { href: o.proof, target: '_blank', rel: 'noopener noreferrer', text: o.proof }) : h('span', { text: o.proof })),
          h('div', { class: 'shop-actions' },
            h('button', { class: 'btn btn-primary', type: 'button', text: 'Деньги пришли — подарить', onclick: () => act('gift_decide', { p_id: o.id, p_ok: true, p_note: null }) }),
            h('button', { class: 'btn', type: 'button', text: 'Отклонить', onclick: () => act('gift_decide', { p_id: o.id, p_ok: false, p_note: null }) })))),
        ...(fo.data || []).map((o) => h('div', { class: 'order-card' },
          h('div', {}, h('b', { text: `🎰 ${o.spins} круток «Фортуны» · ${rub(o.price)}` })),
          h('small', { text: `покупатель @${o.buyer || '—'} · ${fmtWhen(o.created_at)}` }),
          h('div', { class: 'order-proof' }, /^https:\/\/[^\s]+$/i.test(o.proof) ? h('a', { href: o.proof, target: '_blank', rel: 'noopener noreferrer', text: o.proof }) : h('span', { text: o.proof })),
          h('div', { class: 'shop-actions' },
            h('button', { class: 'btn btn-primary', type: 'button', text: 'Деньги пришли — начислить', onclick: () => act('fortune_decide', { p_id: o.id, p_ok: true, p_note: null }) }),
            h('button', { class: 'btn', type: 'button', text: 'Отклонить', onclick: () => act('fortune_decide', { p_id: o.id, p_ok: false, p_note: null }) })))),
        ...(pa.data || []).map((o) => h('div', { class: 'order-card' },
          h('div', {}, h('b', { text: `Премиум на ${o.months === 12 ? 'год' : 'месяц'} · ${rub(o.price)}` })),
          h('small', { text: `покупатель @${o.buyer || '—'} · ${fmtWhen(o.created_at)}` + (o.has_until && new Date(o.has_until) > new Date() ? ' · уже есть до ' + fmtDate(o.has_until) : '') }),
          h('div', { class: 'order-proof' }, /^https:\/\/[^\s]+$/i.test(o.proof) ? h('a', { href: o.proof, target: '_blank', rel: 'noopener noreferrer', text: o.proof }) : h('span', { text: o.proof })),
          h('div', { class: 'shop-actions' },
            h('button', { class: 'btn btn-primary', type: 'button', text: 'Деньги пришли — включить', onclick: () => act('premium_decide', { p_id: o.id, p_ok: true, p_note: null }) }),
            h('button', { class: 'btn', type: 'button', text: 'Отклонить', onclick: () => act('premium_decide', { p_id: o.id, p_ok: false, p_note: null }) })))),
        ...(data || []).map((o) => {
          const link = /^https:\/\/[^\s]+$/i.test(o.proof) ? h('a', { href: o.proof, target: '_blank', rel: 'noopener noreferrer', text: o.proof }) : h('span', { text: o.proof });
          return h('div', { class: 'order-card' },
            h('div', {}, h('b', { text: `${LIMITED_BY.get(o.kind)?.name || o.kind} · ${rub(o.price)}` })),
            h('small', { text: `покупатель @${o.buyer || '—'} · ${fmtWhen(o.created_at)}` }),
            h('div', { class: 'order-proof' }, link),
            h('div', { class: 'shop-actions' },
              h('button', { class: 'btn btn-primary', type: 'button', text: 'Деньги пришли — выдать', onclick: () => act('limited_decide', { p_id: o.id, p_ok: true, p_note: null }) }),
              h('button', { class: 'btn', type: 'button', text: 'Отклонить', onclick: () => {
                const why = h('input', { placeholder: 'Причина (увидит покупатель)', maxLength: 200 });
                openModal({ title: 'Отклонить заявку' }, why,
                  h('button', { class: 'btn btn-primary btn-block', type: 'button', text: 'Отклонить', onclick: async () => { await act('limited_decide', { p_id: o.id, p_ok: false, p_note: why.value.trim() || null }); openShop('orders'); } }),
                  h('button', { class: 'btn btn-block', type: 'button', text: 'Назад', onclick: () => openShop('orders') }));
              } })));
        }).concat(data?.length || pa.data?.length || fo.data?.length || go.data?.length ? [] : [h('p', { class: 'muted', text: 'Новых заявок нет' })]));
    }
  };
  openModal({ title: 'Магазин' }, segmented(tabsList, tab, (v) => draw(v)), body,
    h('button', { class: 'btn btn-block to-settings', type: 'button', text: '← Назад в настройки', onclick: () => openSettings() }));
  draw(tab);
}
function buyDialog({ kind, price, item = null, serial = null, seller = null }, done) {
  const l = LIMITED_BY.get(kind), url = state.settings.donate_url;
  if (item) {
    const text = h('textarea', { rows: 2, maxLength: 300, placeholder: 'Сообщение продавцу (необязательно)' });
    const m = note();
    return openModal({ title: 'Покупка с рук' },
      h('div', { class: 'shop-card' }, h('div', { class: 'shop-badge' }, badgeEl(kind)), h('small', { text: `Экземпляр №${serial} · продаёт ${nickOf(seller)}` }), h('div', { class: 'shop-line' }, h('b', { text: rub(price) }))),
      h('ol', { class: 'shop-steps' },
        h('li', { text: 'Отправьте заявку — продавец увидит её у себя в магазине.' }),
        h('li', { text: `Напишите продавцу ${nickOf(seller)} и договоритесь, как оплатить.` }),
        h('li', { text: 'Когда он получит деньги, он нажмёт «Передать» — статус станет вашим.' })),
      h('small', { class: 'muted', text: 'Это сделка между вами и продавцом: создатель деньги не принимает и не возвращает. Покупайте у тех, кому доверяете.' }),
      text, m,
      h('button', { class: 'btn btn-primary btn-block', type: 'button', text: 'Отправить заявку продавцу', onclick: async (e) => {
        e.target.disabled = true;
        const { error } = await sb.rpc('limited_order', { p_kind: null, p_item: item, p_proof: text.value.trim() });
        e.target.disabled = false;
        if (error) return say(m, humanError(error));
        toast('Заявка отправлена продавцу'); done();
      } }),
      h('button', { class: 'btn btn-block', type: 'button', text: 'Назад', onclick: () => openShop('market') }));
  }
  const proof = h('textarea', { rows: 3, maxLength: 300, placeholder: 'Ссылка на донат или: имя в донате, сумма и время' });
  const msg = note();
  openModal({ title: 'Покупка статуса' },
    h('div', { class: 'shop-card' }, h('div', { class: 'shop-badge' }, badgeEl(kind)), h('small', { text: l.text }), h('div', { class: 'shop-line' }, h('b', { text: rub(price) }))),
    h('ol', { class: 'shop-steps' },
      h('li', {}, `Отправьте донат на ${rub(price)} — ровно эту сумму. `, url ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', text: 'Открыть страницу оплаты' }) : 'Ссылку на оплату спросите у @deltaofishal.'),
      h('li', { text: 'В сообщении к донату напишите свой ник в мессенджере.' }),
      h('li', { text: 'Вставьте сюда ссылку или опишите донат, чтобы создатель его нашёл.' }),
      h('li', { text: 'Создатель проверит оплату и выдаст статус. Обычно в течение суток.' })),
    proof, msg,
    h('small', { class: 'muted', text: 'Возврата нет. Статус — украшение, а не вложение денег.' }),
    h('button', { class: 'btn btn-primary btn-block', type: 'button', text: 'Я оплатил — отправить заявку', onclick: async (e) => {
      if (proof.value.trim().length < 5) return say(msg, 'Напишите, как найти ваш донат: ссылку или имя и время (от 5 символов)');
      e.target.disabled = true;
      const { error } = await sb.rpc('limited_order', { p_kind: kind, p_item: null, p_proof: proof.value.trim() });
      e.target.disabled = false;
      if (error) return say(msg, humanError(error));
      toast('Заявка отправлена — ждите проверки');
      done();
    } }),
    h('button', { class: 'btn btn-block', type: 'button', text: 'Назад', onclick: () => openShop('shop') }));
}
function sellDialog(r, done) {
  const price = h('input', { type: 'number', inputMode: 'numeric', min: 100, placeholder: 'Цена в рублях', value: r.sale_price || '' });
  const msg = note();
  openModal({ title: 'Продать статус' },
    h('div', { class: 'shop-card' }, h('div', { class: 'shop-badge' }, badgeEl(r.kind)), h('small', { text: `Экземпляр №${r.serial}` })),
    h('small', { class: 'muted', text: 'Статус появится во вкладке «С рук». Покупатель пришлёт заявку, об оплате договоритесь с ним сами. Получили деньги — нажмите «Передать» в «Мои». Комиссии нет.' }),
    price, msg,
    h('button', { class: 'btn btn-primary btn-block', type: 'button', text: 'Выставить на продажу', onclick: async () => {
      const p = Math.floor(+price.value || 0);
      if (p < 100 || p > 10000000) return say(msg, 'Цена — от 100 до 10 000 000 ₽');
      const { error } = await sb.rpc('limited_sell', { p_item: r.item_id, p_price: p });
      if (error) return say(msg, humanError(error));
      toast('Выставлено на продажу'); done();
    } }),
    h('button', { class: 'btn btn-block', type: 'button', text: 'Назад', onclick: done }));
}
function editLimited(r, done) {
  const price = h('input', { type: 'number', inputMode: 'numeric', min: 1, value: r.price }), total = h('input', { type: 'number', inputMode: 'numeric', min: r.sold, value: r.total });
  const msg = note();
  openModal({ title: LIMITED_BY.get(r.kind).name + ': цена и тираж' },
    h('label', {}, h('small', { text: 'Цена, ₽' }), price), h('label', {}, h('small', { text: `Тираж (продано ${r.sold})` }), total), msg,
    h('button', { class: 'btn btn-primary btn-block', type: 'button', text: 'Сохранить', onclick: async () => {
      const { error } = await sb.rpc('limited_set', { p_kind: r.kind, p_price: Math.floor(+price.value || 0), p_total: Math.floor(+total.value || 0) });
      if (error) return say(msg, humanError(error));
      done();
    } }),
    h('button', { class: 'btn btn-block', type: 'button', text: 'Назад', onclick: done }));
}
function adminSection() {
  const lvl = modLevel();
  return section(lvl === 3 ? 'Админка (видно только вам)' : 'Модерация (видно только вам)',
    h('div', { class: 'row' },
      h('div', { class: 'row-text' },
        h('b', { text: lvl === 3 ? 'Пользователи и статистика' : lvl === 2 ? 'Люди, баны и статистика' : 'Люди и баны' }),
        h('small', { text: lvl === 3 ? 'Роли, модераторы, значки, бан, сколько людей и места' : lvl === 2 ? 'Вы — старший модератор: бан на любой срок' : 'Вы — модератор: бан на 1–7 дней' })),
      h('button', { class: 'btn btn-primary', type: 'button', text: 'Открыть', onclick: () => openAdmin() })));
}
const fmtBytes = (n) => n >= 1e9 ? (n / 1e9).toFixed(2) + ' ГБ' : n >= 1e6 ? (n / 1e6).toFixed(1) + ' МБ' : Math.round(n / 1e3) + ' КБ';
const fmtDate = (iso) => iso ? FMT_DAY.format(new Date(iso)) : '—';
const fmtWhen = (iso) => { const d = new Date(iso); return fmtDate(iso) + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
const MOD_NAME = { moderator: 'Модератор', senior: 'Старший модератор' };
const adminOld = (error, re) => re.test(error.message || '') && /function|schema cache|does not exist/i.test(error.message || '');
function controlRatio(n, total) {
  return n == null || total == null || !Number.isFinite(Number(n)) || !Number.isFinite(Number(total)) || Number(total) <= 0
    ? null : Math.max(0, Math.round(Number(n) / Number(total) * 1000) / 10);
}
function controlGauge(label, n, total, display, tone, ring = false) {
  const pct = controlRatio(n, total);
  const p = pct == null ? '—' : pct.toLocaleString('ru-RU', { maximumFractionDigits: 1 }) + '%';
  return h('div', { class: 'control-gauge', dataset: { tone }, vars: { '--fill': Math.min(100, pct || 0) + '%' } },
    h('div', { class: 'control-gauge-title' }, h('b', { text: label }), h('span', { text: p })),
    ring ? h('div', { class: 'control-ring', role: 'img', 'aria-label': label + ': ' + p }, h('b', { text: p })) :
      h('div', { class: 'control-track', role: 'img', 'aria-label': label + ': ' + p }, h('span')),
    h('small', { text: display }));
}
function controlCharts(st, compact = false) {
  const num = n => n == null ? '—' : String(n);
  const pair = (a,b) => num(a) + ' / ' + num(b);
  const cap = (n, limit) => n == null ? '—' : fmtBytes(n) + ' / ' + limit;
  return h('div', { class: 'control-charts' + (compact ? ' compact' : '') },
    h('section', { class: 'control-chart' },
      h('div', { class: 'control-chart-head' }, icon('chart'), h('div', {}, h('h3', { text: 'Активность аудитории' }), h('small', { text: 'Доля от всех зарегистрированных' }))),
      controlGauge('За сутки', st.active_day, st.users, pair(st.active_day, st.users) + ' пользователей', 'mint'),
      controlGauge('За неделю', st.active_week, st.users, pair(st.active_week, st.users) + ' пользователей', 'blue'),
      controlGauge('Новые за неделю', st.new_week, st.users, pair(st.new_week, st.users) + ' пользователей', 'violet')),
    h('section', { class: 'control-chart' },
      h('div', { class: 'control-chart-head' }, icon('archive'), h('div', {}, h('h3', { text: 'Ёмкость хранилища' }), h('small', { text: 'Лимиты из текущей конфигурации админки' }))),
      h('div', { class: 'control-rings' },
        controlGauge('База данных', st.db_bytes, 500e6, cap(st.db_bytes, '500 МБ'), 'violet', true),
        controlGauge('Файлы', st.storage_bytes, 1e9, cap(st.storage_bytes, '1 ГБ'), 'blue', true))),
    compact ? null : h('section', { class: 'control-chart' },
      h('div', { class: 'control-chart-head' }, icon('relay'), h('div', {}, h('h3', { text: 'Инфраструктура' }), h('small', { text: 'Активные подключения из общего числа' }))),
      controlGauge('Узлы', st.nodes_active, st.nodes_total, pair(st.nodes_active, st.nodes_total) + ' узлов', 'mint'),
      controlGauge('TURN', st.turn_active, st.turn_total, pair(st.turn_active, st.turn_total) + ' серверов', 'blue'),
      controlGauge('Успешные звонки за сутки', st.calls_ok_day, st.calls_day, pair(st.calls_ok_day, st.calls_day) + ' звонков', 'gold')));
}
function openAdmin(tab, preset = '') {
  const lvl = modLevel();
  if (!lvl) return openSettings();
  const allTabs = [lvl >= 2 ? ['stats', 'Статистика'] : null, ['users', 'Люди'], lvl === 3 ? ['log', 'Журнал'] : null].filter(Boolean);
  if (!allTabs.some(([v]) => v === tab)) tab = allTabs[0][0];
  const body = h('div', { class: 'admin control-detail' });
  const tabs = allTabs.length > 1 ? segmented(allTabs, tab, (v) => draw(v)) : null;
  const mine = h('p', { class: 'muted mod-mine' });
  if (lvl < 3) {
    mine.textContent = lvl === 2 ? 'Вы — старший модератор' : 'Вы — модератор';
    sb.rpc('admin_users', { p_q: state.people.get(state.me.id)?.username || '', p_limit: 20, p_offset: 0 }).then(({ data }) => {
      const me = (data || []).find((x) => x.id === state.me.id);
      if (me?.mod_until) mine.textContent += ' до ' + fmtWhen(me.mod_until) + ' — потом права пропадут сами';
    });
  }
  const draw = async (v) => {
    tab = v;
    body.replaceChildren(h('p', { class: 'muted', text: 'Загружаю…' }));
    if (v === 'stats') {
      const { data: st, error } = await sb.rpc('admin_stats');
      if (tab !== v) return;
      if (error) return body.replaceChildren(h('p', { class: 'muted', text: adminOld(error, /admin_stats/i) ? 'Админка заработает после обновления сервера (update-15)' : humanError(error) }));
      if (tab !== v) return;
      if (!st) return body.replaceChildren(h('p', { class: 'muted', text: 'Нет данных' }));
      const tile = (ico, tone, label, value, sub) => h('div', { class: 'stat-tile', dataset: { tone } },
        h('div', { class: 'control-metric-label' }, icon(ico), h('small', { text: label })),
        h('b', { text: value == null ? '—' : String(value) }), sub ? h('small', { text: sub }) : null);
      const dbPct = controlRatio(st.db_bytes, 500e6), stPct = controlRatio(st.storage_bytes, 1e9);
      body.replaceChildren(
        h('div', { class: 'control-subhero', dataset: { tone: 'violet' } }, icon('chart'), h('div', {}, h('small', { text: 'DELTA / ANALYTICS' }), h('h3', { text: 'Статистика платформы' }), h('p', { text: 'Актуальный снимок · ' + new Date().toLocaleString('ru-RU') })), h('button', { class: 'btn', type: 'button', text: 'Обновить', onclick: () => draw('stats') })),
        h('div', { class: 'stat-grid control-stat-grid' },
          tile('users','violet','Людей', st.users, `+${st.new_week} за неделю`),
          tile('bolt','mint','Активны за сутки', st.active_day, `за неделю ${st.active_week}`),
          tile('chat','blue','Сообщений', st.messages, `за сутки ${st.messages_day}`),
          tile('chat','pink','Чатов', st.chats, `групп ${st.groups}`),
          tile('archive','violet','База', st.db_bytes == null ? null : fmtBytes(st.db_bytes), `${dbPct ?? '—'}% из 500 МБ`),
          tile('file','blue','Файлы в центре', st.storage_bytes == null ? null : fmtBytes(st.storage_bytes), `${stPct ?? '—'}% из 1 ГБ`),
          tile('relay','mint','Узлы', `${st.nodes_active} / ${st.nodes_total}`, 'работают / всего'),
          tile('screen','blue','TURN', `${st.turn_active} / ${st.turn_total}`, 'работают / всего'),
          tile('phone','gold','Звонков за сутки', st.calls_day, `соединились ${st.calls_ok_day}`),
          tile('shield','pink','Забанено', st.banned)),
        controlCharts(st));
    } else if (v === 'log') {
      const { data, error } = await sb.rpc('mod_log_list', { p_limit: 100 });
      if (tab !== v) return;
      if (error) return body.replaceChildren(h('p', { class: 'muted', text: adminOld(error, /mod_log_list/i) ? 'Журнал заработает после обновления сервера (update-18)' : humanError(error) }));
      const ACT = { ban: 'забанил', unban: 'разбанил', mod_on: 'назначил модератором', mod_off: 'снял модератора' };
      body.replaceChildren(h('div', { class: 'control-subhero', dataset: { tone: 'gold' } }, icon('archive'), h('div', {}, h('small', { text: 'DELTA / AUDIT' }), h('h3', { text: 'Журнал модераторов' }), h('p', { text: 'Последние ' + (data || []).length + ' записей' }))), h('div', { class: 'admin-list' }, ...(data || []).map((l) => h('div', { class: 'log-row', dataset: { tone: l.action === 'ban' ? 'pink' : l.action === 'unban' ? 'mint' : 'gold' } },
        h('span', {}, h('b', { text: '@' + (l.actor || '—') }), ' ' + (ACT[l.action] || l.action) + ' ', h('b', { text: '@' + (l.target || '—') })),
        h('small', { text: fmtWhen(l.created_at) + (l.details ? ' · ' + l.details : '') })))
        .concat(data?.length ? [] : [h('p', { class: 'muted', text: 'Пока пусто: здесь будет видно, кто кого банил и разбанивал' })])));
    } else {
      const q = h('input', { placeholder: 'Ник или имя', autocapitalize: 'off', spellcheck: 'false', value: preset });
      const list = h('div', { class: 'admin-list' });
      let timer = null;
      const load = async () => {
        const { data, error } = await sb.rpc('admin_users', { p_q: q.value.trim().replace(/^@/, ''), p_limit: 100, p_offset: 0 });
        if (error) return list.replaceChildren(h('p', { class: 'muted', text: adminOld(error, /admin_users/i) ? 'Админка заработает после обновления сервера (update-15)' : humanError(error) }));
        for (const u of data || []) if (!state.people.has(u.id)) state.people.set(u.id, { id: u.id, username: u.username, display_name: u.display_name, role: u.role });
        list.replaceChildren(...(data || []).map((u) => h('button', { class: 'admin-user' + (u.banned ? ' banned' : ''), type: 'button', onclick: () => openAdminUser(u) },
          userAvatar(u.id, 'sm'),
          h('span', { class: 'row-text' },
            h('span', { class: 'name-line' }, h('b', { text: u.display_name || u.username }), roleBadge(u.id, true)),
            h('small', { text: '@' + u.username + ' · ' + (u.seen_at ? 'был(а) ' + shortTime(u.seen_at) : 'не заходил(а)') + ' · ' + u.msgs + ' сообщ.' + (u.banned ? ' · ЗАБАНЕН' : '') }))))
          .concat(data?.length ? [] : [h('p', { class: 'muted', text: 'Никого не нашли' })]));
      };
      q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 250); });
      body.replaceChildren(h('div', { class: 'control-subhero', dataset: { tone: 'mint' } }, icon('users'), h('div', {}, h('small', { text: 'DELTA / DIRECTORY' }), h('h3', { text: 'Управление пользователями' }), h('p', { text: 'Роли, права и состояние аккаунтов' }))), h('div', { class: 'control-search' }, icon('search'), q), list);
      load();
    }
  };
  openModal({ title: 'Пользователи' }, lvl < 3 ? mine : null, tabs, body,
    h('button', { class: 'btn btn-block to-settings', type: 'button', text: '← Назад в настройки', onclick: () => openSettings() }));
  draw(tab);
}
function openAdminUser(u) {
  const msg = note();
  const lvl = modLevel();
  const isMe = u.id === state.me.id;
  const theirLvl = u.role === 'creator' ? 3 : u.mod === 'senior' ? 2 : u.mod === 'moderator' ? 1 : 0;
  const refresh = async () => {
    const { data } = await sb.rpc('admin_users', { p_q: u.username, p_limit: 5, p_offset: 0 });
    const fresh = (data || []).find((x) => x.id === u.id);
    if (fresh) Object.assign(u, fresh);
    await loadPerks().catch(() => {});
    renderChats();
    openAdminUser(u);
  };
  const run = async (fn, ok) => {
    const { error } = await fn();
    if (error) return say(msg, humanError(error));
    toast(ok); refresh();
  };
  const KINDS = ['donor', 'tester', 'bronze', 'silver', 'gold', 'plus', 'relay'];
  const granted = new Set(u.badges || []);
  const badgeRows = KINDS.map((kind) => h('div', { class: 'row' },
    h('div', { class: 'row-text' }, h('span', { class: 'name-line' }, badgeEl(kind)), h('small', { text: STATUS_INFO[kind]?.label || BADGE[kind].label })),
    toggle(granted.has(kind), (e) => run(() => sb.rpc('set_badge', { p_username: u.username, p_kind: kind, p_on: e.target.checked }),
      (e.target.checked ? 'Выдан значок ' : 'Убран значок ') + BADGE[kind].label))));
  const roleRow = u.role === 'creator' ? h('p', { class: 'muted', text: 'Создатель' }) : h('div', { class: 'row' },
    h('div', { class: 'row-text' }, h('b', { text: 'Роль «Тестер»' }), h('small', { text: 'Видят все у ника; даёт доступ к тестовым функциям' })),
    toggle(u.role === 'tester', (e) => run(() => sb.rpc('set_role', { p_username: u.username, p_role: e.target.checked ? 'tester' : null }),
      e.target.checked ? 'Теперь тестер' : 'Роль снята')));
  // модератор: выдаёт только создатель, можно на время
  let modBlock = null;
  if (lvl === 3 && u.role !== 'creator') {
    const term = h('select', { 'aria-label': 'Срок' }, ...[[0, 'Без срока'], [30, 'На 30 минут'], [60, 'На 1 час'], [1440, 'На 1 день'], [10080, 'На 7 дней'], [43200, 'На 30 дней']]
      .map(([m, t]) => h('option', { value: String(m), text: t })));
    const give = (level) => run(() => sb.rpc('set_moderator', { p_username: u.username, p_level: level, p_minutes: Number(term.value) || null }),
      level ? MOD_NAME[level] + ' назначен' : 'Права модератора сняты');
    modBlock = h('div', { class: 'ban-box' },
      h('small', { class: 'muted', text: u.mod ? 'Сейчас: ' + MOD_NAME[u.mod] + (u.mod_until ? ' до ' + fmtWhen(u.mod_until) : ' без срока') : 'Сейчас: не модератор' }),
      term,
      h('div', { class: 'inline' },
        h('button', { class: 'btn', type: 'button', text: 'Модератор', onclick: () => give('moderator') }),
        h('button', { class: 'btn', type: 'button', text: 'Старший', onclick: () => give('senior') }),
        u.mod ? h('button', { class: 'btn btn-danger', type: 'button', text: 'Снять', onclick: () => give(null) }) : null),
      h('small', { class: 'muted', text: 'Модератор: список людей, бан на 1–7 дней. Старший: ещё бан навсегда, статистика и бан модераторов.' }));
  }
  const reason = h('input', { placeholder: lvl === 3 ? 'Причина (видно вам и модераторам)' : 'Причина (видят создатель и модераторы)', maxLength: 200 });
  const ban = (days) => {
    if (!confirm(`Забанить @${u.username} ${days ? 'на ' + days + ' дн.' : 'навсегда'}? Он не сможет войти и писать.`)) return;
    run(() => sb.rpc('ban_user', { p_username: u.username, p_days: days, p_reason: reason.value.trim() || null }), 'Забанен');
  };
  const banBlock = isMe || theirLvl >= lvl ? null : u.banned
    ? h('div', { class: 'ban-box' }, h('b', { text: 'Забанен ' + (u.ban_until ? 'до ' + fmtDate(u.ban_until) : 'навсегда') }),
        u.banned_by ? h('small', { text: 'Забанил: @' + u.banned_by }) : null,
        u.ban_reason ? h('small', { text: 'Причина: ' + u.ban_reason }) : null,
        h('button', { class: 'btn btn-block', type: 'button', text: 'Разбанить', onclick: () => run(() => sb.rpc('unban_user', { p_username: u.username }), 'Разбанен') }))
    : h('div', { class: 'ban-box' }, reason,
        h('div', { class: 'inline' },
          h('button', { class: 'btn', type: 'button', text: '1 день', onclick: () => ban(1) }),
          h('button', { class: 'btn', type: 'button', text: '7 дней', onclick: () => ban(7) }),
          lvl >= 2 ? h('button', { class: 'btn', type: 'button', text: '30 дней', onclick: () => ban(30) }) : null,
          lvl >= 2 ? h('button', { class: 'btn btn-danger', type: 'button', text: 'Навсегда', onclick: () => ban(0) }) : null));
  openModal({ title: '@' + u.username },
    h('div', { class: 'profile-head control-user-hero' }, userAvatar(u.id, 'lg'),
      h('div', { class: 'name-line' }, roleBadge(u.id)),
      h('div', { class: 'profile-name', text: u.display_name || u.username })),
    h('div', { class: 'stat-grid small' },
      h('div', { class: 'stat-tile' }, h('small', { text: 'С нами с' }), h('b', { text: fmtDate(u.created_at) })),
      h('div', { class: 'stat-tile' }, h('small', { text: 'Был(а)' }), h('b', { text: u.seen_at ? shortTime(u.seen_at) : '—' })),
      h('div', { class: 'stat-tile' }, h('small', { text: 'Сообщений' }), h('b', { text: String(u.msgs) })),
      h('div', { class: 'stat-tile' }, h('small', { text: 'Узлы / TURN' }), h('b', { text: `${u.nodes} / ${u.turns}` }))),
    lvl === 3 ? section('Роль', roleRow) : null,
    modBlock ? section('Модератор', modBlock) : null,
    lvl === 3 ? section('Значки (выдать вручную)', ...badgeRows) : null,
    banBlock ? section('Бан', banBlock) : !isMe && lvl < 3 ? h('p', { class: 'muted', text: 'Этого человека вы забанить не можете: он равен вам или старше по правам.' }) : null,
    msg,
    h('button', { class: 'btn btn-block', type: 'button', text: '← К списку', onclick: () => openAdmin('users') }));
}

/** Для создателя: поставить себе любые значки (сервер разрешает только себе, донатера — кому угодно) */
function ownBadgesAdmin(msg) {
  const me = state.me.id;
  const KINDS = ['tester', 'bronze', 'silver', 'gold', 'plus', 'relay', 'donor'];
  const rows = KINDS.map((kind) => h('div', { class: 'row' },
    h('div', { class: 'row-text' }, h('span', { class: 'name-line' }, badgeEl(kind)), h('small', { text: STATUS_INFO[kind]?.label || BADGE[kind].label })),
    toggle(badgesOf(me).get(kind) === true, async (e) => {
      const on = e.target.checked;
      e.target.disabled = true;
      const { error } = await sb.rpc('set_badge', { p_username: state.people.get(me)?.username, p_kind: kind, p_on: on });
      e.target.disabled = false;
      if (error) { e.target.checked = !on; return say(msg, humanError(error)); }
      await loadPerks();
      document.querySelectorAll('.profile-head .name-line').forEach((el) => el.replaceWith(h('div', { class: 'name-line' }, roleBadge(me))));
      say(msg, on ? `Значок «${BADGE[kind].label}» поставлен` : `Значок «${BADGE[kind].label}» убран`, 'ok');
    })));
  return section('Мои значки (видно только вам)',
    h('small', { class: 'muted', text: 'Значки, которые вы ставите себе сами. В карточке статуса будет написано «выдан создателем». Заработанные значки так не убрать.' }),
    ...rows);
}

function giftsBlock(msg) {
  const wrap = h('div', { style: { display: 'grid', gap: '10px' } });
  const nick = h('input', { placeholder: 'Ник друга', autocapitalize: 'off', spellcheck: 'false' });
  const draw = async () => {
    const { data } = await sb.from('partner_gifts').select('friend_id, created_at').eq('partner_id', state.me.id).order('created_at', { ascending: true });
    const ids = (data || []).map((g) => g.friend_id);
    await loadPeople(ids);
    wrap.replaceChildren(
      h('div', { class: 'row-text' }, h('b', { text: `Подарить Плюс друзьям: ${ids.length} из 5` }),
        h('small', { text: 'Друзья получают все награды, пока ваш узел в сети' })),
      ...ids.map((uid) => h('div', { class: 'member' }, userAvatar(uid, 'xs'),
        h('div', { class: 'row-text', style: { flex: '1' } }, h('b', { text: nameOf(uid) }), h('small', { text: nickOf(uid) })),
        h('button', { class: 'btn', text: 'Забрать', onclick: async () => {
          const { error } = await sb.rpc('ungift_plus', { p_friend: uid });
          if (error) return say(msg, humanError(error));
          await loadPerks(); draw();
        } }))),
      ids.length < 5 ? h('div', { class: 'inline' }, nick, h('button', { class: 'btn', text: 'Подарить', onclick: async () => {
        const u = nick.value.trim().replace(/^@/, '').toLowerCase();
        if (!u) return;
        const { error } = await sb.rpc('gift_plus', { p_username: u });
        if (error) return say(msg, /not found/i.test(error.message) ? `Не нашли @${u}` : humanError(error));
        nick.value = '';
        say(msg, `@${u} получил Плюс`, 'ok');
        await loadPerks(); draw();
      } })) : null);
  };
  draw();
  return wrap;
}

function topBlock() {
  const wrap = h('div', { style: { display: 'grid', gap: '8px' } }, h('b', { text: 'Лучшие партнёры' }));
  (async () => {
    const { data, error } = await sb.rpc('partner_top');
    if (error) return;
    if (!data?.length) return wrap.append(h('p', { class: 'muted', text: 'Пока никого. Станьте первым — место №1 свободно.' }));
    await loadPeople(data.map((r) => r.user_id));
    wrap.append(...data.map((r, i) => h('div', { class: 'member top-row' + (r.user_id === state.me.id ? ' me' : '') },
      h('span', { class: 'top-place', text: String(i + 1) }),
      userAvatar(r.user_id, 'xs'),
      h('div', { class: 'row-text', style: { flex: '1' } }, h('b', { text: r.display_name || r.username }),
        h('small', { text: `${r.msgs} ${plural(r.msgs, 'сообщение', 'сообщения', 'сообщений')} · ${r.days} ${plural(r.days, 'день', 'дня', 'дней')} в сети` })),
      h('span', { class: 'top-score', text: String(r.score) }))));
  })();
  return wrap;
}

const PARTNER_GUIDE = 'https://github.com/dnestruev/messenger/blob/main/partner/README.md';
const STATUS_LABEL = { active: 'в сети', pending: 'ждёт подтверждения', disabled: 'отключён' };

function networkSection(msg) {
  const body = h('div', { style: { display: 'grid', gap: '10px' } }, h('p', { text: 'Загрузка…' }));
  const isCreator = roleOf(state.me.id) === 'creator';
  (async () => {
    await net.load(true);
    const { data: stats } = await sb.rpc('node_stats');
    const activeCount = net.active().length;
    const list = (stats || []).map((n) => nodeRow(n, isCreator, msg));
    body.replaceChildren(
      h('p', { text: activeCount
        ? `Узлов-партнёров в сети: ${activeCount}. Сообщения и фото хранятся на них в двух копиях — зашифрованными.`
        : 'Узлов-партнёров пока нет: всё хранится на основном сервере.' }),
      ...list,
      h('button', { class: 'btn btn-block', onclick: partnerDialog }, icon('plus'), 'Стать партнёром'));
  })();
  return section(isCreator ? 'Сеть партнёров' : 'Сеть', body);
}

function nodeRow(n, isCreator, msg) {
  const host = n.url.replace('https://', '').replace('.supabase.co', '');
  const info = h('div', { class: 'row-text' },
    h('b', { text: host }),
    h('small', { text: [STATUS_LABEL[n.status] + (n.disabled_reason ? ` (${n.disabled_reason})` : ''),
      n.owner_username ? '@' + n.owner_username : null,
      isCreator && n.reports_24h ? `жалоб за сутки: ${n.reports_24h}` : null].filter(Boolean).join(' · ') }));
  const check = h('button', { class: 'btn', text: 'Проверить', onclick: async () => {
    check.disabled = true;
    say(msg, (await net.health(n.url)) ? `${host}: узел отвечает` : `${host}: узел не отвечает`, 'ok');
    check.disabled = false;
  } });
  const actions = [check];
  if (isCreator) {
    const next = n.status === 'active' ? 'disabled' : 'active';
    actions.push(h('button', { class: 'btn', text: next === 'active' ? 'Включить' : 'Отключить', onclick: async () => {
      if (next === 'active' && !(await net.health(n.url))) return say(msg, 'Узел не отвечает — включать нельзя. Проверьте функцию node у партнёра.');
      const { error } = await sb.rpc('set_node_status', { p_node: n.id, p_status: next });
      if (error) return say(msg, humanError(error));
      openSettings('network');
    } }));
  }
  if (isCreator || n.owner_username === state.people.get(state.me.id)?.username) {
    actions.push(h('button', { class: 'icon-btn', title: 'Удалить узел', onclick: async () => {
      if (!confirm('Удалить узел из сети? Данные с него будут недоступны, если других копий нет.')) return;
      const { error } = await sb.rpc('delete_node', { p_node: n.id });
      if (error) return say(msg, humanError(error));
      openSettings('network');
    } }, icon('trash')));
  }
  return h('div', { class: 'node-row' }, h('span', { class: 'node-dot ' + n.status }), info, h('div', { class: 'node-actions' }, ...actions));
}

function partnerDialog() {
  const url = h('input', { placeholder: 'https://xxxxxxxxxxxxxxxxxxxx.supabase.co', autocapitalize: 'off', spellcheck: 'false', inputmode: 'url' });
  const msg = note();
  const go = h('button', { class: 'btn btn-primary btn-block', text: 'Проверить и отправить заявку' });
  openModal({ title: 'Стать партнёром' },
    h('p', { text: 'Партнёр отдаёт сети свой бесплатный проект Supabase: на нём хранятся зашифрованные копии сообщений и фото. Прочитать или подделать их партнёр не может — всё проверяется по хешам и подписям.' }),
    section('Как подключить узел',
      h('p', {}, '1. Создайте бесплатный проект на supabase.com.'),
      h('p', {}, '2. SQL Editor → выполните файл ', h('b', { text: 'partner/node.sql' }), '.'),
      h('p', {}, '3. Edge Functions → Via Editor → имя ', h('b', { text: 'node' }), ', вставьте ', h('b', { text: 'partner/functions/node/index.ts' }), ', Deploy, затем выключите Verify JWT.'),
      h('p', {}, '4. Вставьте ниже адрес проекта (Project URL).'),
      h('a', { href: PARTNER_GUIDE, target: '_blank', rel: 'noopener', class: 'btn btn-block' }, 'Подробная инструкция и файлы')),
    h('label', { class: 'field' }, h('span', { text: 'Адрес вашего проекта' }), url),
    go, msg);
  go.onclick = async () => {
    const value = url.value.trim().toLowerCase().replace(/\/+$/, '');
    if (!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(value)) return say(msg, 'Адрес должен быть вида https://xxxxxxxxxxxxxxxxxxxx.supabase.co');
    if (value === SUPABASE_URL) return say(msg, 'Это адрес основного сервера — нужен отдельный проект');
    go.disabled = true;
    say(msg, 'Проверяю узел…', 'ok');
    if (!(await net.health(value))) {
      go.disabled = false;
      return say(msg, 'Узел не отвечает. Проверьте, что функция называется node, развёрнута и Verify JWT выключен.');
    }
    const { error } = await sb.rpc('register_node', { p_url: value });
    go.disabled = false;
    if (error) return say(msg, /already/i.test(error.message) ? 'Этот узел уже зарегистрирован' : humanError(error));
    say(msg, 'Заявка отправлена! Узел заработает, когда создатель его подтвердит.', 'ok');
    url.value = '';
  };
}

/* =====================================================================
   Вкладки и страницы
   ===================================================================== */
const THEMES = [['classic', 'Обычная', null], ['dot', 'Dot', null], ['aurora', 'Аврора', null], ['winter', 'Полярная ночь', null], ['paper', 'Бумага', 'plus'], ['neon', 'Неон', 'plus'], ['sunset', 'Закат', 'premium'], ['abyss', 'Бездна', 'premium']];
function tabsList() {
  if (!state.me) return [];
  const lvl = modLevel();
  return [
    ['chats', 'Чаты', 'chat'],
    fortuneActive() ? ['fortune', 'Фортуна', 'slot'] : null,
    ['shop', 'Магазин', 'gem'],
    ['themes', 'Темы', 'palette'],
    lvl ? ['admin', lvl === 3 ? 'Админка' : 'Модерация', 'shield'] : null,
  ].filter(Boolean);
}
function tabCount(id) {
  if (id === 'chats') return [...state.chats.values()].filter((c) => !c.archived && isUnread(c)).length;
  if (id === 'fortune') return fortune.state?.free_left || 0;
  if (id === 'admin') return events.off ? 0 : unseenEvents();
  return 0;
}
function renderTabbar() {
  const bar = $('tabbar');
  if (!bar) return;
  const tabs = tabsList();
  const extra = page.tab === 'settings' || page.tab === 'profile';   // страницы без своей вкладки
  if (page.tab !== 'chats' && !extra && !tabs.some(([id]) => id === page.tab)) { showTab('chats'); return; }
  bar.classList.toggle('no-active', extra);
  bar.style.setProperty('--tabs', tabs.length);
  bar.style.setProperty('--at', Math.max(0, tabs.findIndex(([id]) => id === page.tab)));
  const sig = tabs.map(([id]) => id + tabCount(id)).join() + page.tab;
  if (bar.dataset.sig === sig) return;                     // ничего не поменялось — не трогаем (renderChats зовётся часто)
  bar.dataset.sig = sig;
  bar.replaceChildren(h('span', { class: 'tab-glider', 'aria-hidden': 'true' }), ...tabs.map(([id, label, ico]) => {
    const n = tabCount(id);
    return h('button', { class: 'tab' + (page.tab === id ? ' on' : ''), type: 'button', dataset: { tab: id }, 'aria-current': page.tab === id ? 'page' : null,
      onclick: () => { if (page.tab === id && id === 'chats') { $('chatList').scrollTo({ top: 0, behavior: 'smooth' }); return; } showTab(id, { fresh: page.tab === id }); } },
      h('span', { class: 'tab-ico' }, icon(ico), n ? h('span', { class: 'tab-count' + (id === 'fortune' ? ' gold' : ''), text: n > 99 ? '99+' : String(n) }) : null),
      h('span', { class: 'tab-label', text: label }));
  }));
}
/** Переход по ссылке со страницы: «назад» вернёт туда, откуда пришли */
function goTab(id) { showTab(id, { back: page.tab !== 'chats' && page.tab !== id ? page.tab : null }); }
function pageBack() {
  const root = $('pageView').querySelector('.page-head')?.dataset.root === '1';
  if (!root) return showTab(page.tab, { back: page.back, fresh: true });
  if (page.back) return showTab(page.back);
  showTab(page.tab === 'profile' ? 'settings' : 'chats');
}
function syncBack() {
  const hd = $('pageView').querySelector('.page-head');
  if (!hd) return;
  hd.querySelector('.page-back').hidden = hd.dataset.root === '1' && !page.back && page.tab !== 'settings' && page.tab !== 'profile';
}
/** Где человек был: вкладка, раздел настроек, прокрутка, открытый чат — переживает перезапуск */
function saveNav() {
  if (!state.me) return;
  lsSet('nav:' + state.me.id, JSON.stringify({ tab: page.tab, sub: page.tab === 'settings' ? page.sub : null, scroll: page.tab === 'chats' ? 0 : $('pageView').scrollTop, chat: state.activeId || null, at: Date.now() }));
}
async function restoreNav() {
  let nav = null;
  try { nav = JSON.parse(lsGet('nav:' + state.me.id) || 'null'); } catch {}
  if (!nav || Date.now() - (nav.at || 0) > 7 * 864e5) return;
  if (nav.chat && state.chats.has(nav.chat) && (isDesktop() || nav.tab === 'chats')) await openChat(nav.chat);
  const ok = nav.tab === 'settings' || nav.tab === 'profile' || tabsList().some(([t]) => t === nav.tab);
  if (!ok || nav.tab === 'chats') return;
  showTab(nav.tab);
  if (nav.tab === 'settings' && nav.sub) settingsSub(nav.sub);
  for (const ms of [500, 1500]) setTimeout(() => { if (page.tab === nav.tab) $('pageView').scrollTop = nav.scroll || 0; }, ms);
}
let navTimer = null;
$('pageView').addEventListener('scroll', () => { clearTimeout(navTimer); navTimer = setTimeout(saveNav, 400); }, { passive: true });
addEventListener('pagehide', () => saveNav());
document.addEventListener('visibilitychange', () => { if (document.hidden) saveNav(); });
function showTab(id, opts = {}) {
  const leaving = page.tab, view = $('pageView');
  if (leaving === 'chats' && id !== 'chats') page.scroll = $('messages').scrollTop;   // скрытая лента теряет прокрутку — запомним
  const overlay = !!$('modalRoot').children.length;
  if (leaving !== 'chats' && !overlay) {
    const f = modalOnClose; modalOnClose = null;
    if (f) { f(); delete page.mem[leaving]; }             // экран с «закрытием» (События) не храним — откроется заново
    else if (leaving !== id) page.mem[leaving] = { nodes: [...view.childNodes], scroll: view.scrollTop, root: page.rootTitle, sub: page.sub };
  }
  $('modalRoot').replaceChildren(); modalLocked = false;
  page.tab = id; page.rootTitle = null; page.expectRoot = id !== 'chats'; page.back = opts.back || null;
  document.body.classList.toggle('page-on', id !== 'chats');
  document.body.dataset.tab = id;
  renderTabbar();
  if (id === 'chats') {
    view.replaceChildren();
    if (leaving !== 'chats' && page.scroll != null && state.activeId) $('messages').scrollTop = page.scroll;
    saveNav();
    return;
  }
  if (leaving === 'chats' && news.ui) closeNews();
  const mem = page.mem[id];
  if (mem && (id === 'profile' || (id === 'settings' && !mem.sub)) && !opts.fresh && leaving !== id) {   // свои данные могли поменяться — рисуем заново, место сохраняем
    delete page.mem[id];
    view.replaceChildren(h('div', { class: 'page-loading' }, h('span', { class: 'spinner' })));
    page.sub = null;
    (id === 'profile' ? openProfile : () => openSettings())();
    view.scrollTop = mem.scroll;
    return;
  }
  if (mem && !opts.fresh && leaving !== id && mem.nodes.length) {   // вернулись на вкладку — тот же экран и то же место
    view.replaceChildren(...mem.nodes);
    page.rootTitle = mem.root; page.expectRoot = false; page.sub = mem.sub;
    syncBack();
    view.scrollTop = mem.scroll;
    saveNav();
    return;
  }
  delete page.mem[id];
  page.sub = null;
  view.replaceChildren(h('div', { class: 'page-loading' }, h('span', { class: 'spinner' })));
  ({ fortune: openFortune, shop: () => openShop('shop'), themes: openThemes, admin: openAdminHub, settings: () => openSettings(), profile: openProfile })[id]?.();
}
function openThemes() {
  const grid = h('div', { class: 'theme-grid' });
  const draw = () => grid.replaceChildren(...THEMES.map(([id, name, need], i) => {
    const locked = need === 'plus' ? !prefs.plus : need === 'premium' ? !prefs.premium : false;
    return h('button', { class: 'theme-card' + (prefs.style === id ? ' on' : '') + (locked ? ' locked' : ''), type: 'button', vars: { '--i': i },
      onclick: () => {
        if (locked) return need === 'premium' ? (toast('Тема с Премиумом — он в магазине'), goTab('shop'))
          : toast('Тема с Плюсом: стань партнёром сети или попроси друга-партнёра подарить Плюс (Настройки → Партнёрство)');
        smoothTheme(() => { prefs.style = id; savePrefs(); applyTheme(); }); draw();
      } },
      h('span', { class: 'theme-preview', 'data-style': id, 'data-mode': resolvedMode() },
        h('span', { class: 'tp-top' }, h('i'), h('b')),
        h('span', { class: 'tp-msg tp-theirs' }), h('span', { class: 'tp-msg tp-mine' }), h('span', { class: 'tp-msg tp-theirs short' }),
        h('span', { class: 'tp-input' }, h('i'))),
      h('span', { class: 'theme-name' }, h('b', { text: name }),
        locked ? h('small', { class: 'theme-lock' }, icon('lock'), need === 'plus' ? 'Плюс' : 'Премиум') : prefs.style === id ? h('small', { class: 'theme-on', text: 'Включена' }) : null));
  }));
  draw();
  const blocks = [
    section('Тема', grid),
    section('Режим', segmented([['light', 'Светлая'], ['dark', 'Тёмная'], ['auto', 'Как в системе']], prefs.mode, (v) => smoothTheme(() => { prefs.mode = v; savePrefs(); applyTheme(); draw(); }))),
  ];
  if (prefs.plus) {
    const accents = h('div', { class: 'swatches accent-swatches' });
    const drawAccents = () => accents.replaceChildren(
      h('button', { class: 'swatch none' + (prefs.accent == null ? ' on' : ''), title: 'Как в теме', type: 'button',
        onclick: () => { prefs.accent = null; savePrefs(); applyTheme(); drawAccents(); } }),
      ...[...HUES, 200, 120, 0].map((hh) => h('button', {
        class: 'swatch' + (hh === prefs.accent ? ' on' : ''), vars: { '--h': hh }, title: 'Акцент', type: 'button',
        onclick: () => smoothTheme(() => { prefs.accent = hh; savePrefs(); applyTheme(); drawAccents(); }),
      })));
    drawAccents();
    blocks.push(section('Цвет акцента', h('small', { class: 'muted', text: 'Кнопки и ваши сообщения. Рамка аватарки — в Настройках → Партнёрство.' }), accents));
  } else blocks.push(h('p', { class: 'muted shop-hint', text: 'Свой цвет акцента и темы «Бумага» и «Неон» — с Плюсом, «Закат» и «Бездна» — с Премиумом.' }));
  openModal({ title: 'Темы' }, ...blocks);
}
function openAdminHub() {
  const lvl = modLevel(), creator = lvl === 3, msg = note();
  if (!lvl) return openSettings();
  const item = (ico, title, sub, fn, count) => h('button', { class: 'hub-item', type: 'button', dataset: { tone: ({ bell: 'blue', gem: 'gold', users: 'mint', flask: 'pink', chart: 'violet', archive: 'gold' })[ico] || 'violet' }, onclick: fn },
    h('span', { class: 'hub-ico' }, icon(ico)),
    h('span', { class: 'row-text' }, h('b', { text: title }), h('small', { text: sub })),
    count || null, h('span', { class: 'hub-arrow' }, icon('back')));
  const orders = h('span', { class: 'hub-count', hidden: true });
  const evCount = unseenEvents();
  const pending = h('b', { text: '—' });
  const stats = h('div', { class: 'control-metrics', 'aria-live': 'polite' });
  const status = h('small', { class: 'control-status', text: 'Ожидание данных' });
  const charts = h('div', { class: 'control-chart-wrap' });
  const refresh = h('button', { class: 'btn control-refresh', type: 'button', onclick: () => loadOverview() }, icon('clock'), 'Обновить');
  const metric = (ico, label, value, sub) => h('div', { class: 'control-metric', dataset: { tone: ({ users: 'violet', bolt: 'mint', chat: 'blue', relay: 'mint', phone: 'gold', shield: 'pink' })[ico] } },
    h('div', { class: 'control-metric-label' }, icon(ico), h('span', { text: label })),
    h('b', { text: value == null ? '—' : String(value) }), h('small', { text: sub }));
  const loadOverview = async () => {
    refresh.disabled = true; status.textContent = 'Загрузка…';
    try {
      const { data: st, error } = await sb.rpc('admin_stats');
      if (error || !st) { status.textContent = error ? humanError(error) : 'Нет данных'; return; }
      stats.replaceChildren(
        metric('users', 'Пользователи', st.users, '+' + st.new_week + ' за неделю'),
        metric('bolt', 'Активны за сутки', st.active_day, 'За неделю: ' + st.active_week),
        metric('chat', 'Сообщения', st.messages, 'За сутки: ' + st.messages_day),
        metric('relay', 'Узлы', st.nodes_active + ' / ' + st.nodes_total, 'Активны / всего'),
        metric('phone', 'Звонки за сутки', st.calls_day, 'Соединились: ' + st.calls_ok_day),
        metric('shield', 'Заблокированы', st.banned, 'Пользователи'));
      charts.replaceChildren(controlCharts(st, true));
      status.textContent = 'Обновлено в ' + new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    } catch { status.textContent = 'Не удалось загрузить статистику'; }
    finally { refresh.disabled = false; }
  };
  const heading = (kicker, title) => h('div', { class: 'control-heading' }, h('small', { text: kicker }), h('h3', { text: title }));
  const hero = h('div', { class: 'control-hero' },
    h('div', { class: 'control-hero-top' }, h('span', { class: 'control-eyebrow', text: 'DELTA / CONTROL CENTER' }),
      h('span', { class: 'control-access' }, icon('lock'), creator ? 'Создатель' : lvl === 2 ? 'Старший модератор' : 'Модератор')),
    h('div', { class: 'control-identity' }, userAvatar(state.me.id, 'lg'),
      h('div', {}, h('h2', { text: 'Центр управления' }), h('p', { text: nameOf(state.me.id) + ' · ' + nickOf(state.me.id) }))),
    h('p', { class: 'control-intro', text: creator ? 'Управление платформой, командой и инфраструктурой.' : 'Рабочее пространство команды модерации.' }),
    creator ? h('div', { class: 'control-inbox' },
      h('button', { type: 'button', onclick: () => openShop('orders') }, icon('archive'), h('span', { text: 'Заявки' }), pending),
      !events.off ? h('button', { type: 'button', onclick: () => openEvents() }, icon('bell'), h('span', { text: 'Новые события' }), h('b', { text: String(evCount) })) : null) : null);
  if (creator) Promise.all([sb.rpc('limited_orders_admin', { p_all: false }), sb.rpc('premium_orders_admin'), sb.rpc('fortune_orders_admin', { p_all: false }), sb.rpc('gifts_orders_admin')]).then((rs) => {
    if (rs.some(r => r.error)) return;
    const n = rs.reduce((a, r) => a + (r.data || []).filter((o) => !o.status || o.status === 'pending').length, 0);
    pending.textContent = String(n);
    if (n) { orders.textContent = String(n); orders.hidden = false; }
  }).catch(() => {});
  openModal({ title: creator ? 'Админка' : 'Модерация' },
    h('div', { class: 'control-center' }, hero,
    lvl >= 2 ? h('div', { class: 'control-overview' }, h('div', { class: 'control-toolbar' }, heading('01 / ОБЗОР', 'Состояние платформы'), refresh), stats, charts, status) : null,
    heading('02 / УПРАВЛЕНИЕ', 'Рабочие разделы'),
    h('div', { class: 'hub control-hub' },
      creator && !events.off ? item('bell', 'События', 'Заявки, узлы, TURN, новые люди, баны', () => openEvents(), evCount ? h('span', { class: 'hub-count', text: String(evCount) }) : null) : null,
      creator ? item('gem', 'Заявки', 'Лимитки, Премиум, крутки и подарки — выдать после доната', () => openShop('orders'), orders) : null,
      item('users', 'Люди', creator ? 'Поиск, роли, модераторы, значки, баны' : lvl === 2 ? 'Поиск и баны на любой срок' : 'Поиск и баны на 1–7 дней', () => openAdmin('users')),
      creator ? item('flask', 'Тесты для команды', 'Запустить тест старшим модераторам и тестерам, проверить ответы', () => openExamsAdmin()) : null,
      lvl >= 2 ? item('chart', 'Статистика', 'Люди, сообщения, место, узлы, звонки', () => openAdmin('stats')) : null,
      creator ? item('archive', 'Журнал модераторов', 'Кто кого банил и когда', () => openAdmin('log')) : null),
    creator ? heading('03 / НАСТРОЙКИ', 'Инструменты создателя') : null,
    creator ? h('div', { class: 'control-tools' }, donateAdmin(msg), ownBadgesAdmin(msg)) : null,
    msg));
  if (lvl >= 2) loadOverview();
}

/* =====================================================================
   Подарки (update-29): дарят друг другу, оплата донатом, создатель подтверждает
   ===================================================================== */
const gifts = { off: false, catalog: [] };
const giftName = (kind) => GIFT_INFO[kind]?.name || gifts.catalog.find((k) => k.kind === kind)?.name || 'Подарок';
const giftsOld = (error) => /gift|function|schema cache|does not exist/i.test(error?.message || '');
async function loadGiftCatalog() {
  const { data, error } = await sb.rpc('gifts_catalog');
  if (error) { if (giftsOld(error)) gifts.off = true; return []; }
  gifts.off = false; gifts.catalog = data || [];
  return gifts.catalog;
}
const giftImg = (kind, cls = '') => h('img', { class: 'gift-img ' + cls, src: giftUrl(kind), alt: giftName(kind), draggable: false });
/** Полка подарков в профиле. own — свой профиль: видны и скрытые, можно прятать */
function giftsShelf(uid, own) {
  const box = h('div', { class: 'gift-shelf' }, h('p', { class: 'muted', text: 'Загружаю…' }));
  const sec = section('Подарки', box);
  if (gifts.off) { sec.hidden = true; return sec; }
  sb.rpc('gifts_of', { p_user: uid }).then(async ({ data, error }) => {
    if (error) { sec.hidden = true; if (giftsOld(error)) gifts.off = true; return; }
    const list = data || [];
    if (!list.length) {
      if (!own) { sec.hidden = true; return; }
      box.replaceChildren(h('p', { class: 'muted', text: 'Пока подарков нет. Подарить можно из профиля друга или в Магазине.' }));
      return;
    }
    await loadPeople(list.map((g) => g.sender).filter(Boolean));
    box.replaceChildren(...list.map((g, i) => h('button', { class: 'gift-tile' + (g.hidden ? ' hidden-gift' : ''), type: 'button', vars: { '--i': i }, title: giftName(g.kind), onclick: () => giftView(g, uid, own) },
      giftImg(g.kind), h('small', { text: '№' + g.serial }), g.hidden ? h('span', { class: 'gift-hidden-mark' }, icon('lock')) : null)));
    sec.querySelector('.section-title').textContent = 'Подарки · ' + list.length;
  }).catch(() => { sec.hidden = true; });
  return sec;
}
function giftView(g, uid, own) {
  const from = g.sender ? nameOf(g.sender) + ' ' + nickOf(g.sender) : g.anonymous ? 'Аноним' : '—';
  const close = () => ov.remove();
  const ov = h('div', { class: 'overlay gift-overlay', onclick: (e) => { if (e.target === ov) close(); } },
    h('div', { class: 'modal gift-card', role: 'dialog', 'aria-modal': 'true' },
      h('div', { class: 'gift-stage' }, h('span', { class: 'gift-rays' }), giftImg(g.kind, 'big')),
      h('h3', { class: 'gift-title', text: giftName(g.kind) }),
      h('div', { class: 'gift-serial', text: '№' + g.serial }),
      h('div', { class: 'gift-meta' },
        h('div', { class: 'row' }, h('small', { text: 'От кого' }), h('b', { text: from })),
        h('div', { class: 'row' }, h('small', { text: 'Когда' }), h('b', { text: fmtWhen(g.created_at) }))),
      g.message ? h('div', { class: 'gift-message', text: g.message }) : null,
      h('small', { class: 'muted', text: GIFT_INFO[g.kind]?.about || '' }),
      own ? h('div', { class: 'row' }, h('div', { class: 'row-text' }, h('b', { text: 'Показывать в профиле' }), h('small', { text: 'Скрытый подарок видите только вы' })),
        toggle(!g.hidden, async (e) => {
          const { error } = await sb.rpc('gift_hide', { p_id: g.id, p_hidden: !e.target.checked });
          if (error) { e.target.checked = !e.target.checked; return toast(humanError(error)); }
          g.hidden = !e.target.checked; toast(g.hidden ? 'Подарок скрыт из профиля' : 'Подарок снова в профиле');
          if (page.tab === 'profile') openProfile();
        })) : null,
      !own && uid !== state.me.id ? h('button', { class: 'btn btn-gift btn-block', type: 'button', onclick: () => { close(); giftDialog(state.people.get(uid)?.username); } }, icon('gift'), 'Подарить такой же') : null,
      h('button', { class: 'btn btn-block', type: 'button', text: 'Закрыть', onclick: close })));
  document.body.append(ov);
  const onEsc = (e) => { if (e.key === 'Escape') { close(); removeEventListener('keydown', onEsc, true); } };
  addEventListener('keydown', onEsc, true);
}
/** Карточка «Подарки» на витрине магазина */
function giftsShopCard() {
  if (gifts.off) return null;
  return h('div', { class: 'shop-card gifts-card', role: 'button', tabindex: '0', onclick: (e) => { if (!e.target.closest('.btn')) giftDialog(''); } },
    h('div', { class: 'gifts-card-top' }, giftImg('whisky', 'mini'), h('div', { class: 'row-text' }, h('b', { text: '🎁 Подарки' }), h('small', { text: 'Подари другу — подарок с номером появится у него в профиле' }))),
    h('button', { class: 'btn btn-gift btn-block', type: 'button', onclick: () => giftDialog('') }, icon('gift'), 'Выбрать подарок'));
}
async function giftDialog(toNick = '') {
  const creator = roleOf(state.me.id) === 'creator', url = state.settings.donate_url;
  const cat = (await loadGiftCatalog()).filter((k) => k.active);
  if (gifts.off) return toast('Подарки заработают после обновления сервера');
  if (!cat.length) return toast('Подарков пока нет');
  let pick = cat[0];
  const to = h('input', { value: toNick ? '@' + toNick : '', placeholder: 'Кому: @ник', autocapitalize: 'off', spellcheck: 'false' });
  const text = h('textarea', { rows: 2, maxLength: 200, placeholder: 'Подпись к подарку (необязательно)' });
  const anon = toggle(false, () => {});
  const proof = h('textarea', { rows: 2, maxLength: 300, placeholder: 'Ссылка на донат или: имя в донате, сумма и время' });
  const msg = note();
  const grid = h('div', { class: 'gift-pick-grid' });
  const price = h('b', {});
  const drawGrid = () => {
    grid.replaceChildren(...cat.map((k) => {
      const left = k.total ? Math.max(0, k.total - k.sold) : null;
      return h('button', { class: 'gift-pick' + (k.kind === pick.kind ? ' on' : '') + (left === 0 ? ' sold' : ''), type: 'button', onclick: () => { pick = k; drawGrid(); } },
        giftImg(k.kind), h('b', { text: giftName(k.kind) }), h('small', { text: creator ? 'бесплатно для вас' : rub(k.price) }),
        left != null ? h('small', { class: 'muted', text: left ? `осталось ${left} из ${k.total}` : 'разобраны' }) : null);
    }));
    price.textContent = creator ? 'Для создателя — бесплатно' : 'Стоимость: ' + rub(pick.price);
  };
  drawGrid();
  openModal({ title: 'Подарить' }, grid,
    h('label', { class: 'field' }, h('span', { text: 'Кому' }), to),
    text,
    h('div', { class: 'row' }, h('div', { class: 'row-text' }, h('b', { text: 'Анонимно' }), h('small', { text: 'Ваше имя увидит только получатель' })), anon),
    price,
    creator ? null : h('ol', { class: 'shop-steps' },
      h('li', {}, 'Отправьте донат ровно на эту сумму. ', url ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', text: 'Открыть страницу оплаты' }) : 'Ссылку спросите у @deltaofishal.'),
      h('li', { text: 'В сообщении к донату напишите свой ник.' }),
      h('li', { text: 'Вставьте сюда ссылку или опишите донат — создатель проверит и подарок придёт другу.' })),
    creator ? null : proof,
    msg,
    h('button', { class: 'btn btn-gift btn-block', type: 'button', onclick: async () => {
      const nick = to.value.trim().replace(/^@/, '');
      if (!nick) return say(msg, 'Впишите, кому дарите: @ник');
      if (!creator && proof.value.trim().length < 5) return say(msg, 'Напишите, как найти ваш донат: ссылку или имя и время (от 5 символов)');
      const { error } = await sb.rpc('gift_send', { p_kind: pick.kind, p_to: nick, p_message: text.value.trim() || null, p_anon: anon.querySelector('input').checked, p_proof: creator ? null : proof.value.trim() });
      if (error) return say(msg, humanError(error));
      if (creator) { toast('🎁 Подарок отправлен @' + nick); closeModal(); }
      else { toast('Заявка отправлена — подарок придёт, когда создатель проверит донат'); openShop('mine'); }
    } }, icon('gift'), creator ? 'Подарить' : 'Я оплатил — отправить'),
    h('button', { class: 'btn btn-block', type: 'button', text: 'Назад', onclick: () => closeModal() }));
}
/** Новые подарки мне — красивое окно (раз на подарок) */
async function checkNewGifts() {
  const me = state.me?.id;
  if (!me || gifts.off) return;
  const { data, error } = await sb.rpc('gifts_of', { p_user: me });
  if (error || state.me?.id !== me) { if (giftsOld(error)) gifts.off = true; return; }
  const key = 'gifts-seen:' + me, seen = Number(lsGet(key) || 0), top = Math.max(0, ...(data || []).map((g) => g.id));
  if (!lsGet(key)) { lsSet(key, String(top)); return; }    // первый запуск — старые не показываем
  const fresh = (data || []).filter((g) => g.id > seen);
  lsSet(key, String(top));
  if (!fresh.length) return;
  await loadPeople(fresh.map((g) => g.sender).filter(Boolean));
  const g = fresh[0];
  toast('🎁 Вам подарили «' + giftName(g.kind) + '»' + (fresh.length > 1 ? ` и ещё ${fresh.length - 1}` : '') + (g.sender ? ' — от ' + nameOf(g.sender) : ''));
  giftView(g, me, true);
  if (prefs.sound) ding();
}

/* =====================================================================
   Тесты для команды (update-30): старшие модераторы и тестеры
   ===================================================================== */
const exams = { off: false, list: [], timer: null, cur: null };
const EXAM_ST = { assigned: 'не начал', in_progress: 'проходит', submitted: 'сдал на проверку', timeout: 'время вышло', missed: 'не успел начать', pass: 'СДАЛ ✓', fail: 'ПРОВАЛИЛ ✗' };
const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
function leftText(ms) {
  if (ms <= 0) return '0:00';
  const t = Math.floor(ms / 1000), d = Math.floor(t / 86400), hh = Math.floor(t / 3600) % 24, mm = Math.floor(t / 60) % 60, ss = t % 60;
  return (d ? d + ' д ' : '') + (d || hh ? hh + ':' + String(mm).padStart(2, '0') : String(mm)) + ':' + String(ss).padStart(2, '0');
}
async function loadExams() {
  if (!state.me || exams.off) return;
  const { data, error } = await sb.rpc('exam_mine');
  if (error) { if (/exam|function|schema cache/i.test(error.message || '')) exams.off = true; return; }
  exams.list = (data || []).filter((x) => x.status === 'assigned' || x.status === 'in_progress');
  examPill();
  const fresh = exams.list.find((x) => x.status === 'assigned' && !lsGet('exam-seen:' + x.attempt_id));
  if (fresh) {
    lsSet('exam-seen:' + fresh.attempt_id, '1');
    if (prefs.sound) ding();
    examNotice(fresh);
  }
}
/** Плашка над чатами с обратным отсчётом */
function examPill() {
  document.querySelector('.exam-pill')?.remove();
  clearInterval(exams.timer);
  const x = exams.list[0];
  if (!x) return;
  const txt = h('span', {});
  const pill = h('div', { class: 'exam-pill' + (x.status === 'in_progress' ? ' live' : ''), role: 'button', tabindex: '0', onclick: () => openExam(x) },
    h('span', { class: 'exam-pill-ico' }, icon('flask')), txt);
  const tick = () => {
    const end = x.status === 'in_progress' ? new Date(x.due_at) : new Date(x.deadline), ms = end - Date.now();
    if (ms <= 0) { clearInterval(exams.timer); loadExams(); return; }
    txt.replaceChildren(h('b', { text: x.status === 'in_progress' ? 'Тест идёт · ' : 'Тест «' + x.title + '» · ' }),
      x.status === 'in_progress' ? 'осталось ' : 'начать в течение ', h('b', { class: 'exam-clock', text: leftText(ms) }));
  };
  tick(); exams.timer = setInterval(tick, 1000);
  $('chatList')?.before(pill);
}
function examNotice(x) {
  const close = () => ov.remove();
  const ov = h('div', { class: 'overlay exam-overlay' },
    h('div', { class: 'modal exam-notice', role: 'dialog', 'aria-modal': 'true' },
      h('div', { class: 'exam-notice-ico' }, icon('flask')),
      h('h3', { text: 'Тебе назначен тест' }),
      h('p', { text: `«${x.title}»: ${x.questions} вопросов${x.has_task ? ' + задача с кодом' : ''}. На прохождение — ${x.minutes} мин. Начать нужно до ${fmtWhen(x.deadline)}.` }),
      h('p', { class: 'exam-warn', text: 'Не успел или провалил — вылетаешь из команды. Проверяет создатель.' }),
      h('button', { class: 'btn btn-primary btn-block', type: 'button', text: 'Перейти к тесту', onclick: () => { close(); openExam(x); } }),
      h('button', { class: 'btn btn-block', type: 'button', text: 'Позже', onclick: close })));
  document.body.append(ov);
}
async function openExam(x) {
  if (x.status === 'assigned') {
    return openModal({ title: 'Тест «' + x.title + '»', overlay: true },
      h('p', { text: `${x.questions} вопросов${x.has_task ? ' и задача, где нужно написать код' : ''}.` }),
      h('div', { class: 'exam-rules' },
        h('div', {}, icon('clock'), h('span', { text: `На всё — ${x.minutes} мин. Время пойдёт сразу после «Начать» и не остановится, даже если закрыть приложение.` })),
        h('div', {}, icon('edit'), h('span', { text: 'Ответы сохраняются сами. Кончилось время — отправится то, что успел.' })),
        h('div', {}, icon('shield'), h('span', { text: 'Результат проверяет создатель.' }))),
      h('button', { class: 'btn btn-primary btn-block', type: 'button', text: 'Начать — пошло время', onclick: () => startExam(x.attempt_id) }),
      h('button', { class: 'btn btn-block', type: 'button', text: 'Позже', onclick: () => closeModal() }));
  }
  return startExam(x.attempt_id);
}
async function startExam(aid) {
  const { data, error } = await sb.rpc('exam_start', { p_attempt: aid });
  if (error) { toast(humanError(error)); return loadExams(); }
  const ex = data?.[0];
  if (!ex) return;
  if (ex.status !== 'in_progress') { closeModal(); toast('Тест уже закрыт: ' + (EXAM_ST[ex.status] || ex.status)); return loadExams(); }
  const answers = Array.isArray(ex.answers) ? [...ex.answers] : [];
  const code = h('textarea', { class: 'exam-code', rows: 10, spellcheck: 'false', autocapitalize: 'off', placeholder: 'Пиши код здесь…', value: ex.code || '' });
  code.value = ex.code || '';
  const clock = h('b', { class: 'exam-clock' });
  const saved = h('small', { class: 'muted exam-saved' });
  let saveT = null, done = false;
  const save = async (final = false) => {
    clearTimeout(saveT);
    const { data: st, error: e } = await sb.rpc('exam_save', { p_attempt: aid, p_answers: answers.map((v) => (v == null ? null : v)), p_code: code.value || null, p_final: final });
    if (e) { saved.textContent = humanError(e); return null; }
    saved.textContent = 'Сохранено ' + new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    return st;
  };
  const later = () => { clearTimeout(saveT); saveT = setTimeout(() => save(false), 1200); };
  code.oninput = later;
  const finish = async (auto) => {
    if (done) return; done = true;
    clearInterval(exams.cur); exams.cur = null;
    await save(true);
    closeModal(); loadExams();
    toast(auto ? '⏰ Время вышло — ответы отправлены на проверку' : '✅ Тест сдан. Жди проверки');
  };
  const qs = (ex.questions || []).map((q, i) => h('div', { class: 'exam-q' },
    h('div', { class: 'exam-q-text' }, h('span', { class: 'exam-q-num', text: String(i + 1) }), h('span', { text: q.q })),
    h('div', { class: 'exam-opts' }, ...(q.opts || []).map((o, j) => {
      const id = `ex${aid}-${i}-${j}`;
      const input = h('input', { type: 'radio', name: `ex${aid}-${i}`, id, checked: answers[i] === j });
      input.onchange = () => { answers[i] = j; while (answers.length < (ex.questions || []).length) answers.push(null); later(); };
      return h('label', { class: 'exam-opt', for: id }, input, h('span', { class: 'exam-letter', text: LETTERS[j] }), h('span', { class: 'exam-opt-text', text: o }));
    }))));
  openModal({ title: ex.title, overlay: true, onClose: () => { clearInterval(exams.cur); exams.cur = null; if (!done) save(false); } },
    h('div', { class: 'exam-bar' }, icon('clock'), 'Осталось ', clock, saved),
    ...qs,
    ex.task ? h('div', { class: 'exam-task' }, h('b', { text: 'Практическое задание' }), h('pre', { text: ex.task }), code) : null,
    h('button', { class: 'btn btn-primary btn-block', type: 'button', text: 'Сдать', onclick: () => {
      const empty = (ex.questions || []).filter((_, i) => answers[i] == null).length;
      if (!confirm(empty ? `Без ответа ${empty} вопр. Всё равно сдать?` : 'Сдать тест? Изменить ответы потом нельзя.')) return;
      finish(false);
    } }),
    h('small', { class: 'muted', text: 'Можно свернуть — время всё равно идёт, ответы сохранены.' }));
  const due = new Date(ex.due_at);
  const tick = () => {
    const ms = due - Date.now();
    clock.textContent = leftText(ms);
    clock.classList.toggle('hot', ms < 60000);
    if (ms <= 0) finish(true);
  };
  tick(); clearInterval(exams.cur); exams.cur = setInterval(tick, 1000);
  loadExams();
}
/* ---------- создателю: запуск и проверка ---------- */
async function openExamsAdmin() {
  const [tp, ls] = await Promise.all([sb.rpc('exam_templates_list'), sb.rpc('exams_list')]);
  if (tp.error) return toast(/exam|function|schema cache/i.test(tp.error.message || '') ? 'Тесты заработают после обновления сервера (update-30)' : humanError(tp.error));
  const msg = note();
  const tpl = h('select', {}, ...(tp.data || []).map((t) => h('option', { value: t.code, text: `${t.title} (${t.questions} вопр.)` })));
  const hours = h('input', { type: 'number', min: 1, max: 720, value: 24, inputMode: 'numeric' });
  const mins = h('input', { type: 'number', min: 5, max: 600, value: 40, inputMode: 'numeric' });
  openModal({ title: 'Тесты для команды' },
    section('Запустить тест',
      h('small', { class: 'muted', text: 'Придёт всем старшим модераторам и тестерам: окно-уведомление и плашка с обратным отсчётом.' }),
      h('label', { class: 'field' }, h('span', { text: 'Тест' }), tpl),
      h('div', { class: 'inline' },
        h('label', { class: 'field' }, h('span', { text: 'Начать в течение, часов' }), hours),
        h('label', { class: 'field' }, h('span', { text: 'На прохождение, минут' }), mins)),
      h('button', { class: 'btn btn-primary btn-block', type: 'button', text: 'Запустить', onclick: async () => {
        if (!confirm('Запустить тест? Он сразу придёт всем старшим модераторам и тестерам.')) return;
        const { data, error } = await sb.rpc('exam_launch', { p_template: tpl.value, p_hours: +hours.value || 0, p_minutes: +mins.value || 0 });
        if (error) return say(msg, humanError(error));
        toast('Тест запущен'); openExamResults(data);
      } }), msg),
    section('Свои тесты',
      h('small', { class: 'muted', text: 'Загрузи тест любым файлом (Word, PDF, текст…) или вставь текст — вопросы, варианты и ответы разберутся сами. Потом проверь и отметь правильные.' }),
      h('button', { class: 'btn btn-primary btn-block', type: 'button', onclick: () => openExamImport() }, icon('plus'), 'Загрузить тест'),
      ...(tp.data || []).map((t) => h('div', { class: 'exam-tpl' },
        h('span', { class: 'row-text' }, h('b', { text: t.title }), h('small', { text: t.questions + ' вопр.' })),
        h('button', { class: 'btn', type: 'button', text: 'Изменить', onclick: async () => {
          const { data, error } = await sb.rpc('exam_template_get', { p_code: t.code });
          if (error || !data?.[0]) return toast(humanError(error || { message: 'exam not found' }));
          const d = data[0];
          openExamEditor({ code: d.code, title: d.title, questions: d.questions, key: d.answer_key, task: d.task || '', solution: d.solution || '', used: d.used });
        } })))),
    section('Запущенные', ...(ls.data || []).map((e) => h('button', { class: 'hub-item', type: 'button', onclick: () => openExamResults(e.id) },
      h('span', { class: 'hub-ico' }, icon('flask')),
      h('span', { class: 'row-text' }, h('b', { text: e.title }), h('small', { text: `${fmtWhen(e.created_at)} · проверено ${e.done} из ${e.total}` })),
      e.waiting ? h('span', { class: 'hub-count', text: String(e.waiting) }) : null,
      h('span', { class: 'hub-arrow' }, icon('back')))).concat(ls.data?.length ? [] : [h('p', { class: 'muted', text: 'Пока ни одного' })])));
}
/* ---------- свои тесты: разбор файла и редактор ---------- */
const OPT_LETTERS = 'abcdefабвгде';
/** Разбор текста теста: «1. Вопрос», «a) вариант», «Ключ/Ответы: 1. b)», «Практическое задание», «Пример решения» */
function parseExamText(text) {
  const out = { title: '', questions: [], key: [], task: '', solution: '' };
  let mode = 'q', cur = null;
  const taskLines = [], solLines = [];
  for (const raw of String(text).replace(/\r/g, '').split('\n')) {
    const line = raw.trim();
    if (!line) { if (mode === 'sol') solLines.push(''); else if (mode === 'task') taskLines.push(''); continue; }
    if (/^(ответы|ключ)/i.test(line) || /ответы и решение|ключ к тесту|правильные ответы/i.test(line)) { mode = 'key'; continue; }
    if (/^(пример решения|решение|эталон)/i.test(line)) { mode = 'sol'; continue; }
    if (/^(часть\s*2|практическое задание|практика)/i.test(line)) { mode = 'task'; continue; }
    if (mode === 'sol') { solLines.push(raw.replace(/\s+$/, '')); continue; }
    if (mode === 'key') {
      const m = line.match(/^(\d{1,3})\s*[.)]\s*([a-fа-е])(?=[).:\s]|$)/i);
      if (m) { const i = OPT_LETTERS.indexOf(m[2].toLowerCase()); out.key[+m[1] - 1] = i >= 6 ? i - 6 : i; }
      else if (/^(пример|решение)/i.test(line)) mode = 'sol';
      continue;
    }
    const q = line.match(/^(\d{1,3})\s*[.)]\s+(.+)$/);
    const o = line.match(/^([a-fа-е])\s*[).]\s+(.+)$/i);
    if (mode === 'task') {
      if (/^место для (вашего )?кода/i.test(line)) continue;
      taskLines.push(line); continue;
    }
    if (o && cur) { cur.opts.push(o[2].trim()); continue; }
    if (q) { cur = { q: q[2].trim(), opts: [] }; out.questions.push(cur); continue; }
    if (!out.title && !out.questions.length && !/^(инструкция|фио|часть|выберите)/i.test(line)) { out.title = line.slice(0, 80); continue; }
    if (cur && !cur.opts.length && !/^(часть|выберите)/i.test(line)) cur.q += ' ' + line;
  }
  out.questions = out.questions.filter((x) => x.opts.length >= 2).map((x) => ({ q: x.q.slice(0, 1000), opts: x.opts.slice(0, 6) }));
  out.key = out.questions.map((x, i) => (Number.isInteger(out.key[i]) && out.key[i] < x.opts.length ? out.key[i] : null));
  out.task = taskLines.join('\n').replace(/^\n+|\n+$/g, '').replace(/^Задача:\s*/i, '');
  out.solution = solLines.join('\n').replace(/^\n+|\n+$/g, '');
  return out;
}
function openExamImport() {
  const file = h('input', { type: 'file', hidden: true });
  const text = h('textarea', { rows: 8, placeholder: '…или вставь сюда текст теста:\n\n1. Вопрос\na) вариант\nb) вариант\n\nКлюч:\n1. b)' });
  const msg = note();
  const go = (t) => {
    const d = parseExamText(t);
    if (!d.questions.length) return say(msg, 'Не нашёл вопросов. Нужны строки вида «1. Вопрос» и под ними «a) вариант».');
    openExamEditor({ code: null, title: d.title || 'Новый тест', questions: d.questions, key: d.key, task: d.task, solution: d.solution });
  };
  file.onchange = async () => {
    const f = file.files[0]; file.value = '';
    if (!f) return;
    say(msg, 'Читаю файл…', 'ok');
    try { go(await fileText(f)); } catch (e) { say(msg, e.message || humanError(e)); }
  };
  openModal({ title: 'Загрузить тест' }, file,
    h('button', { class: 'btn btn-primary btn-block', type: 'button', onclick: () => file.click() }, icon('file'), 'Выбрать файл'),
    h('small', { class: 'muted', text: 'Подойдёт любой: Word (.docx, .doc), PDF, OpenOffice (.odt), RTF, страница .html или обычный текст.' }),
    text, msg,
    h('button', { class: 'btn btn-block', type: 'button', text: 'Разобрать текст', onclick: () => go(text.value) }),
    h('button', { class: 'btn btn-block', type: 'button', text: 'Назад к тестам', onclick: () => openExamsAdmin() }));
}
function openExamEditor(m) {
  const msg = note(), title = h('input', { value: m.title, maxLength: 80, placeholder: 'Название теста' });
  const list = h('div', { class: 'exam-edit-list' });
  const task = h('textarea', { rows: 6, maxLength: 5000, placeholder: 'Практическое задание (необязательно)', value: m.task || '' });
  const sol = h('textarea', { class: 'exam-code', rows: 6, maxLength: 20000, spellcheck: 'false', placeholder: 'Эталонное решение (видишь только ты)', value: m.solution || '' });
  task.value = m.task || ''; sol.value = m.solution || '';
  const head = h('small', { class: 'muted' });
  const draw = () => {
    const miss = m.key.filter((k) => k == null).length;
    head.textContent = `${m.questions.length} вопр.` + (miss ? ` · без ответа: ${miss} — нажми на правильный вариант` : ' · у всех отмечен ответ ✓');
    list.replaceChildren(...m.questions.map((q, i) => {
      const qt = h('textarea', { class: 'exam-edit-q', rows: 2, maxLength: 1000, value: q.q });
      qt.value = q.q; qt.oninput = () => { q.q = qt.value; };
      return h('div', { class: 'exam-q edit' + (m.key[i] == null ? ' none' : '') },
        h('div', { class: 'exam-edit-head' }, h('span', { class: 'exam-q-num', text: String(i + 1) }), qt,
          h('button', { class: 'icon-btn', type: 'button', title: 'Удалить вопрос', onclick: () => { m.questions.splice(i, 1); m.key.splice(i, 1); draw(); } }, icon('trash'))),
        h('div', { class: 'exam-opts' }, ...q.opts.map((o, j) => h('button', { class: 'exam-opt' + (m.key[i] === j ? ' right' : ''), type: 'button', onclick: () => { m.key[i] = j; draw(); } },
          h('span', { class: 'exam-letter', text: LETTERS[j] }), h('span', { class: 'exam-opt-text', text: o }),
          m.key[i] === j ? h('small', { class: 'exam-mark', text: '✓ правильный' }) : null))));
    }));
  };
  draw();
  openModal({ title: m.code ? 'Изменить тест' : 'Новый тест' },
    h('label', { class: 'field' }, h('span', { text: 'Название' }), title), head, list,
    h('label', { class: 'field' }, h('span', { text: 'Задача с кодом' }), task),
    h('label', { class: 'field' }, h('span', { text: 'Эталонное решение' }), sol),
    msg,
    h('button', { class: 'btn btn-primary btn-block', type: 'button', text: 'Сохранить тест', onclick: async () => {
      const miss = m.key.findIndex((k) => k == null);
      if (miss >= 0) return say(msg, `У вопроса ${miss + 1} не отмечен правильный ответ`);
      const { error } = await sb.rpc('exam_template_save', { p_code: m.code, p_title: title.value.trim(), p_questions: m.questions, p_key: m.key, p_task: task.value, p_solution: sol.value });
      if (error) return say(msg, humanError(error));
      toast('Тест сохранён — его можно запускать'); openExamsAdmin();
    } }),
    m.code && !m.used ? h('button', { class: 'btn btn-danger btn-block', type: 'button', text: 'Удалить тест', onclick: async () => {
      if (!confirm('Удалить тест «' + m.title + '»?')) return;
      const { error } = await sb.rpc('exam_template_delete', { p_code: m.code });
      if (error) return say(msg, humanError(error));
      openExamsAdmin();
    } }) : null,
    h('button', { class: 'btn btn-block', type: 'button', text: 'Назад к тестам', onclick: () => openExamsAdmin() }));
}
async function openExamResults(eid) {
  const { data, error } = await sb.rpc('exam_results', { p_exam: eid });
  if (error) return toast(humanError(error));
  await loadPeople((data || []).map((r) => r.user_id));
  openModal({ title: 'Результаты' },
    h('small', { class: 'muted', text: 'Нажми на человека — увидишь его ответы рядом с правильными и код задачи.' }),
    ...(data || []).map((r) => h('button', { class: 'exam-row st-' + r.status, type: 'button', onclick: () => openExamAttempt(r.attempt_id, eid) },
      userAvatar(r.user_id, 'sm'),
      h('span', { class: 'row-text' }, h('b', { text: '@' + r.username }), h('small', { text: (r.mod_level === 'senior' ? 'старший модератор' : '') + (r.mod_level === 'senior' && r.role === 'tester' ? ' · ' : '') + (r.role === 'tester' ? 'тестер' : '') })),
      r.score != null ? h('span', { class: 'exam-score', text: `${r.score}/${r.questions}` }) : null,
      h('span', { class: 'exam-chip', text: EXAM_ST[r.status] || r.status }))).concat(data?.length ? [] : [h('p', { class: 'muted', text: 'Некому было сдавать: нет ни старших модераторов, ни тестеров' })]),
    h('button', { class: 'btn btn-block', type: 'button', text: 'Назад к тестам', onclick: () => openExamsAdmin() }));
}
async function openExamAttempt(aid, eid) {
  const { data, error } = await sb.rpc('exam_attempt_detail', { p_attempt: aid });
  if (error || !data?.[0]) return toast(humanError(error || { message: 'exam not found' }));
  const d = data[0], key = d.answer_key || [], ans = d.answers || [], msg = note();
  const why = h('input', { maxLength: 300, placeholder: 'Комментарий (необязательно)', value: d.note || '' });
  const verdict = async (pass, strip) => {
    if (strip && !confirm(`@${d.username} провалил — снять роль тестера и права модератора?`)) return;
    const { error: e } = await sb.rpc('exam_verdict', { p_attempt: aid, p_pass: pass, p_strip: strip, p_note: why.value });
    if (e) return say(msg, humanError(e));
    toast(pass ? '@' + d.username + ' — сдал' : '@' + d.username + ' — провалил' + (strip ? ', права сняты' : ''));
    if (strip) { await loadPerks().catch(() => {}); renderChats(); }
    openExamResults(eid);
  };
  openModal({ title: '@' + d.username },
    h('div', { class: 'exam-summary' },
      h('span', { class: 'exam-chip big st-' + d.status, text: EXAM_ST[d.status] || d.status }),
      d.started_at ? h('b', { class: 'exam-score big', text: `${d.score} из ${key.length}` }) : null,
      h('small', { class: 'muted', text: d.started_at ? 'Начал ' + fmtWhen(d.started_at) + (d.submitted_at ? ' · сдал ' + fmtWhen(d.submitted_at) : '') : 'Не начинал' })),
    ...(d.questions || []).map((q, i) => {
      const got = ans[i], right = key[i];
      return h('div', { class: 'exam-q review ' + (got == null ? 'none' : got === right ? 'ok' : 'bad') },
        h('div', { class: 'exam-q-text' }, h('span', { class: 'exam-q-num', text: String(i + 1) }), h('span', { text: q.q })),
        h('div', { class: 'exam-opts' }, ...(q.opts || []).map((o, j) => h('div', { class: 'exam-opt' + (j === right ? ' right' : '') + (j === got && got !== right ? ' wrong' : '') + (j === got ? ' picked' : '') },
          h('span', { class: 'exam-letter', text: LETTERS[j] }), h('span', { class: 'exam-opt-text', text: o }),
          j === right ? h('small', { class: 'exam-mark', text: j === got ? '✓ его ответ' : '✓ правильный' }) : j === got ? h('small', { class: 'exam-mark', text: '✗ его ответ' }) : null))),
        got == null ? h('small', { class: 'muted', text: 'Без ответа' }) : null);
    }),
    d.task ? h('div', { class: 'exam-task' }, h('b', { text: 'Задача' }), h('pre', { text: d.task }),
      h('b', { text: 'Его код' }), d.code ? h('pre', { class: 'exam-code-view', text: d.code }) : h('p', { class: 'muted', text: 'Код не написал' }),
      d.solution ? h('details', { class: 'exam-solution' }, h('summary', { text: 'Эталонное решение' }), h('pre', { class: 'exam-code-view', text: d.solution })) : null) : null,
    section('Решение', why, msg,
      h('div', { class: 'shop-actions' },
        h('button', { class: 'btn btn-primary', type: 'button', text: 'Сдал ✓', onclick: () => verdict(true, false) }),
        h('button', { class: 'btn', type: 'button', text: 'Провалил', onclick: () => verdict(false, false) })),
      h('button', { class: 'btn btn-danger btn-block', type: 'button', text: 'Провалил — снять роль и права', onclick: () => verdict(false, true) }),
      d.verdict ? h('small', { class: 'muted', text: 'Уже оценён: ' + EXAM_ST[d.verdict] + '. Можно поменять.' }) : null),
    h('button', { class: 'btn btn-block', type: 'button', text: 'Назад к результатам', onclick: () => openExamResults(eid) }));
}

async function signOut() {
  await setupPush(false).catch(() => {});
  await nativeUnregister();
  await E2E.store.del('me:' + state.me.id).catch(() => {});   // на этом устройстве при следующем входе понадобится код
  await sb.auth.signOut({ scope: 'local' });                  // только это устройство: по умолчанию supabase выкидывает со ВСЕХ
}

function deleteAccountDialog(username) {
  const confirmInput = h('input', { placeholder: username, autocapitalize: 'off', spellcheck: 'false' });
  const msg = note();
  openModal({ title: 'Удалить аккаунт' },
    h('p', { text: 'Удалятся профиль, все ваши сообщения, ключи и личные чаты. Отменить это нельзя.' }),
    h('label', { class: 'field' }, h('span', { text: `Введите свой ник «${username}», чтобы подтвердить` }), confirmInput),
    msg,
    h('button', { class: 'btn btn-danger btn-block', text: 'Удалить навсегда', onclick: async () => {
      if (confirmInput.value.trim().toLowerCase() !== username) return say(msg, 'Ник не совпадает');
      await setupPush(false).catch(() => {});
      await cleanAvatarFolder(null, state.people.get(state.me.id)?.avatar_path);   // фото лежит в открытой корзине — убираем до удаления
      const { error } = await sb.rpc('delete_account');
      if (error) return say(msg, humanError(error));
      await E2E.store.del('me:' + state.me.id).catch(() => {});
      await sb.auth.signOut();
    } }));
}

/* =====================================================================
   Старт
   ===================================================================== */
const { data: { session } } = await sb.auth.getSession();
if (!session) $('auth').hidden = false;
