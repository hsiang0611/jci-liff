/**
 * app.js — 龍井青商會員專區（LIFF 單頁應用）
 *
 * 結構：
 *   狀態 S → render() 依網址 #/路徑 選擇畫面 → 輸出 HTML
 *   點擊、送出表單用事件委派（data-act / data-form / data-go）
 *   所有顯示的文字都先經過 esc() 跳脫，避免 XSS
 */
(function () {
  'use strict';

  var CFG = window.APP_CONFIG || {};

  /**
   * 版本：每次更新前端時改這裡，並同步改 index.html 所有的 ?v=。
   * 後端（Apps Script）也有修改時，再把 Schema.gs 的 APP_VERSION 與下面的 MIN_BACKEND_VERSION 改成同一個值；
   * 只改前端畫面時不用動後端，也不會出現「後端還是舊版本」。
   */
  var APP_VERSION = '2026.12.29.2';
  var MIN_BACKEND_VERSION = '2026.12.29.2';
  window.APP_VERSION = APP_VERSION;

  /**
   * index.html 要求的版本（app.js?v=…）。跟上面的 APP_VERSION 不同，代表手機拿到的是暫存的舊 app.js，
   * 常見原因是網站檔案分兩次上傳（先傳 index.html、隔一兩分鐘才傳 js）。啟動時會自動重新下載一次。
   */
  var REQUESTED_VERSION = (function () {
    try {
      var m = /[?&]v=([^&#]+)/.exec(document.currentScript ? document.currentScript.src : '');
      return m ? decodeURIComponent(m[1]) : '';
    } catch (e) { return ''; }
  })();

  /**
   * 「同意顯示電話於通訊錄」條文。要修改文字就改這裡，每一項一行。
   * 修改後建議同時更新 PHONE_TERMS_VERSION，讓已同意的會員下次打開時重新閱讀。
   */
  var PHONE_TERMS_VERSION = '2026-11';
  var PHONE_TERMS = [
    ['蒐集目的', '為便利本會會友間聯繫會務、活動與交流，本會將您同意公開的手機號碼與 Email 顯示於會員專區的「會員通訊錄」。電話與 Email 可以分別選擇是否公開。'],
    ['查閱對象', '僅限已完成 LINE 綁定、且角色具有「查看通訊錄」權限的本會會友（例如會員、幹部、特友）可以查閱；訪客、預備會員及未綁定者無法查閱。'],
    ['使用限制', '會友查閱後，僅得用於本會會務與活動聯繫，不得轉作商業行銷、提供第三人、或公開張貼於網路及群組。'],
    ['保存期間', '自您同意之日起，至您撤回同意、會籍終止或帳號停用為止。'],
    ['您的權利', '您可以隨時在「我的資料」分別撤回電話或 Email 的公開，撤回後通訊錄立即不再顯示。您也可以向秘書處請求查詢、更正或刪除您的個人資料。'],
    ['未同意時', '您的姓名、職稱、公司等資料仍會顯示於通訊錄，但不顯示您未同意公開的電話與 Email。活動報名時留給主辦單位的電話，僅供該活動聯繫使用，不受本同意影響。'],
    ['資料保護', '本會依個人資料保護法妥善保管會員資料，不會將您的資料提供給本會以外的單位。本說明如有修改，會在會員專區公告並請您重新確認。']
  ];

  var $app = document.getElementById('app');
  var $tabbar = document.getElementById('tabbar');
  var $toast = document.getElementById('toast');
  var $layer = document.getElementById('layer');

  var S = {
    ready: false, demo: false,
    me: null, roles: [], events: [], news: [], categories: { event: [], news: [] },
    pendingCount: 0, friend: null, docs: [], birthdays: [], industries: [],
    polls: [], catColors: { event: {}, news: {} }, meetingCategories: ['例會'],
    evView: pref('jci.evView') === 'month' ? 'month' : 'list', calMonth: 0, calDay: 0, dirTab: 'people',
    updateNeeded: false, backendOld: false, serverVersion: '', stale: false,
    auditQuery: '', duesYear: 0, duesFilter: '', duesQuery: '', attTab: 'members',
    cache: {},
    dirIndustry: '', attYear: 0, checkinDone: {},
    evFilter: 'upcoming', newsCat: '', dirQuery: '', memQuery: '', memFilter: '',
    bindResult: null,
    push: null,
    meetingsInfo: { count: 0, latest: null }, mtQuery: '', mtDraft: null, duesClasses: [], duesMeta: null, spQuery: ''
  };
  /** 個人偏好（例如活動用列表或月曆），存在這支手機；讀不到就用預設值 */
  function pref(key, value) {
    try {
      if (value === undefined) return window.localStorage.getItem(key);
      window.localStorage.setItem(key, value);
    } catch (e) { /* 無痕模式等情況，忽略 */ }
    return null;
  }

  var loading = {};
  var lastPath = null;
  var navDepth = 0;

  /* ═════════════ 小工具 ═════════════ */

  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /** 純文字 → 段落 HTML；網址自動變成連結 */
  function richText(s) {
    var html = esc(s).replace(/(https?:\/\/[^\s<]+)/g, function (u) {
      return '<a href="' + u + '" data-ext>' + u + '</a>';
    });
    return html.split(/\n{2,}/).map(function (p) { return '<p>' + p.replace(/\n/g, '<br>') + '</p>'; }).join('');
  }

  function excerpt(s, n) {
    s = String(s || '').replace(/\s+/g, ' ').trim();
    return s.length > n ? s.slice(0, n) + '…' : s;
  }

  var WD = ['日', '一', '二', '三', '四', '五', '六'];
  function pad(n) { return (n < 10 ? '0' : '') + n; }

  /** ISO → 台灣時間各欄位（台灣無日光節約，固定 +8） */
  function tp(iso) {
    if (!iso) return null;
    var d = new Date(iso);
    if (isNaN(d.getTime())) return null;
    var t = new Date(d.getTime() + 8 * 3600000);
    return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), w: t.getUTCDay(),
      hm: pad(t.getUTCHours()) + ':' + pad(t.getUTCMinutes()), ms: d.getTime(),
      day: Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()) };
  }
  function fmtMD(iso) { var t = tp(iso); return t ? t.m + '/' + t.d + '（' + WD[t.w] + '）' : ''; }
  function fmtDT(iso) { var t = tp(iso); return t ? fmtMD(iso) + t.hm : ''; }
  function fmtDate(iso) { var t = tp(iso); return t ? t.y + '/' + t.m + '/' + t.d : ''; }
  function fmtWhen(start, end) {
    var a = tp(start), b = tp(end);
    if (!a) return '時間另行通知';
    if (!b) return fmtDT(start);
    if (a.day === b.day) return fmtMD(start) + a.hm + '–' + b.hm;
    return fmtDT(start) + ' 至 ' + fmtDT(end);
  }
  function relDays(iso) {
    var t = tp(iso);
    if (!t) return '';
    var n = Math.round((t.day - tp(new Date().toISOString()).day) / 86400000);
    if (n === 0) return '今天';
    if (n === 1) return '明天';
    if (n === 2) return '後天';
    if (n > 0) return '還有 ' + n + ' 天';
    if (n === -1) return '昨天';
    return (-n) + ' 天前';
  }
  function toInput(iso) {
    var t = tp(iso);
    return t ? t.y + '-' + pad(t.m) + '-' + pad(t.d) + 'T' + t.hm : '';
  }
  function fromInput(v) {
    return v ? new Date(v + ':00+08:00').toISOString() : '';
  }
  function isPast(ev) {
    var end = Date.parse(ev.end || ev.start);
    return !isNaN(end) && end < Date.now();
  }

  var CAT_COLOR = {
    '例會': '#0567B1', '理監事會': '#4B4FA8', '訓練': '#1B8A5A', '公益服務': '#E8590C',
    '聯誼': '#C2407A', '國際交流': '#0E8C8C', '會務公告': '#0567B1', '活動花絮': '#E8590C',
    '會員動態': '#1B8A5A', '國際青商': '#0E8C8C'
  };
  /** 類別顏色：先用「類別」工作表設定的顏色，沒設定的依名稱固定配一個顏色 */
  var CAT_PALETTE = ['#0567B1', '#4B4FA8', '#1B8A5A', '#E8590C', '#C2407A', '#0E8C8C', '#8E5BB5', '#6E7B8B', '#B7791F'];
  function catColor(cat) {
    var c = S.catColors || {};
    var v = (c.event && c.event[cat]) || (c.news && c.news[cat]) || CAT_COLOR[cat];
    if (v) return v;
    if (!cat || cat === '其他') return '#8A94A3';
    var h = 0;
    for (var i = 0; i < cat.length; i++) h = (h * 31 + cat.charCodeAt(i)) >>> 0;
    return CAT_PALETTE[h % CAT_PALETTE.length];
  }
  function catTag(cat) {
    return '<span class="cat" style="--c:' + esc(catColor(cat)) + '">' + esc(cat || '其他') + '</span>';
  }

  /** 姓名依筆畫排序（繁體中文排序規則：先比姓氏筆畫，同姓再比下一個字） */
  var nameCollator = window.Intl && Intl.Collator ? new Intl.Collator('zh-Hant-TW') : null;
  function byName(a, b) {
    var x = String(a.name || ''), y = String(b.name || '');
    return nameCollator ? nameCollator.compare(x, y) : x.localeCompare(y);
  }
  /** 先依角色等級（高到低），同等級照權限表的角色順序，再依姓名筆畫 */
  function byLevelThenName(a, b) {
    return ((b.level || 0) - (a.level || 0)) || (roleRank(a.role) - roleRank(b.role)) || byName(a, b);
  }
  function roleRank(name) {
    for (var i = S.roles.length - 1; i >= 0; i--) if (S.roles[i].role === name) return S.roles.length - 1 - i;
    return S.roles.length;
  }

  function roleLevel(name) {
    for (var i = 0; i < S.roles.length; i++) if (S.roles[i].role === name) return S.roles[i].level;
    return 0;
  }
  /** 角色由高到低（同等級照權限表順序） */
  function rolesDesc() { return S.roles.slice().reverse(); }
  /** 同一個等級的角色名稱，例如 理事、監事 */
  function levelNames(level) {
    return rolesDesc().filter(function (r) { return r.level === level; }).map(function (r) { return r.role; });
  }
  /** 可見對象顯示文字：公開／理事、監事以上／最高等級不加「以上」 */
  function levelLabel(level) {
    if (!level) return '公開';
    var top = S.roles.some(function (r) { return r.level > level; });
    return levelNames(level).join('、') + (top ? '以上' : '');
  }
  function audienceLabel(role) {
    var lv = roleLevel(role);
    return lv === 0 ? '公開' : levelLabel(lv);
  }
  /** 依等級分組的下拉選項（同等級只出現一次）：value 用選中的角色或該等級第一個角色 */
  function levelOptions(list, selected, labelFn) {
    var seen = {}, out = [];
    list.forEach(function (r) {
      if (seen[r.level]) return;
      seen[r.level] = true;
      var names = levelNames(r.level);
      var hit = names.indexOf(selected) >= 0;
      out.push('<option value="' + esc(hit ? selected : names[0]) + '"' + (hit ? ' selected' : '') + '>' + esc(labelFn(r.level)) + '</option>');
    });
    return out.join('');
  }
  function roleInfo(name) {
    for (var i = 0; i < S.roles.length; i++) if (S.roles[i].role === name) return S.roles[i];
    return null;
  }
  function isOfficerRole(name) { var r = roleInfo(name); return !!(r && r.officer); }
  /** 幹部名單用的職稱：自訂職稱優先，沒有就用幹部角色名稱；不是幹部回傳空字串（與後端 officerTitle_ 相同） */
  function officerTitleOf(m) {
    var t = m.title || '', tr = roleInfo(t);
    if (t && GENERAL_TITLES.indexOf(t) < 0 && (!tr || tr.officer)) return t;
    return isOfficerRole(m.role) ? m.role : '';
  }
  var GENERAL_TITLES = ['夫人', '前會長', '會友', '新會友', '見習會友', '青商二代', 'OB會友'];   // 一般會員的職稱，不算幹部（與後端相同）
  var ROLE_TO_TITLE = { '會員': '會友', '預備會員': '見習會友', '特友': 'OB會友' };
  /** 角色已經顯示時，職稱跟角色同義就不重複 */
  function extraTitle(title, role) { return title && title !== role && title !== ROLE_TO_TITLE[role] ? title : ''; }
  function perm(k) { return !!(S.me && S.me.perms && S.me.perms[k]); }
  /** 有推播權限、且後端已連接 LINE 官方帳號 */
  function canPush() { return perm('push') && S.pushReady; }
  function anyAdmin() {
    return canPush() || perm('eventManage') || perm('newsManage') || perm('memberManage');
  }

  var ICONS = {
    home: 'M3.5 10.5 12 3.5l8.5 7V20a1 1 0 0 1-1 1H15v-6H9v6H4.5a1 1 0 0 1-1-1z',
    calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
    news: 'M4 10v4a1 1 0 0 0 1 1h2l5 4V5L7 9H5a1 1 0 0 0-1 1zM15.5 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12',
    book: '<path d="M5.5 4h11a2 2 0 0 1 2 2v14h-11a2 2 0 0 1-2-2z"/><circle cx="12" cy="10" r="2.5"/><path d="M8.5 16.5a3.5 3.5 0 0 1 7 0"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 21a7.5 7.5 0 0 1 15 0"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.2 2"/>',
    pin: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
    heart: 'M12 20.2s-7.6-4.7-7.6-10.1A4.1 4.1 0 0 1 12 7.8a4.1 4.1 0 0 1 7.6 2.3c0 5.4-7.6 10.1-7.6 10.1z',
    coin: '<circle cx="12" cy="12" r="9"/><path d="M14.6 9.4c-.5-.9-1.5-1.4-2.6-1.4-1.5 0-2.6.8-2.6 2s1 1.7 2.6 2 2.6.9 2.6 2.1-1.1 2-2.6 2c-1.1 0-2.1-.5-2.6-1.4M12 6.5V8M12 16v1.5"/>',
    flag: 'M5.5 21V4M5.5 4h11l-2 4 2 4h-11',
    users: '<circle cx="9" cy="8.5" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 5a3.5 3.5 0 0 1 0 7M18 14.2a6.5 6.5 0 0 1 3.5 5.8"/>',
    eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    phone: 'M6 3.5h3l1.8 4.6-2.3 1.4a11 11 0 0 0 6 6l1.4-2.3 4.6 1.8v3a2 2 0 0 1-2 2A16.5 16.5 0 0 1 4 5.5a2 2 0 0 1 2-2z',
    mail: '<rect x="3" y="5.5" width="18" height="13" rx="2"/><path d="m3.5 7 8.5 6 8.5-6"/>',
    share: '<circle cx="18" cy="5.5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="18.5" r="2.5"/><path d="m8.2 10.8 7.6-4.1M8.2 13.2l7.6 4.1"/>',
    back: 'M15 5l-7 7 7 7',
    next: 'M9 5l7 7-7 7',
    plus: 'M12 5v14M5 12h14',
    minus: 'M5 12h14',
    send: '<path d="M21 3 3 10.5l7 3 3 7.5z"/><path d="M10 13.5 21 3"/>',
    check: 'M4.5 12.5l5 5L20 7',
    close: 'M6 6l12 12M18 6 6 18',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
    userplus: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M19 8v6M16 11h6"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
    copy: '<rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2"/><path d="M15.5 8.5V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v9.5a1 1 0 0 0 1 1h3.5"/>',
    pinned: 'M9 3.5h6l-1 5.5 3 3H7l3-3zM12 12v8.5',
    refresh: 'M20 11.5A8 8 0 1 1 17.7 6M20 4.5v5h-5',
    shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
    pulse: 'M3 12h4l2.5-6 4 12 2.5-6H21',
    link: 'M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
    trash: 'M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13',
    chat: 'M12 4.5c5 0 9 3 9 6.8s-4 6.8-9 6.8c-.8 0-1.6-.1-2.3-.2L5 20l.9-3.4C4.2 15.4 3 13.5 3 11.3 3 7.5 7 4.5 12 4.5z',
    inbox: '<path d="M3.5 13 6.5 5h11l3 8v6.5h-17z"/><path d="M3.5 13h5l1.5 2.5h4l1.5-2.5h5"/>',
    map: '<path d="M9 4.5 3.5 6.5v13L9 17.5l6 2 5.5-2v-13L15 6.5z"/><path d="M9 4.5v13M15 6.5v13"/>',
    qr: '<rect x="3.5" y="3.5" width="7" height="7" rx="1"/><rect x="13.5" y="3.5" width="7" height="7" rx="1"/><rect x="3.5" y="13.5" width="7" height="7" rx="1"/><path d="M13.5 13.5h3v3h-3zM18.5 13.5h2M20.5 16.5v4h-4M13.5 19.5v1"/>',
    doc: '<path d="M6 3.5h8l4.5 4.5v12.5H6z"/><path d="M14 3.5V8h4.5M9 12.5h6M9 16h6"/>',
    cake: '<path d="M4 20.5h16M5 20.5v-6a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v6"/><path d="M5 16.5c1.5 1.4 2.5 1.4 4 0s2.5-1.4 4 0 2.5 1.4 4 0M12 12.5v-3M12 6.5c-.8-1-1.2-2-.2-3 1.1 1 .7 2 .2 3z"/>',
    camera: '<path d="M4 8.5h3.5l1.5-2.5h6l1.5 2.5H20v11H4z"/><circle cx="12" cy="14" r="3.5"/>',
    calplus: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4M12 12.5v5M9.5 15h5"/>',
    briefcase: '<rect x="3.5" y="7.5" width="17" height="12" rx="2"/><path d="M9 7.5V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2.5M3.5 12.5h17"/>',
    leave: '<circle cx="12" cy="12" r="9"/><path d="M9 9l6 6M15 9l-6 6"/>',
    chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
    checkcircle: '<circle cx="12" cy="12" r="9"/><path d="m8 12.5 2.8 2.8L16.5 9.5"/>',
    scan: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M4 12h16"/>',
    list: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01',
    vote: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',
    gift: '<rect x="3.5" y="8.5" width="17" height="4" rx="1"/><path d="M5 12.5v8h14v-8M12 8.5v12M12 8.5C10.5 5 6.5 4.5 6.5 7S10 8.5 12 8.5zM12 8.5c1.5-3.5 5.5-4 5.5-1.5S14 8.5 12 8.5z"/>',
    store: '<path d="M4 9.5 5.5 4.5h13L20 9.5M4 9.5h16M4 9.5a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0M5 11.5V20h14v-8.5M10 20v-5h4v5"/>',
    award: '<circle cx="12" cy="9" r="5.5"/><path d="M8.6 13.4 7 21l5-2.5 5 2.5-1.6-7.6"/>',
    swap: 'M4 8h14l-3.5-3.5M20 16H6l3.5 3.5',
    minutes: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 3h6v2.5H9zM8.5 10h7M8.5 13.5h7M8.5 17h4"/>',
    up: 'M12 19V5M5.5 11.5 12 5l6.5 6.5',
    down: 'M12 5v14M5.5 12.5 12 19l6.5-6.5',
    wand: '<path d="m4 20 10.5-10.5M14.5 9.5l2-2M16 3.5v2M20.5 8h-2M18.5 5.5l1.5-1.5M18.5 10.5l1.5 1.5M12.5 3.5l1 1.5"/>'
  };
  function icon(name, cls) {
    var p = ICONS[name] || '';
    var inner = p.charAt(0) === '<' ? p : '<path d="' + p + '"/>';
    return '<svg class="ic' + (cls ? ' ' + cls : '') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + inner + '</svg>';
  }

  /** 會徽：圖片讀不到時自動隱藏，不影響旁邊的文字 */
  function logo(cls) {
    return '<img class="' + cls + '" src="img/logo.png" alt="" onerror="this.hidden=true">';
  }

  function avatar(me, size) {
    size = size || 36;
    var name = me ? ((me.member && me.member.name) || me.lineName || '') : '';
    if (me && me.picture) {
      return '<img class="avatar" src="' + esc(me.picture) + '" alt="" width="' + size + '" height="' + size + '">';
    }
    return '<span class="avatar avatar-txt" style="width:' + size + 'px;height:' + size + 'px">' + esc(name.charAt(0) || '我') + '</span>';
  }

  /** 會員證上的等深線（台中港海圖意象） */
  function contours() {
    var paths = '';
    for (var i = 0; i < 7; i++) {
      var y = 18 + i * 22, a = 6 + (i % 3) * 4, o = i * 37;
      paths += '<path d="M-20 ' + y + ' C ' + (60 + o % 50) + ' ' + (y - a) + ', ' + (140 + o % 40) + ' ' + (y + a * 1.6) + ', 220 ' + (y + 2) +
        ' S ' + (330 - o % 30) + ' ' + (y - a) + ', 420 ' + (y + a * .5) + '"/>';
    }
    return '<svg class="mcard-contours" viewBox="0 0 400 180" preserveAspectRatio="none" aria-hidden="true">' + paths + '</svg>';
  }

  /* ═════════════ 路由 ═════════════ */

  var ROOTS = { home: 1, events: 1, news: 1, directory: 1, me: 1 };

  function route() {
    var h = location.hash.replace(/^#\/?/, ''), q = {};
    var qi = h.indexOf('?');
    if (qi >= 0) {   // #/meeting-edit/new?type=理事會&year=115 → 預設值
      h.slice(qi + 1).split('&').forEach(function (kv) { var p = kv.split('='); if (p[0]) q[decodeURIComponent(p[0])] = decodeURIComponent(p[1] || ''); });
      h = h.slice(0, qi);
    }
    var parts = h.split('/').map(function (x) { return decodeURIComponent(x || ''); });
    return { name: parts[0] || 'home', a: parts[1] || '', b: parts[2] || '', path: h, q: q };
  }
  function go(path, replace) {
    if (replace) {
      location.replace('#/' + path);
    } else {
      navDepth++;
      location.hash = '#/' + path;
    }
  }
  function back(parent) {
    if (navDepth > 0) {
      navDepth--;
      history.back();
    } else {
      go(parent || 'home', true);
    }
  }

  /* ═════════════ 資料 ═════════════ */

  function ensure(key, loader) {
    if (Object.prototype.hasOwnProperty.call(S.cache, key)) return S.cache[key];
    if (!loading[key]) {
      loading[key] = loader().then(function (d) { S.cache[key] = d; }, function (e) { S.cache[key] = { __error: e }; })
        .then(function () { delete loading[key]; render(); });
    }
    return undefined;
  }
  function invalidate(prefix) {
    Object.keys(S.cache).forEach(function (k) { if (k.indexOf(prefix) === 0) delete S.cache[k]; });
  }

  function applyInit(d, keepCache) {
    S.serverVersion = d.version || '';
    S.updateNeeded = !!d.version && cmpVer(d.version, APP_VERSION) > 0;
    S.backendOld = cmpVer(d.version || '0', MIN_BACKEND_VERSION) < 0;
    // 伺服器比較新：先在背景把網站檔案重新下載一次，等一下按「重新整理」就會是新版
    if (S.updateNeeded && !S.assetsRefreshed) { S.assetsRefreshed = true; refreshAssets(); }
    S.me = d.me;
    // 由低到高；同等級時反過來，這樣 .reverse() 就是後端（權限表）的順序
    S.roles = (d.roles || []).map(function (r, i) { return Object.assign({ _i: i }, r); })
      .sort(function (a, b) { return (a.level - b.level) || (b._i - a._i); });
    S.events = d.events || [];
    S.news = d.news || [];
    S.categories = d.categories || S.categories;
    S.pendingCount = d.pendingCount || 0;
    S.pushReady = d.pushReady !== false;
    S.docs = d.docs || [];
    S.birthdays = d.birthdays || [];
    S.industries = d.industries || [];
    S.polls = d.polls || [];
    S.catColors = d.catColors || { event: {}, news: {} };
    S.meetingCategories = d.meetingCategories && d.meetingCategories.length ? d.meetingCategories : ['例會'];
    S.meetingsInfo = d.meetings || { count: 0, latest: null };
    S.duesClasses = d.duesClasses || [];
    S.duesMeta = d.duesMeta || null;
    if (!keepCache) S.cache = {};
  }

  function reloadAll() {
    return Promise.all([Api.call('init'), Api.friendship()]).then(function (r) {
      applyInit(r[0]);
      saveInitCache(r[0]);
      S.friend = r[1];
      S.stale = false;
      render();
    });
  }

  function upsertEvent(ev) {
    var lite = Object.assign({}, ev);
    delete lite.registrations;
    var i = S.events.findIndex(function (e) { return e.id === ev.id; });
    if (i >= 0) S.events[i] = lite; else S.events.push(lite);
    S.events.sort(function (a, b) { return (a.start || '').localeCompare(b.start || ''); });
    S.cache['event:' + ev.id] = ev;
  }
  function upsertNews(n) {
    var i = S.news.findIndex(function (x) { return x.id === n.id; });
    if (i >= 0) S.news[i] = n; else S.news.unshift(n);
    S.news.sort(function (a, b) {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return (b.publishedAt || '9999').localeCompare(a.publishedAt || '9999');
    });
  }

  /* ═════════════ 共用元件 ═════════════ */

  function demoBar() {
    if (!S.demo) return '';
    return '<div class="demobar"><span>示範模式</span><button type="button" class="demobar-btn" data-act="demoRole">以「' +
      esc(Mock.getRole()) + '」身分檢視<span aria-hidden="true">▾</span></button></div>';
  }

  function topbar(o) {
    o = o || {};
    if (o.back !== undefined) {
      return '<header class="topbar is-sub"><button type="button" class="iconbtn" data-act="back" data-parent="' + esc(o.back) + '" aria-label="返回">' +
        icon('back') + '</button><div class="topbar-title">' + esc(o.title || '') + '</div><div class="topbar-actions">' + (o.actions || '') + '</div></header>';
    }
    return '<header class="topbar"><div class="brand">' + logo('brand-logo') + '<span class="brand-name">' + esc(CFG.ORG_NAME || '會員專區') +
      '</span></div><div class="topbar-actions"><button type="button" class="iconbtn" data-act="refresh" aria-label="' + (S.stale ? '更新中' : '重新整理') + '"' + (S.stale ? ' aria-busy="true"' : '') + '>' + icon('refresh') +
      '</button><button type="button" class="avatar-btn" data-tab="me" aria-label="我的">' + avatar(S.me, 32) + '</button></div></header>';
  }

  function empty(title, text, action) {
    return '<div class="empty"><p class="empty-title">' + esc(title) + '</p>' + (text ? '<p>' + esc(text) + '</p>' : '') + (action || '') + '</div>';
  }

  function skeleton(n) {
    var s = '';
    for (var i = 0; i < (n || 3); i++) s += '<div class="sk-row"><span class="sk sk-a"></span><span class="sk sk-b"></span><span class="sk sk-c"></span></div>';
    return '<div class="sk-wrap" aria-label="載入中">' + s + '</div>';
  }

  function errorBlock(e) {
    return empty('沒辦法載入', e && e.message ? e.message : '請稍後再試',
      '<button type="button" class="btn btn-ghost" data-act="retry">重新載入</button>');
  }

  function forbidden() {
    return topbar({ back: 'me', title: '' }) + '<main class="view">' + empty('你的角色沒有這項權限', '如需開通，請洽秘書處。') + '</main>';
  }

  function regState(ev) {
    if (ev.status === '取消') return { t: '已取消', c: 'is-danger' };
    if (ev.status === '草稿') return { t: '草稿，只有幹部看得到', c: 'is-muted' };
    if (ev.myReg && ev.myReg.status === '請假') return { t: '已請假', c: 'is-alert' };
    if (ev.myReg && ev.myReg.attended) return { t: '已報到', c: 'is-ok' };
    if (ev.myReg) return { t: '已報名 ' + ev.myReg.count + ' 人', c: 'is-ok' };
    if (isPast(ev)) return { t: '已結束', c: 'is-muted' };
    if (!ev.regOpen) return { t: ev.regClosedReason, c: 'is-muted' };
    if (ev.deadline) {
      var left = Date.parse(ev.deadline) - Date.now();
      if (left < 3 * 86400000) return { t: '報名至 ' + fmtDT(ev.deadline), c: 'is-alert' };
    }
    if (ev.capacity > 0) return { t: '剩 ' + Math.max(0, ev.capacity - ev.regCount) + ' 位', c: '' };
    return { t: '開放報名', c: '' };
  }
  function statePill(ev) {
    var s = regState(ev);
    return s.t ? '<span class="pill ' + s.c + '">' + esc(s.t) + '</span>' : '';
  }

  /** 週六綠色、週日紅色，平日不變 */
  function weekendCls(t) {
    if (!t) return '';
    return t.w === 6 ? ' is-sat' : t.w === 0 ? ' is-sun' : '';
  }

  function eventRow(ev) {
    var t = tp(ev.start);
    var cls = 'erow' + (isPast(ev) ? ' is-past' : '') + (ev.status === '取消' ? ' is-cancelled' : '');
    return '<a class="' + cls + '" href="#/event/' + encodeURIComponent(ev.id) + '" data-nav>' +
      '<div class="erow-date' + weekendCls(t) + '"><span class="erow-m">' + (t ? t.m + '月' : '') + '</span><b>' + (t ? t.d : '–') + '</b><span class="erow-w">週' + (t ? WD[t.w] : '') + '</span></div>' +
      '<div class="erow-body">' + catTag(ev.category) +
      '<div class="erow-title">' + esc(ev.title) + '</div>' +
      '<div class="erow-meta">' + (t ? t.hm : '') + (ev.location ? '　' + esc(ev.location) : '') + '</div>' +
      '<div class="erow-state">' + statePill(ev) + '</div></div></a>';
  }

  function eventList(list) {
    var out = '', month = '';
    list.forEach(function (ev) {
      var t = tp(ev.start);
      var m = t ? t.y + ' 年 ' + t.m + ' 月' : '未定日期';
      if (m !== month) {
        if (month) out += '</div>';
        out += '<h3 class="month">' + m + '</h3><div class="rows">';
        month = m;
      }
      out += eventRow(ev);
    });
    return out + (month ? '</div>' : '');
  }

  function newsRow(n) {
    return '<a class="nrow" href="#/news/' + encodeURIComponent(n.id) + '" data-nav>' +
      '<div class="nrow-top">' + (n.pinned ? '<span class="nrow-pin">' + icon('pinned') + '置頂</span>' : '') + catTag(n.category) +
      '<time>' + (n.publishedAt ? fmtDate(n.publishedAt) : '草稿') + '</time></div>' +
      '<div class="nrow-title">' + esc(n.title) + '</div>' +
      '<p class="nrow-excerpt">' + esc(excerpt(n.content, 70)) + '</p></a>';
  }

  /* ═════════════ 畫面：首頁 ═════════════ */

  function memberCard() {
    var me = S.me;
    var org = '<div class="mcard-top"><span class="mcard-org">會員證</span>' +
      '<span class="mcard-role">' + esc(me.role) + '</span></div>';
    if (me.member) {
      var m = me.member;
      return '<section class="mcard" aria-label="會員證">' + contours() + org +
        '<div class="mcard-name">' + esc(m.name) + '</div>' +
        '<div class="mcard-sub">' + esc([extraTitle(m.title, me.role), m.company].filter(Boolean).join('　')) + '</div>' +
        (m.joinYear ? '<dl class="mcard-meta"><div><dt>入會</dt><dd>' + esc(m.joinYear) + '</dd></div></dl>' : '') + '</section>';
    }
    var body;
    if (me.disabled) body = '<p class="mcard-note">這個 LINE 帳號對應的會員目前停用中，請洽秘書處。</p>';
    else if (me.pendingRequest) body = '<p class="mcard-note">綁定申請已送出，秘書處確認後就能使用會員功能。</p>';
    else body = '<p class="mcard-note">綁定會員身分後，就能報名會員活動、查看會員通訊錄。</p>' +
      '<div class="mcard-actions"><button type="button" class="btn btn-onbrand" data-tab="me">綁定會員身分</button>' +
      '<button type="button" class="btn btn-onbrand-ghost" data-go="join">認識龍井青商</button></div>';
    return '<section class="mcard is-guest" aria-label="會員證">' + contours() + org +
      '<div class="mcard-name">嗨，' + esc(me.lineName || 'LINE 使用者') + '</div>' + body + '</section>';
  }

  function friendNotice() {
    if (S.friend !== false) return '';
    var url = Api.addFriendUrl();
    return '<div class="notice"><div><b>加入官方帳號好友，才收得到活動通知</b><p>報名提醒、活動異動都會透過 LINE 傳給你。</p></div>' +
      (url || S.demo ? '<button type="button" class="btn btn-line" data-act="addFriend">' + icon('chat') + '加入好友</button>' : '') + '</div>';
  }

  function adminShortcuts() {
    if (!anyAdmin()) return '';
    var items = [];
    if (canPush()) items.push('<button type="button" class="chip-btn" data-go="admin/push">' + icon('send') + '發送通知</button>');
    if (perm('eventManage')) items.push('<button type="button" class="chip-btn" data-go="event-edit/new">' + icon('plus') + '新增活動</button>');
    if (perm('newsManage')) items.push('<button type="button" class="chip-btn" data-go="news-edit/new">' + icon('edit') + '發布消息</button>');
    if (perm('newsManage')) items.push('<button type="button" class="chip-btn" data-go="poll-edit/new">' + icon('vote') + '新增調查</button>');
    if (perm('memberManage')) items.push('<button type="button" class="chip-btn" data-go="admin/requests">' + icon('inbox') + '綁定審核' +
      (S.pendingCount ? '<i class="count">' + S.pendingCount + '</i>' : '') + '</button>');
    return '<div class="shortcuts" role="group" aria-label="管理功能">' + items.join('') + '</div>';
  }

  function viewHome() {
    var upcoming = S.events.filter(function (e) { return !isPast(e) && e.status === '發布'; });
    var next = upcoming[0];
    var rest = upcoming.slice(1, 4);
    var html = topbar() + '<main class="view view-home">' + memberCard() + progressMini() + friendNotice() + adminShortcuts();

    html += '<section class="block"><div class="block-head"><h2>下一場活動</h2><a href="#/events" data-tab="events">全部活動</a></div>';
    if (next) {
      var t = tp(next.start);
      html += '<a class="next" href="#/event/' + encodeURIComponent(next.id) + '" data-nav>' +
        '<div class="next-date' + weekendCls(t) + '"><span class="next-m">' + t.m + ' 月</span><b class="next-d">' + t.d + '</b><span class="next-w">週' + WD[t.w] + '</span></div>' +
        '<div class="next-body">' + catTag(next.category) + '<h3>' + esc(next.title) + '</h3>' +
        '<p>' + icon('clock') + esc(fmtWhen(next.start, next.end).replace(/^.*?）/, '')) + '</p>' +
        (next.location ? '<p>' + icon('pin') + esc(next.location) + '</p>' : '') +
        '<div class="next-foot"><span class="next-count">' + esc(relDays(next.start)) + '</span>' + statePill(next) + '</div></div></a>';
      if (rest.length) html += '<div class="rows rows-compact">' + rest.map(eventRow).join('') + '</div>';
    } else {
      html += empty('近期沒有排定的活動', '有新活動時會在這裡出現。');
    }
    html += '</section>';

    var openPolls = S.polls.filter(function (p) { return p.open; });
    if (openPolls.length) {
      openPolls.sort(function (a, b) { return (!!a.myChoices - !!b.myChoices) || (a.deadline || '9999').localeCompare(b.deadline || '9999'); });
      html += '<section class="block"><div class="block-head"><h2>調查</h2><a href="#/polls" data-go="polls">全部調查</a></div><div class="rows">' +
        openPolls.slice(0, 3).map(pollRow).join('') + '</div></section>';
    }

    var news = S.news.filter(function (n) { return n.status === '發布'; }).slice(0, 3);
    html += '<section class="block"><div class="block-head"><h2>最新消息</h2><a href="#/news" data-tab="news">全部消息</a></div>' +
      (news.length ? '<div class="rows">' + news.map(newsRow).join('') + '</div>' : empty('還沒有消息', '')) + '</section>';
    if (S.birthdays.length) {
      var mon = S.birthdays[0].month;
      html += '<section class="block"><div class="block-head"><h2>' + mon + ' 月壽星</h2></div><ul class="bdays">' + S.birthdays.map(function (b) {
        return '<li' + (b.today ? ' class="is-today"' : '') + '><span class="bday-d">' + b.month + '/' + b.day + '</span><b>' + esc(b.name) + '</b>' +
          (b.today ? '<span class="pill is-alert">' + icon('cake') + '今天</span>' : '') + '</li>';
      }).join('') + '</ul></section>';
    }
    if (S.meetingsInfo.latest) {
      html += '<section class="block"><div class="block-head"><h2>會議紀錄</h2><a href="#/meetings" data-go="meetings">全部會議</a></div><div class="rows">' +
        mtRow(S.meetingsInfo.latest, []) + '</div></section>';
    }
    if (S.docs.length) {
      html += '<section class="block"><div class="block-head"><h2>文件</h2><a href="#/docs" data-go="docs">全部文件</a></div><div class="rows">' +
        S.docs.slice(0, 3).map(docRow).join('') + '</div></section>';
    }
    return html + '</main>';
  }

  /* ═════════════ 畫面：活動 ═════════════ */

  function viewEvents() {
    var f = S.evFilter;
    var list = S.events.filter(function (e) {
      if (f === 'mine') return !!e.myReg;
      if (f === 'past') return isPast(e);
      return !isPast(e);
    });
    if (f === 'past') list = list.slice().reverse();
    var seg = [['upcoming', '即將舉行'], ['mine', '我報名的'], ['past', '已結束']].map(function (s) {
      return '<button type="button" role="tab" aria-selected="' + (f === s[0]) + '" data-act="evFilter" data-v="' + s[0] + '">' + s[1] + '</button>';
    }).join('');
    var add = perm('eventManage') ? '<button type="button" class="btn btn-small" data-go="event-edit/new">' + icon('plus') + '新增活動</button>' : '';
    var month = S.evView === 'month';
    var toggle = '<div class="viewtoggle" role="group" aria-label="檢視方式">' +
      '<button type="button" data-act="evView" data-v="list" aria-pressed="' + !month + '" aria-label="列表">' + icon('list') + '</button>' +
      '<button type="button" data-act="evView" data-v="month" aria-pressed="' + month + '" aria-label="月曆">' + icon('calendar') + '</button></div>';
    var head = '<div class="page-head"><h1 class="page-title">活動</h1><div class="page-tools">' + toggle + add + '</div></div>';
    if (month) return topbar() + '<main class="view">' + head + monthView() + '</main>';
    var emptyText = { upcoming: ['近期沒有排定的活動', '有新活動時會在這裡出現。'], mine: ['你還沒有報名任何活動', '到「即將舉行」挑一場吧。'], past: ['近 4 個月沒有已結束的活動', ''] }[f];
    return topbar() + '<main class="view">' + head +
      '<div class="seg" role="tablist" aria-label="活動篩選">' + seg + '</div>' +
      (list.length ? eventList(list) : empty(emptyText[0], emptyText[1])) + '</main>';
  }

  function viewEvent(r) {
    var id = r.a;
    var detail = ensure('event:' + id, function () { return Api.call('event', { id: id }); });
    var ev = detail && !detail.__error ? detail : S.events.filter(function (e) { return e.id === id; })[0];
    if (!ev) {
      if (detail && detail.__error) return topbar({ back: 'events', title: '活動' }) + '<main class="view">' + errorBlock(detail.__error) + '</main>';
      return topbar({ back: 'events', title: '活動' }) + '<main class="view">' + skeleton(4) + '</main>';
    }
    var past = isPast(ev);
    var html = topbar({ back: 'events', title: ev.category || '活動',
      actions: '<button type="button" class="iconbtn" data-act="share" data-id="' + esc(ev.id) + '" aria-label="分享">' + icon('share') + '</button>' });
    html += '<main class="view view-detail">';
    if (ev.imageUrl) html += '<img class="hero" src="' + esc(ev.imageUrl) + '" alt="">';
    html += '<div class="detail-head">' + catTag(ev.category) + '<h1>' + esc(ev.title) + '</h1>';
    if (ev.status === '取消') html += '<div class="banner is-danger">這場活動已取消</div>';
    if (ev.status === '草稿') html += '<div class="banner is-muted">草稿：只有能管理活動的幹部看得到</div>';
    html += '</div>';

    var facts = [];
    facts.push(['clock', fmtWhen(ev.start, ev.end), past ? '已結束' : relDays(ev.start)]);
    if (ev.location) {
      facts.push(['pin', ev.location, ev.mapUrl ? '<a href="' + esc(ev.mapUrl) + '" data-ext>' + icon('map') + '開啟地圖</a>' : '', true]);
    }
    if (ev.fee) facts.push(['coin', ev.fee, '']);
    if (ev.deadline) facts.push(['flag', '報名截止 ' + fmtDT(ev.deadline), Date.parse(ev.deadline) < Date.now() ? '已截止' : '']);
    var capText = ev.capacity > 0 ? '已報名 ' + ev.regCount + ' 人，名額 ' + ev.capacity + ' 人' : '已報名 ' + ev.regCount + ' 人';
    var bar = ev.capacity > 0 ? '<span class="capbar"><i style="width:' + Math.min(100, Math.round(ev.regCount / ev.capacity * 100)) + '%"></i></span>' : '';
    if (perm('viewRegs') && ev.audienceLevel > 0 && ev.unreplied) {
      bar = '<span class="replies"><b>' + ev.regPeople + '</b> 出席　<b>' + ev.leaveCount + '</b> 請假　<b>' + ev.unreplied.length + '</b> 未回覆</span>' + bar;
    }
    facts.push(['users', capText, bar, true]);
    if ((ev.checkinOpen || past) && (perm('viewRegs') || ev.attendedCount)) {
      facts.push(['checkcircle', '已報到 ' + ev.attendedCount + ' 人', ev.checkinOpen && !past ? '報到進行中' : '']);
    }
    if (ev.albumUrl) facts.push(['camera', '活動相簿', '<a href="' + esc(ev.albumUrl) + '" data-ext>' + icon('camera') + '看花絮照片</a>', true]);
    if (perm('eventManage')) facts.push(['eye', '可見對象：' + audienceLabel(ev.audience), '']);
    html += '<ul class="facts">' + facts.map(function (f) {
      return '<li>' + icon(f[0]) + '<div><b>' + esc(f[1]) + '</b>' + (f[2] ? '<span>' + (f[3] ? f[2] : esc(f[2])) + '</span>' : '') + '</div></li>';
    }).join('') + '</ul>';

    if (ev.description) html += '<div class="prose">' + richText(ev.description) + '</div>';

    if (ev.myReg) {
      var mr = ev.myReg;
      var leaving = mr.status === '請假';
      var head = leaving ? '你已回覆請假' : mr.attended ? '已報到 ' + fmtDT(mr.attended).replace(/^.*?）/, '') : '你已報名 ' + mr.count + ' 人';
      var sub = mr.note ? (leaving ? '原因：' : '備註：') + esc(mr.note) : '';
      if (mr.registeredBy) sub += (sub ? '<br>' : '') + '由 ' + esc(mr.registeredBy) + ' 代為' + (leaving ? '請假' : '報名');
      var canChange = !isPast(ev) && ev.status === '發布' && !mr.attended && Date.parse(ev.start) > Date.now();
      html += '<div class="myreg' + (leaving ? ' is-leave' : '') + '">' + icon(leaving ? 'leave' : 'check') + '<div><b>' + head + '</b>' +
        (sub ? '<span>' + sub + '</span>' : '') + '</div>' +
        (canChange ? '<button type="button" class="btn btn-ghost btn-small" data-act="cancelReg" data-id="' + esc(ev.id) + '">' + (leaving ? '取消請假' : '取消報名') + '</button>' : '') + '</div>';
    }

    if (perm('viewRegs')) html += regList(ev, detail);

    if (perm('viewRegs') || perm('eventManage')) {
      var acts = [];
      if (perm('viewRegs') && ev.status === '發布' && !past) {
        acts.push('<button type="button" class="btn btn-ghost" data-act="checkinQr" data-id="' + esc(ev.id) + '">' + icon('qr') + '報到 QR code</button>');
      }
      if (perm('eventManage')) acts.push('<button type="button" class="btn btn-ghost" data-go="event-edit/' + esc(ev.id) + '">' + icon('edit') + '編輯活動</button>');
      if (perm('eventManage')) acts.push('<button type="button" class="btn btn-ghost" data-go="event-edit/new/' + esc(ev.id) + '">' + icon('copy') + '複製成新活動</button>');
      if (canPush() && ev.regPeople) acts.push('<button type="button" class="btn btn-ghost" data-act="pushFor" data-type="event" data-id="' + esc(ev.id) + '">' + icon('send') + '通知報名者</button>');
      if (canPush() && ev.unreplied && ev.unreplied.some(function (u) { return u.bound; })) {
        acts.push('<button type="button" class="btn btn-ghost" data-act="pushFor" data-type="unreplied" data-id="' + esc(ev.id) + '">' + icon('send') + '催未回覆者</button>');
      }
      if (perm('eventManage') && ev.status !== '取消' && !past) acts.push('<button type="button" class="btn btn-ghost is-danger" data-act="cancelEvent" data-id="' + esc(ev.id) + '">' + icon('close') + '取消活動</button>');
      html += '<section class="manage"><h2>管理這場活動</h2><div class="manage-actions">' + acts.join('') + '</div></section>';
    }
    html += '</main>';

    // 底部動作列
    var main, isMeeting = ev.category === '理監事會';
    var verb = isMeeting ? '回覆出席' : '報名';
    if (ev.myReg && (ev.regOpen || (ev.leaveOpen && ev.myReg.status === '請假'))) main = '<button type="button" class="btn btn-primary" data-act="openRegister" data-id="' + esc(ev.id) + '">修改回覆</button>';
    else if (ev.regOpen) main = '<button type="button" class="btn btn-primary" data-act="openRegister" data-id="' + esc(ev.id) + '">' + verb + '</button>';
    else if (ev.leaveOpen && !ev.myReg && S.me.member) main = '<button type="button" class="btn btn-primary" data-act="openRegister" data-id="' + esc(ev.id) + '" data-leaveonly="1">無法出席，請假</button>';
    else if (ev.myReg) main = '<button type="button" class="btn btn-primary" disabled>' + (ev.myReg.status === '請假' ? '已請假' : ev.myReg.attended ? '已報到' : '已報名') + '</button>';
    else main = '<button type="button" class="btn btn-primary" disabled>' + esc(past ? '活動已結束' : ev.regClosedReason || '無法報名') + '</button>';
    html += '<div class="actionbar">' +
      (ev.icsUrl && !past && ev.status === '發布' ? '<button type="button" class="iconbtn" data-act="calendar" data-id="' + esc(ev.id) + '" aria-label="加入行事曆">' + icon('calplus') + '</button>' : '') +
      '<button type="button" class="btn btn-ghost" data-act="share" data-id="' + esc(ev.id) + '">' + icon('share') + '分享</button>' + main + '</div>';
    return html;
  }

  function regList(ev, detail) {
    var head = '<section class="reglist"><div class="block-head"><h2>報名名單</h2>';
    if (!detail) return head + '</div>' + skeleton(2) + '</section>';
    if (detail.__error) return head + '</div>' + errorBlock(detail.__error) + '</section>';
    var regs = detail.registrations || [], leaves = detail.leaves || [], unreplied = detail.unreplied;
    var marking = ev.status === '發布' && Date.parse(ev.start) - Date.now() < 86400000; // 活動前一天起可以點名
    var proxy = canProxy(ev), notStarted = Date.parse(ev.start) > Date.now();
    function editBtn(r, show) {
      return show ? '<button type="button" class="iconbtn" data-act="proxyEdit" data-event="' + esc(ev.id) + '" data-reg="' + esc(r.regId) + '" aria-label="幫' + esc(r.name) + '修改回覆">' + icon('edit') + '</button>' : '';
    }
    function byTag(r) { return r.proxyBy ? '<span class="regs-by">' + esc(r.proxyBy) + ' 代報</span>' : ''; }
    var links = (regs.length ? '<button type="button" class="linkbtn" data-act="copyRegs" data-id="' + esc(ev.id) + '">' + icon('copy') + '複製名單</button>' : '') +
      (proxy && notStarted ? '<button type="button" class="linkbtn" data-act="proxyReg" data-id="' + esc(ev.id) + '">' + icon('userplus') + '代為報名</button>' : '');
    head += (links ? '<div class="head-links">' + links + '</div>' : '') + '</div>';
    var html = head;
    if (!regs.length) html += '<p class="muted">還沒有人報名。</p>';
    else {
      var guests = regs.filter(function (r) { return r.guest; }).length;
      html += '<p class="muted">共 ' + regs.length + ' 筆、' + detail.regCount + ' 人' + (guests ? '（含非會員 ' + guests + ' 筆）' : '') +
        (marking ? '，已報到 ' + detail.attendedCount + ' 人。點名字前的方框可標記出席' : '') + '</p>' +
        '<ol class="regs' + (marking ? ' is-marking' : '') + '">' + regs.map(function (r) {
          var box = marking ? '<input type="checkbox" class="att" data-act="toggleAttend" data-event="' + esc(ev.id) + '" data-reg="' + esc(r.regId) + '"' + (r.attended ? ' checked' : '') + ' aria-label="' + esc(r.name) + ' 出席">' : '';
          return '<li' + (r.attended ? ' class="is-attended"' : '') + '>' + box + '<div><b>' + esc(r.name) + '</b>' + (r.guest ? '<span class="tag">非會員</span>' : '') +
            (r.count > 1 ? '<span class="regs-n">' + r.count + ' 人</span>' : '') +
            (r.attended ? '<span class="regs-n is-ok">' + esc(r.checkinBy || '已報到') + '</span>' : '') +
            (r.note ? '<span class="regs-note">' + esc(r.note) + '</span>' : '') + byTag(r) + '</div>' +
            (r.phone ? '<a class="iconbtn" href="tel:' + esc(r.phone) + '" aria-label="打電話給' + esc(r.name) + '">' + icon('phone') + '</a>' : '') +
            editBtn(r, proxy && notStarted && !r.attended) + '</li>';
        }).join('') + '</ol>';
    }
    var tools = marking ? '<button type="button" class="btn btn-ghost btn-small" data-act="walkin" data-id="' + esc(ev.id) + '">' + icon('plus') + '現場加入沒報名的會員</button>' : '';
    if (tools) html += '<div class="reg-tools">' + tools + '</div>';
    if (leaves.length) {
      html += '<h3 class="sub-head">請假 ' + leaves.length + ' 人</h3><ol class="regs is-leave">' + leaves.map(function (r) {
        return '<li><div><b>' + esc(r.name) + '</b>' + (r.note ? '<span class="regs-note">' + esc(r.note) + '</span>' : '') + byTag(r) + '</div>' + editBtn(r, proxy) + '</li>';
      }).join('') + '</ol>';
    }
    if (unreplied && unreplied.length) {
      html += '<h3 class="sub-head">未回覆 ' + unreplied.length + ' 人</h3><p class="names' + (proxy ? ' is-proxy' : '') + '">' + unreplied.map(function (u) {
        var cls = u.bound ? '' : ' class="is-unbound" title="尚未綁定 LINE"';
        return proxy ? '<button type="button" data-act="proxyPick" data-event="' + esc(ev.id) + '" data-id="' + esc(u.id) + '"' + cls + '>' + esc(u.name) + '</button>'
          : '<span' + cls + '>' + esc(u.name) + '</span>';
      }).join('') + '</p>' + (proxy ? '<p class="hint">點名字可以幫他報名或請假。</p>' : '') +
        (unreplied.some(function (u) { return !u.bound; }) ? '<p class="hint">灰色的人還沒綁定 LINE，收不到推播，請另外聯絡。</p>' : '');
    }
    return html + '</section>';
  }

  /* ═════════════ 畫面：活動編輯 ═════════════ */

  function audienceOptions(selected) {
    var myLevel = S.me.level;
    return levelOptions(S.roles.filter(function (r) { return r.level <= myLevel; }), selected, function (lv) {
      return lv === 0 ? '公開（所有人都看得到）' : levelLabel(lv);
    });
  }
  function catOptions(list, selected) {
    if (selected && list.indexOf(selected) < 0) list = [selected].concat(list); // 類別已從清單移除，編輯時保留原值
    return list.map(function (c) { return '<option' + (c === selected ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('');
  }
  function firstCat(list, preferred) {
    return list.indexOf(preferred) >= 0 ? preferred : (list[0] || '其他');
  }
  function field(label, input, hint, id) {
    return '<div class="field"><label' + (id ? ' for="' + id + '"' : '') + '>' + label + '</label>' + input + (hint ? '<p class="hint">' + hint + '</p>' : '') + '</div>';
  }

  function viewEventEdit(r) {
    if (!perm('eventManage')) return forbidden();
    var isNew = r.a === 'new';
    var src = isNew && r.b ? findEvent(r.b) : null;
    var ev = src ? copyOf(src) : isNew ? { category: firstCat(S.categories.event, '例會'), audience: '會員', status: '發布', capacity: 0 } :
      S.events.filter(function (e) { return e.id === r.a; })[0];
    if (!ev) return topbar({ back: 'events', title: '編輯活動' }) + '<main class="view">' + empty('找不到這個活動', '') + '</main>';
    var html = topbar({ back: src ? 'event/' + src.id : isNew ? 'events' : 'event/' + ev.id, title: src ? '複製活動' : isNew ? '新增活動' : '編輯活動' });
    html += '<main class="view">' + (src ? '<div class="banner is-muted" style="margin:6px 0 14px">已從「' + esc(ev._from) + '」複製。日期預設為 4 週後的同一時間，請確認後再建立。</div>' : '') +
      '<form class="form" data-form="event" novalidate>' +
      '<input type="hidden" name="id" value="' + esc(ev.id || '') + '">' +
      field('活動名稱', '<input id="f-title" name="title" required maxlength="80" value="' + esc(ev.title || '') + '" placeholder="例如：十二月份月例會">', '', 'f-title') +
      field('類別', '<select id="f-cat" name="category">' + catOptions(S.categories.event, ev.category) + '</select>', '', 'f-cat') +
      '<div class="field-row">' +
      field('開始', '<input id="f-start" type="datetime-local" name="start" required value="' + toInput(ev.start) + '">', '', 'f-start') +
      field('結束', '<input id="f-end" type="datetime-local" name="end" value="' + toInput(ev.end) + '">', '', 'f-end') + '</div>' +
      field('地點', '<input id="f-loc" name="location" maxlength="100" value="' + esc(ev.location || '') + '">', '', 'f-loc') +
      field('地圖連結', '<input id="f-map" name="mapUrl" type="url" inputmode="url" value="' + esc(ev.mapUrl || '') + '" placeholder="https://maps.app.goo.gl/…">', '在 Google 地圖按「分享」複製連結貼上', 'f-map') +
      field('誰看得到', '<select id="f-aud" name="audience">' + audienceOptions(ev.audience) + '</select>', '選「公開」時，未綁定的訪客也能看到並報名', 'f-aud') +
      '<div class="field-row">' +
      field('名額', '<input id="f-cap" name="capacity" type="number" min="0" inputmode="numeric" value="' + (ev.capacity || '') + '" placeholder="不限">', '含攜伴人數，留空為不限', 'f-cap') +
      field('報名截止', '<input id="f-dl" type="datetime-local" name="deadline" value="' + toInput(ev.deadline) + '">', '', 'f-dl') + '</div>' +
      field('費用', '<input id="f-fee" name="fee" maxlength="40" value="' + esc(ev.fee || '') + '" placeholder="例如：會員免費，眷屬 300 元">', '', 'f-fee') +
      field('活動說明', '<textarea id="f-desc" name="description" rows="6" maxlength="3000">' + esc(ev.description || '') + '</textarea>', '', 'f-desc') +
      field('封面圖片網址', '<input id="f-img" name="imageUrl" type="url" inputmode="url" value="' + esc(ev.imageUrl || '') + '" placeholder="https://…">', '選填。需為 https 開頭的圖片網址，推播訊息也會顯示', 'f-img') +
      field('活動相簿連結', '<input id="f-album" name="albumUrl" type="url" inputmode="url" value="' + esc(ev.albumUrl || '') + '" placeholder="https://photos.app.goo.gl/…">', '活動結束後補上 Google 相簿的分享連結，活動頁會顯示「看花絮照片」', 'f-album') +
      '<fieldset class="field"><legend>狀態</legend><div class="radios">' +
      '<label><input type="radio" name="status" value="發布"' + (ev.status !== '草稿' ? ' checked' : '') + '>發布</label>' +
      '<label><input type="radio" name="status" value="草稿"' + (ev.status === '草稿' ? ' checked' : '') + '>草稿（只有幹部看得到）</label></div></fieldset>' +
      (canPush() ? '<label class="check"><input type="checkbox" name="notify"><span>儲存後用 LINE 通知看得到這場活動的會員<small>每位收件人用掉 1 則訊息額度</small></span></label>' : '') +
      '<div class="form-actions"><button type="submit" class="btn btn-primary btn-block">' + (isNew ? '建立活動' : '儲存變更') + '</button></div>' +
      '</form></main>';
    return html;
  }

  /* ═════════════ 畫面：消息 ═════════════ */

  function viewNews() {
    var cats = [''].concat(S.categories.news.filter(function (c) { return S.news.some(function (n) { return n.category === c; }); }));
    var list = S.news.filter(function (n) { return !S.newsCat || n.category === S.newsCat; });
    var chips = cats.length > 2 ? '<div class="chips" role="tablist" aria-label="消息分類">' + cats.map(function (c) {
      return '<button type="button" role="tab" aria-selected="' + (S.newsCat === c) + '" data-act="newsCat" data-v="' + esc(c) + '">' + esc(c || '全部') + '</button>';
    }).join('') + '</div>' : '';
    var add = perm('newsManage') ? '<button type="button" class="btn btn-small" data-go="news-edit/new">' + icon('plus') + '發布消息</button>' : '';
    return topbar() + '<main class="view"><div class="page-head"><h1 class="page-title">消息</h1>' + add + '</div>' + chips +
      (list.length ? '<div class="rows">' + list.map(newsRow).join('') + '</div>' : empty('還沒有消息', '')) + '</main>';
  }

  function viewNewsItem(r) {
    var n = S.news.filter(function (x) { return x.id === r.a; })[0];
    if (!n) return topbar({ back: 'news', title: '消息' }) + '<main class="view">' + empty('找不到這則消息', '可能已被刪除，或你沒有權限查看。') + '</main>';
    var html = topbar({ back: 'news', title: n.category });
    html += '<main class="view view-detail">' + (n.imageUrl ? '<img class="hero" src="' + esc(n.imageUrl) + '" alt="">' : '') +
      '<div class="detail-head">' + catTag(n.category) + '<h1>' + esc(n.title) + '</h1>' +
      '<p class="byline">' + (n.publishedAt ? fmtDate(n.publishedAt) : '草稿') + (n.createdBy ? '　' + esc(n.createdBy) : '') +
      (perm('newsManage') ? '　' + esc(audienceLabel(n.audience)) : '') + '</p>' +
      (n.status === '草稿' ? '<div class="banner is-muted">草稿：只有能管理消息的幹部看得到</div>' : '') + '</div>' +
      '<div class="prose">' + richText(n.content) + '</div>';
    if (perm('newsManage')) {
      html += '<section class="manage"><h2>管理這則消息</h2><div class="manage-actions">' +
        '<button type="button" class="btn btn-ghost" data-go="news-edit/' + esc(n.id) + '">' + icon('edit') + '編輯</button>' +
        (canPush() && n.status === '發布' ? '<button type="button" class="btn btn-ghost" data-act="pushFor" data-type="news" data-id="' + esc(n.id) + '">' + icon('send') + '推播這則消息</button>' : '') +
        '<button type="button" class="btn btn-ghost is-danger" data-act="deleteNews" data-id="' + esc(n.id) + '">' + icon('trash') + '刪除</button></div></section>';
    }
    return html + '</main>';
  }

  function viewNewsEdit(r) {
    if (!perm('newsManage')) return forbidden();
    var isNew = r.a === 'new';
    var n = isNew ? { category: firstCat(S.categories.news, '會務公告'), audience: '會員', status: '發布' } : S.news.filter(function (x) { return x.id === r.a; })[0];
    if (!n) return topbar({ back: 'news', title: '編輯消息' }) + '<main class="view">' + empty('找不到這則消息', '') + '</main>';
    return topbar({ back: isNew ? 'news' : 'news/' + n.id, title: isNew ? '發布消息' : '編輯消息' }) +
      '<main class="view"><form class="form" data-form="news" novalidate><input type="hidden" name="id" value="' + esc(n.id || '') + '">' +
      field('標題', '<input id="n-title" name="title" required maxlength="80" value="' + esc(n.title || '') + '">', '', 'n-title') +
      field('類別', '<select id="n-cat" name="category">' + catOptions(S.categories.news, n.category) + '</select>', '', 'n-cat') +
      field('內容', '<textarea id="n-content" name="content" rows="9" required maxlength="5000">' + esc(n.content || '') + '</textarea>', '空一行會分段，網址會自動變成連結', 'n-content') +
      field('誰看得到', '<select id="n-aud" name="audience">' + audienceOptions(n.audience) + '</select>', '', 'n-aud') +
      field('圖片網址', '<input id="n-img" name="imageUrl" type="url" inputmode="url" value="' + esc(n.imageUrl || '') + '" placeholder="https://…">', '選填', 'n-img') +
      '<label class="check"><input type="checkbox" name="pinned"' + (n.pinned ? ' checked' : '') + '><span>置頂</span></label>' +
      '<fieldset class="field"><legend>狀態</legend><div class="radios">' +
      '<label><input type="radio" name="status" value="發布"' + (n.status !== '草稿' ? ' checked' : '') + '>發布</label>' +
      '<label><input type="radio" name="status" value="草稿"' + (n.status === '草稿' ? ' checked' : '') + '>草稿</label></div></fieldset>' +
      (canPush() ? '<label class="check"><input type="checkbox" name="notify"><span>發布後用 LINE 通知看得到的會員<small>每位收件人用掉 1 則訊息額度</small></span></label>' : '') +
      '<div class="form-actions"><button type="submit" class="btn btn-primary btn-block">' + (isNew ? '發布' : '儲存變更') + '</button></div></form></main>';
  }

  /* ═════════════ 畫面：文件庫 ═════════════ */

  function docRow(d) {
    var manage = perm('newsManage') ? '<button type="button" class="iconbtn" data-go="doc-edit/' + esc(d.id) + '" aria-label="編輯 ' + esc(d.title) + '">' + icon('edit') + '</button>' : '';
    return '<div class="drow doc-row"><a class="doc-main" href="' + esc(d.url) + '" data-ext>' + icon('doc') + '<div><b>' + esc(d.title) +
      (d.status === '草稿' ? '<span class="tag">草稿</span>' : '') + '</b>' +
      (d.description ? '<span>' + esc(d.description) + '</span>' : '') + '</div>' + icon('next', 'chev') + '</a>' + manage + '</div>';
  }

  function viewDocs() {
    var add = perm('newsManage') ? '<button type="button" class="btn btn-small" data-go="doc-edit/new">' + icon('plus') + '新增文件</button>' : '';
    var html = topbar({ back: 'me', title: '文件庫', actions: add }) + '<main class="view">';
    if (!S.docs.length) {
      html += empty('還沒有文件', perm('newsManage') ? '把章程、會議紀錄、表單的雲端硬碟連結加進來，會員就能在這裡找到。' : '秘書處放上文件後會在這裡出現。');
      return html + '</main>';
    }
    var groups = [], by = {};
    S.docs.forEach(function (d) {
      if (!by[d.category]) { by[d.category] = { cat: d.category, items: [] }; groups.push(by[d.category]); }
      by[d.category].items.push(d);
    });
    html += groups.map(function (g) {
      return '<h3 class="month">' + esc(g.cat) + '<small>' + g.items.length + ' 份</small></h3><div class="rows">' + g.items.map(docRow).join('') + '</div>';
    }).join('');
    return html + '</main>';
  }

  function viewDocEdit(r) {
    if (!perm('newsManage')) return forbidden();
    var isNew = r.a === 'new';
    var d = isNew ? { category: firstCat(S.categories.doc || [], '章程規章'), audience: '會員', status: '發布' } : S.docs.filter(function (x) { return x.id === r.a; })[0];
    if (!d) return topbar({ back: 'docs', title: '編輯文件' }) + '<main class="view">' + empty('找不到這份文件', '') + '</main>';
    return topbar({ back: 'docs', title: isNew ? '新增文件' : '編輯文件' }) +
      '<main class="view"><form class="form" data-form="doc" novalidate><input type="hidden" name="id" value="' + esc(d.id || '') + '">' +
      field('標題', '<input id="d-title" name="title" required maxlength="80" value="' + esc(d.title || '') + '" placeholder="例如：第 11 次理監事會議紀錄">', '', 'd-title') +
      field('分類', '<select id="d-cat" name="category">' + catOptions(S.categories.doc || [], d.category) + '</select>', '', 'd-cat') +
      field('連結', '<input id="d-url" name="url" type="url" inputmode="url" required value="' + esc(d.url || '') + '" placeholder="https://drive.google.com/…">',
        '把檔案放在 Google 雲端硬碟，按「共用 → 知道連結的使用者」後複製連結貼上', 'd-url') +
      field('說明（選填）', '<input id="d-desc" name="description" maxlength="300" value="' + esc(d.description || '') + '" placeholder="例如：2025 年會員大會修訂版">', '', 'd-desc') +
      field('誰看得到', '<select id="d-aud" name="audience">' + audienceOptions(d.audience) + '</select>', '會議紀錄建議選「幹部以上」', 'd-aud') +
      '<fieldset class="field"><legend>狀態</legend><div class="radios">' +
      '<label><input type="radio" name="status" value="發布"' + (d.status !== '草稿' ? ' checked' : '') + '>發布</label>' +
      '<label><input type="radio" name="status" value="草稿"' + (d.status === '草稿' ? ' checked' : '') + '>草稿</label></div></fieldset>' +
      '<div class="form-actions"><button type="submit" class="btn btn-primary btn-block">' + (isNew ? '新增文件' : '儲存變更') + '</button></div>' +
      (isNew ? '' : '<button type="button" class="btn btn-ghost is-danger btn-block" data-act="deleteDoc" data-id="' + esc(d.id) + '">' + icon('trash') + '刪除這份文件</button>') +
      '</form></main>';
  }

  /* ═════════════ 畫面：會議紀錄（查詢檢索） ═════════════ */

  var MT_TYPES = ['理事會', '理監事會', '監事會', '會員大會', '籌備會', '委員會', '其他'];
  var MO_KEYS = ['no', 'subject', 'proposer', 'seconder', 'explain', 'method', 'resolution', 'table'];
  /* 會議程序的固定項目（後端 Schema.gs 的 AGENDA_FULL 也有一份；連不到時用這份）：[項目, 預設內容, 特殊項目] */
  var JCI_CREED = '我們深信，\n篤信真理可使人類的生命具有意義和目的，\n人類的親愛精神沒有疆域的限制，\n經濟上的公平應由自由的人通過自由企業的途徑獲得之，\n健全的組織應建立在法治的精神上，\n人格是世界上最大的寶藏，服務人群是人生最崇高的工作。';
  var AG_FULL = [['報告出席人數', '', 'attendance'], ['主席宣佈開會', '', ''], ['朗誦青商信條', JCI_CREED, ''],
    ['朗誦青商使命', '提供領導才能發展機會 賦權青年人創造積極正向的改變', ''], ['朗誦青商願景', '成為全球具領導性的青年領袖網絡', ''],
    ['會務報告', '', 'affairs'], ['通過本次會議議程', '', ''], ['報告上次會議紀錄及執行情況', '', ''], ['介紹來賓', '', ''], ['主席致詞', '', ''], ['來賓致詞', '', ''],
    ['討論事項', '', 'motions'], ['臨時動議', '', 'extra'], ['自由發言', '', ''], ['法制顧問講評', '', ''], ['散會', '', '']];
  var AG_SHORT_SKIP = ['報告上次會議紀錄及執行情況', '法制顧問講評'];   // 籌備會、委員會沒有這兩項
  var EXPORT_KINDS = [['agenda', '議程'], ['minutes', '會議記錄']];

  function mtKey() { return 'meetings:all'; }
  function mtData() {
    return ensure(mtKey(), function () { return Api.call('meetings', { year: 'all' }); });
  }
  /** 某個會議類型的固定程序（每次回傳新的一份，可以直接改） */
  function mtTemplate(type) {
    var all = S.cache[mtKey()];
    var t = all && all.templates && all.templates[type];
    if (t && t.length) return t.map(function (x) { return { t: x.t, c: x.c || '', k: x.k || '' }; });
    var short = type === '籌備會' || type === '委員會';
    return AG_FULL.filter(function (x) { return !short || AG_SHORT_SKIP.indexOf(x[0]) < 0; }).map(function (x) { return { t: x[0], c: x[1], k: x[2] }; });
  }
  function agSame(a, b) {
    var flat = function (l) { return JSON.stringify((l || []).map(function (x) { return [String(x.t || '').trim(), String(x.c || '').trim(), x.k || '']; })); };
    return flat(a) === flat(b);
  }
  /** 文件第二行標題：會議名稱＋會議議程／會議記錄（跟後端 meetingDocTitle_ 同一套規則） */
  function mtDocTitle(m, kind) {
    var t = String(m.title || '').replace(/\s+/g, '');
    if (/(議程|記錄|紀錄)$/.test(t)) return t;
    return t + (/會議$/.test(t) ? '' : '會議') + (kind === 'minutes' ? '記錄' : '議程');
  }
  function mtFind(id) {
    var keys = Object.keys(S.cache);
    for (var i = 0; i < keys.length; i++) {
      var d = S.cache[keys[i]];
      if (keys[i].indexOf('meetings:') === 0 && d && Array.isArray(d.meetings)) {
        var m = d.meetings.filter(function (x) { return x.id === id; })[0];
        if (m) return m;
      }
    }
    var one = S.cache['meeting:' + id];
    return one && one.meeting ? one.meeting : null;
  }
  function mtTokens() {
    return String(S.mtQuery || '').toLowerCase().split(/\s+/).filter(Boolean);
  }
  function mtHas(hay, toks) {
    hay = hay.toLowerCase();
    for (var i = 0; i < toks.length; i++) if (hay.indexOf(toks[i]) < 0) return false;
    return true;
  }
  /** 把符合的字標起來（先切再逐段跳脫，<mark> 不會被跳脫掉） */
  function hl(text, toks) {
    text = String(text || '');
    if (!toks.length) return esc(text);
    var re = new RegExp('(' + toks.map(function (t) { return t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }).join('|') + ')', 'gi');
    return text.split(re).map(function (p, i) { return i % 2 ? '<mark>' + esc(p) + '</mark>' : esc(p); }).join('');
  }
  /** 取符合字詞前後的一小段 */
  function snippet(text, toks, n) {
    text = String(text || '').replace(/\s+/g, ' ').trim();
    if (!text) return '';
    var low = text.toLowerCase(), at = -1;
    for (var i = 0; i < toks.length; i++) { var k = low.indexOf(toks[i]); if (k >= 0 && (at < 0 || k < at)) at = k; }
    if (at < 0) return excerpt(text, n);
    var start = Math.max(0, at - Math.floor(n / 3));
    if (start > 0) {   // 從最近的換行／空白（原本的分行）或標點之後開始，不要從半個詞開始
      var head = text.slice(start, at);
      var cut = head.search(/\s/);
      if (cut < 0 || cut >= 16) cut = head.search(/[、，,。；;)）]/);
      if (cut >= 0 && cut < 16) start += cut + 1;
    }
    var s = text.slice(start, start + n);
    return (start > 0 ? '…' : '') + hl(s, toks) + (start + n < text.length ? '…' : '');
  }
  function mtHeaderHay(m) {
    return [m.title, m.type, m.location, m.chair, m.host, m.recorder, m.present, m.observers, m.note, m.year ? m.year + ' 年度' : '', m.term ? '第 ' + m.term + ' 屆' : ''].join(' ');
  }
  function moHay(mo) {
    return [mo.no, mo.subject, mo.proposer, mo.seconder, mo.explain, mo.method, mo.resolution].join(' ');
  }
  /** 議程（還沒開）、紀錄（有決議）、尚未填決議（開過了但決議還空著）；沒載入議案時不判斷 */
  function mtStage(m) {
    if (!Array.isArray(m.motions)) return null;
    var decided = m.motions.some(function (x) { return x.resolution; });
    if (decided) return { t: '紀錄', c: 'is-ok' };
    var past = m.date && Date.parse(m.date) < Date.now() - 6 * 3600000;
    return past ? { t: '尚未填決議', c: 'is-alert' } : { t: '議程', c: 'is-muted' };
  }
  function mtSub(m) {
    var parts = [];
    if (m.year) parts.push(m.year + ' 年度');
    if (m.term) parts.push('第 ' + m.term + ' 屆');
    if (m.type && m.title.indexOf(m.type) < 0) parts.push(m.type);
    return parts.join('　');
  }
  function mtRow(m, toks) {
    toks = toks || [];
    var t = tp(m.date);
    var n = Array.isArray(m.motions) ? m.motions.length : -1;
    var st = mtStage(m);
    return '<a class="mtrow" href="#/meeting/' + encodeURIComponent(m.id) + '" data-nav>' +
      '<div class="mtrow-date' + (t ? weekendCls(t) : '') + '">' + (t ? '<b>' + t.m + '/' + t.d + '</b><span>週' + WD[t.w] + '</span>' : '<b>—</b>') + '</div>' +
      '<div class="mtrow-main"><span class="mtrow-sub">' + esc(mtSub(m)) + '</span><b>' + hl(m.title, toks) +
      (m.status === '草稿' ? '<span class="tag">草稿</span>' : '') + '</b>' +
      '<span class="mtrow-meta">' + [n > 0 ? n + ' 個議案' : n === 0 ? '沒有議案' : '', m.location ? hl(m.location, toks) : ''].filter(Boolean).join('　') + (m.fileUrl ? '　' + icon('doc', 'ic-sm') + '附件' : '') + '</span></div>' +
      (st ? '<span class="pill ' + st.c + '">' + st.t + '</span>' : '') + icon('next', 'chev') + '</a>';
  }
  function mtHit(m, toks) {
    var head = mtHeaderHay(m);
    var headHit = mtHas(head, toks);
    var mos = (m.motions || []).map(function (mo, i) {
      if (!mtHas(moHay(mo) + ' ' + head, toks)) return '';
      var body = '';
      [['explain', '說明'], ['method', '辦法']].forEach(function (f) {
        if (!body && mo[f[0]] && toks.some(function (k) { return mo[f[0]].toLowerCase().indexOf(k) >= 0; })) body = '<p class="mt-snip"><span>' + f[1] + '</span>' + snippet(mo[f[0]], toks, 70) + '</p>';
      });
      if (!body && (mo.proposer || mo.seconder) && toks.some(function (k) { return (mo.proposer + mo.seconder).toLowerCase().indexOf(k) >= 0; })) body = '<p class="mt-snip"><span>提案</span>' + hl(mo.proposer, toks) + (mo.seconder ? '　附署 ' + hl(mo.seconder, toks) : '') + '</p>';
      return '<a class="mt-hit-mo" href="#/meeting/' + encodeURIComponent(m.id) + '/' + encodeURIComponent(mo.id || String(i)) + '" data-nav>' +
        '<b><span class="mt-no">' + esc(moLabel(mo, i)) + '</span>' + hl(mo.subject, toks) + '</b>' + body +
        '<p class="mt-res ' + (mo.resolution ? 'is-ok' : 'is-muted') + '"><span>決議</span>' + (mo.resolution ? hl(mo.resolution, toks) : '尚未決議') + '</p></a>';
    }).filter(Boolean);
    if (!headHit && !mos.length) return '';
    return '<div class="mt-hit"><a class="mt-hit-head" href="#/meeting/' + encodeURIComponent(m.id) + '" data-nav>' +
      '<b>' + hl(m.title, toks) + '</b><span>' + esc([fmtMD(m.date), m.location].filter(Boolean).join('　')) + (m.status === '草稿' ? '　草稿' : '') + '</span>' + icon('next', 'chev') + '</a>' + mos.join('') + '</div>';
  }
  function moLabel(mo, i) {
    if (!mo.no) return '案由(' + cnOf(i + 1) + ')';
    if (/^(臨時|臨)/.test(mo.no)) { var n = mo.no.replace(/^臨時動議|^臨時|^臨/, ''); return '臨時動議' + (n ? '(' + n + ')' : ''); }
    return '案由(' + mo.no + ')';
  }
  function cnOf(n) {
    var d = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
    if (n <= 0) return '';
    if (n < 10) return d[n];
    if (n < 20) return '十' + d[n - 10];
    if (n < 100) return d[Math.floor(n / 10)] + '十' + d[n % 10];
    return String(n);
  }
  /** 類型 → 年度 → 第幾次 的階層（沒填的歸到「其他」「未定」） */
  function mtTypeOf(m) { return m.type || '其他'; }
  function mtYearOf(m) {
    if (m.year) return m.year;
    var t = tp(m.date);
    return t ? t.y - 1911 : 0;
  }
  function mtTree(list) {
    var types = {}, order = [];
    list.forEach(function (m) {
      var ty = mtTypeOf(m), y = mtYearOf(m);
      if (!types[ty]) { types[ty] = { type: ty, count: 0, years: {}, yearList: [], latest: null }; order.push(ty); }
      var T = types[ty];
      T.count++;
      if (!T.latest || (m.date || '') > (T.latest.date || '')) T.latest = m;
      if (!T.years[y]) { T.years[y] = { year: y, term: m.term || 0, count: 0, items: [] }; T.yearList.push(T.years[y]); }
      var Y = T.years[y];
      Y.count++; Y.items.push(m);
      if (!Y.term && m.term) Y.term = m.term;
    });
    order.sort(function (a, b) {
      var ia = MT_TYPES.indexOf(a), ib = MT_TYPES.indexOf(b);
      if (ia < 0) ia = 99; if (ib < 0) ib = 99;
      return (ia - ib) || a.localeCompare(b, 'zh-Hant');
    });
    order.forEach(function (ty) {
      var T = types[ty];
      T.yearList.sort(function (a, b) { return b.year - a.year; });
      T.yearList.forEach(function (Y) {
        Y.items.sort(function (a, b) {
          if (a.seq && b.seq && a.seq !== b.seq) return a.seq - b.seq;
          if (a.seq && !b.seq) return -1;
          if (!a.seq && b.seq) return 1;
          return (a.date || '').localeCompare(b.date || '');
        });
      });
    });
    return { types: types, order: order };
  }
  function yearLabel(y) { return y ? y + ' 年度' : '未定年度'; }
  function seqLabel(m) { return m.seq ? '第' + cnOf(m.seq) + '次' : ''; }
  function mtLevelPath(m) { return 'meetings/' + encodeURIComponent(mtTypeOf(m)) + '/' + (mtYearOf(m) || 0); }

  function mtSearchBody(list, scopeLabel) {
    var toks = mtTokens();
    var hits = list.map(function (m) { return mtHit(m, toks); }).filter(Boolean);
    var scope = scopeLabel ? '<p class="hint mt-scope">只搜尋' + esc(scopeLabel) + '　<a href="#/meetings" data-nav class="linkbtn">搜尋全部會議</a></p>' : '';
    if (!hits.length) return empty('找不到「' + S.mtQuery.trim() + '」', '試試別的關鍵字，例如提案人、地點或經費項目。') + scope;
    return '<p class="summary">找到 <b>' + hits.length + '</b> 場會議有相關內容</p>' + hits.join('') + scope;
  }
  /** 第三層：某類型某年度的會議，依第幾次排 */
  function mtSeqRows(items) {
    return '<div class="rows">' + items.map(function (m) {
      var t = tp(m.date);
      var n = Array.isArray(m.motions) ? m.motions.length : -1;
      var st = mtStage(m);
      return '<a class="mtrow mtrow-seq" href="#/meeting/' + encodeURIComponent(m.id) + '" data-nav>' +
        '<div class="mtrow-seq-no">' + (m.seq ? '<b>' + m.seq + '</b><span>次</span>' : '<b>—</b>') + '</div>' +
        '<div class="mtrow-main"><b>' + esc(m.title) + (m.status === '草稿' ? '<span class="tag">草稿</span>' : '') + '</b>' +
        '<span class="mtrow-meta">' + [t ? t.m + '/' + t.d + '（' + WD[t.w] + '）' : '', n > 0 ? n + ' 個議案' : n === 0 ? '沒有議案' : '', m.location || ''].filter(Boolean).join('　') + (m.fileUrl ? '　' + icon('doc', 'ic-sm') + '附件' : '') + '</span></div>' +
        (st ? '<span class="pill ' + st.c + '">' + st.t + '</span>' : '') + icon('next', 'chev') + '</a>';
    }).join('') + '</div>';
  }
  function mtBody(d, r) {
    var list = d.meetings || [];
    var tree = mtTree(list);
    var type = r.a || '';
    var year = r.b !== '' ? Number(r.b) : null;
    var T = type ? tree.types[type] : null;
    if (mtTokens().length) {
      var scoped = list.filter(function (m) { return (!type || mtTypeOf(m) === type) && (year === null || mtYearOf(m) === year); });
      return mtSearchBody(scoped, type ? type + (year !== null ? ' ' + yearLabel(year) : '') : '');
    }
    if (!list.length) return empty('還沒有會議紀錄', perm('meetingManage') ? '按右上角「新增」把議程或紀錄放上來，會員就能在這裡查。' : '秘書處放上會議紀錄後會在這裡出現。');
    if (!type) {
      // 第一層：會議類型
      return '<div class="rows mt-tree">' + tree.order.map(function (ty) {
        var X = tree.types[ty];
        var ys = X.yearList.map(function (Y) { return Y.year; }).filter(Boolean);
        var span = ys.length > 1 ? ys[ys.length - 1] + '–' + ys[0] + ' 年度' : ys.length ? ys[0] + ' 年度' : '';
        return '<a class="mt-node" href="#/meetings/' + encodeURIComponent(ty) + '" data-nav>' + icon('minutes', 'mt-node-ic') +
          '<div class="mtrow-main"><b>' + esc(ty) + '</b><span class="mtrow-meta">' + X.count + ' 場' + (span ? '　' + span : '') + (X.latest ? '　最近：' + esc(X.latest.title) : '') + '</span></div>' + icon('next', 'chev') + '</a>';
      }).join('') + '</div>';
    }
    if (!T) return empty('沒有「' + type + '」的會議', '', '<a class="btn btn-ghost" href="#/meetings" data-nav>回會議類型</a>');
    if (year === null) {
      // 第二層：年度
      return '<div class="rows mt-tree">' + T.yearList.map(function (Y) {
        var decided = Y.items.filter(function (m) { return Array.isArray(m.motions) && m.motions.some(function (x) { return x.resolution; }); }).length;
        return '<a class="mt-node" href="#/meetings/' + encodeURIComponent(type) + '/' + (Y.year || 0) + '" data-nav>' +
          '<div class="mt-node-year"><b>' + (Y.year || '—') + '</b><span>年度</span></div>' +
          '<div class="mtrow-main"><b>' + yearLabel(Y.year) + (Y.term ? '<small class="mt-term">第 ' + Y.term + ' 屆</small>' : '') + '</b>' +
          '<span class="mtrow-meta">' + Y.count + ' 場' + (decided < Y.count ? '　' + (Y.count - decided) + ' 場尚未填決議' : '　決議都已登錄') + '</span></div>' + icon('next', 'chev') + '</a>';
      }).join('') + '</div>';
    }
    var Y = T.years[year];
    if (!Y) return empty(type + '在 ' + yearLabel(year) + '沒有會議', '', '<a class="btn btn-ghost" href="#/meetings/' + encodeURIComponent(type) + '" data-nav>回年度列表</a>');
    // 第三層：第幾次
    return mtSeqRows(Y.items);
  }

  function viewMeetings(r) {
    var d = mtData();
    var type = r.a || '';
    var year = r.b !== '' ? Number(r.b) : null;
    var title = !type ? '會議紀錄' : year === null ? type : type + '　' + yearLabel(year);
    var back = !type ? 'me' : year === null ? 'meetings' : 'meetings/' + encodeURIComponent(type);
    var add = perm('meetingManage') ? '<button type="button" class="btn btn-small" data-go="meeting-edit/new' + (type ? '?type=' + encodeURIComponent(type) + (year ? '&year=' + year : '') : '') + '">' + icon('plus') + '新增會議</button>' : '';
    var html = topbar({ back: back, title: title, actions: add }) + '<main class="view">';
    if (!d) return html + skeleton(5) + '</main>';
    if (d.__error) return html + errorBlock(d.__error) + '</main>';
    if (!d.total && !perm('meetingManage')) return html + empty('還沒有會議紀錄', '秘書處放上理事會、會員大會的議程與決議後，會員可以在這裡搜尋。') + '</main>';
    if (type) {
      html += '<nav class="crumbs" aria-label="位置"><a href="#/meetings" data-nav>會議紀錄</a>' +
        (year !== null ? '<a href="#/meetings/' + encodeURIComponent(type) + '" data-nav>' + esc(type) + '</a><span>' + esc(yearLabel(year)) + '</span>' : '<span>' + esc(type) + '</span>') + '</nav>';
    }
    html += '<div class="search">' + icon('search') + '<input type="search" data-filter="mt" placeholder="' + (type ? '搜尋' + esc(type) + (year !== null ? ' ' + yearLabel(year) : '') + '的案由、決議' : '搜尋所有會議的案由、決議、提案人') + '" value="' + esc(S.mtQuery || '') + '" aria-label="搜尋會議紀錄"></div>';
    html += '<div id="mt-list">' + mtBody(d, r) + '</div>';
    if (perm('meetingManage') && !d.total) html += '<p class="hint">也可以直接在試算表的「會議」「議案」工作表維護，App 會同步顯示。</p>';
    return html + '</main>';
  }

  function moCard(mo, i, target) {
    var sec = function (label, text) {
      return text ? '<div class="mo-sec"><h4>' + label + '</h4><div class="prose">' + richText(text) + '</div></div>' : '';
    };
    return '<article class="motion' + (target ? ' is-target' : '') + '" id="mo-' + esc(mo.id || i) + '"' + (target ? ' data-scroll-into-view' : '') + '>' +
      '<h3><span class="mt-no">' + esc(moLabel(mo, i)) + '</span>' + esc(mo.subject) + '</h3>' +
      (mo.proposer || mo.seconder ? '<p class="mo-who">' + (mo.proposer ? '提案人：' + esc(mo.proposer) : '') + (mo.seconder ? '　附署人：' + esc(mo.seconder) : '') + '</p>' : '') +
      sec('說明', mo.explain) + sec('辦法', mo.method) + moTable(mo.table) +
      '<div class="mo-res ' + (mo.resolution ? 'is-ok' : 'is-muted') + '"><h4>決議</h4>' + (mo.resolution ? '<div class="prose">' + richText(mo.resolution) + '</div>' : '<p>尚未決議</p>') + '</div></article>';
  }

  /** 附表文字（一行一列、欄位用 ｜ 隔開）→ 表格 */
  function moTable(text) {
    var rows = String(text || '').split('\n').map(function (ln) { return ln.trim(); }).filter(Boolean).map(function (ln) {
      return ln.replace(/^[｜|]|[｜|]$/g, '').split(/\s*[｜|\t]\s*/);
    });
    var cols = rows.reduce(function (a, r) { return Math.max(a, r.length); }, 0);
    if (!rows.length || cols < 2) return '';
    var cells = function (r, tag) { var out = ''; for (var i = 0; i < cols; i++) out += '<' + tag + '>' + esc(r[i] || '') + '</' + tag + '>'; return out; };
    return '<div class="mo-sec"><h4>附表</h4><div class="mo-table-wrap"><table class="mo-tbl"><thead><tr>' + cells(rows[0], 'th') + '</tr></thead><tbody>' +
      rows.slice(1).map(function (r) { return '<tr>' + cells(r, 'td') + '</tr>'; }).join('') + '</tbody></table></div></div>';
  }
  /** 已輸出的議程／會議記錄：Word、PDF 下載連結（看得到這場會議的人都看得到） */
  function mtDownloads(m) {
    var ex = m.exports || {};
    var rows = EXPORT_KINDS.map(function (k) {
      var e = ex[k[0]];
      if (!e || (!e.docx && !e.pdf)) return '';
      return '<div class="mt-dl"><div class="mt-dl-main">' + icon('doc') + '<div><b>' + esc(e.title || k[1]) + '</b><small>' + k[1] + (e.at ? '　' + fmtMD(e.at) + ' 輸出' : '') + '</small></div></div><div class="mt-dl-links">' +
        (e.demo ? '<span class="tag">示範，沒有實際檔案</span>' :
          (e.docx ? '<a class="btn btn-ghost btn-small" href="' + esc(e.docx) + '" data-ext aria-label="' + k[1] + ' Word 檔">Word</a>' : '') +
          (e.pdf ? '<a class="btn btn-ghost btn-small" href="' + esc(e.pdf) + '" data-ext aria-label="' + k[1] + ' PDF">PDF</a>' : '')) + '</div></div>';
    }).join('');
    return rows ? '<section class="block"><div class="block-head"><h2>會議文件</h2></div><div class="mt-dls">' + rows + '</div></section>' : '';
  }
  function mtAgendaView(m) {
    var ag = m.agenda || [];
    if (!ag.length) return '';
    return '<details class="mt-people mt-agenda"><summary>會議程序（' + ag.length + ' 項）</summary><ul>' + ag.map(function (a, i) {
      var c = a.c || '';
      if (a.k === 'attendance') c = '應到 ' + (m.expected || '—') + ' 人　實到 ' + (m.actual || '—') + ' 人' + (c ? '，' + c : '');
      return '<li><b>' + cnOf(i + 1) + '、' + esc(a.t) + '</b>' + (c ? '<div class="prose">' + richText(c) + '</div>' : '') + '</li>';
    }).join('') + '</ul></details>';
  }
  function mtAffairsView(m) {
    var af = m.affairs || [];
    if (!af.length) return '';
    var br = function (x) { return esc(x || '').replace(/\n/g, '<br>'); };
    return '<section class="block"><div class="block-head"><h2>會務報告</h2><small class="muted">' + af.length + ' 項</small></div><div class="mt-affairs">' + af.map(function (x) {
      return '<div class="af-item"><div class="af-date">' + br(String(x.d || '').replace(/^(\S+)\s+(\d{1,2}:\d{2}.*)$/, '$1\n$2')) + '</div><div class="af-main"><b>' + br(x.c) + '</b>' +
        (x.p ? '<span>' + br(x.p) + '</span>' : '') + (x.h ? '<small>' + esc(String(x.h).replace(/\n/g, '')) + '</small>' : '') + '</div></div>';
    }).join('') + '</div></section>';
  }

  function viewMeeting(r) {
    var m = mtFind(r.a);
    if (!m) {
      var one = ensure('meeting:' + r.a, function () { return Api.call('meeting', { id: r.a }); });
      if (!one) return topbar({ back: 'meetings', title: '會議紀錄' }) + '<main class="view">' + skeleton(4) + '</main>';
      if (one.__error) {
        return topbar({ back: 'meetings', title: '會議紀錄' }) + '<main class="view">' +
          (one.__error.code === 'NOT_FOUND' ? empty('找不到這場會議', '可能已被刪除，或你沒有權限查看。') : errorBlock(one.__error)) + '</main>';
      }
      m = one.meeting;
    }
    var html = topbar({ back: mtLevelPath(m), title: (m.type || '會議紀錄') + (mtYearOf(m) ? '　' + yearLabel(mtYearOf(m)) : '') }) + '<main class="view view-detail">';
    var st = mtStage(m) || { t: m.type || '會議', c: 'is-muted' };
    html += '<div class="detail-head"><span class="pill ' + st.c + '">' + st.t + '</span>' + (mtSub(m) ? '<span class="mt-headsub">' + esc(mtSub(m)) + '</span>' : '') +
      '<h1>' + esc(m.title) + '</h1>' +
      (m.status === '草稿' ? '<div class="banner is-muted">草稿：只有能管理會議紀錄的幹部看得到</div>' : '') + '</div>';
    var facts = [];
    if (m.date) facts.push(['clock', fmtDT(m.date)]);
    if (m.location) facts.push(['pin', m.location]);
    var people = [m.chair ? '主席：' + m.chair : '', m.host ? '司儀：' + m.host : '', m.recorder ? '記錄：' + m.recorder : ''].filter(Boolean).join('　');
    if (people) facts.push(['user', people]);
    if (m.expected || m.actual) facts.push(['users', '應到 ' + (m.expected || '—') + ' 人　實到 ' + (m.actual || '—') + ' 人']);
    if (facts.length) html += '<ul class="facts">' + facts.map(function (f) { return '<li>' + icon(f[0]) + '<span>' + esc(f[1]) + '</span></li>'; }).join('') + '</ul>';
    if (m.present || m.observers) {
      html += '<details class="mt-people"><summary>出席、列席名單</summary>' +
        (m.present ? '<p><b>出席</b>' + esc(m.present) + '</p>' : '') + (m.observers ? '<p><b>列席</b>' + esc(m.observers) + '</p>' : '') + '</details>';
    }
    if (m.fileUrl) html += '<a class="btn btn-ghost btn-block mt-file" href="' + esc(m.fileUrl) + '" data-ext>' + icon('doc') + '開啟會議檔案' + (m.fileName ? '：' + esc(m.fileName) : '') + '</a>';
    html += mtDownloads(m) + mtAgendaView(m) + mtAffairsView(m);
    var mos = m.motions || [];
    html += '<section class="block"><div class="block-head"><h2>討論事項</h2><small class="muted">' + (mos.length ? mos.length + ' 個議案' : '') + '</small></div>' +
      (mos.length ? mos.map(function (mo, i) { return moCard(mo, i, r.b && (mo.id === r.b || String(i) === r.b)); }).join('') : '<p class="muted">沒有登錄議案。</p>') + '</section>';
    if (m.note) html += '<section class="block"><div class="block-head"><h2>備註</h2></div><div class="prose">' + richText(m.note) + '</div></section>';
    html += '<p class="byline">' + (m.createdBy ? esc(m.createdBy) + '　' : '') + (m.updatedAt ? '更新於 ' + fmtDate(m.updatedAt) : '') + (perm('meetingManage') ? '　' + esc(audienceLabel(m.audience)) + '可看' : '') + '</p>';
    if (perm('meetingManage')) {
      if (!S.backendOld) html += '<section class="manage"><h2>輸出文件</h2><p class="hint manage-hint">照本會的固定格式產生 Word 和 PDF，存到雲端硬碟。議程的「決議」留白，會議記錄才印出決議。</p><div class="manage-actions">' +
        '<button type="button" class="btn btn-primary" data-act="mtExport" data-id="' + esc(m.id) + '" data-kind="agenda">' + icon('doc') + '輸出議程</button>' +
        '<button type="button" class="btn btn-ghost" data-act="mtExport" data-id="' + esc(m.id) + '" data-kind="minutes">' + icon('minutes') + '輸出會議記錄</button></div></section>';
      html += '<section class="manage"><h2>管理這場會議</h2><div class="manage-actions">' +
        '<button type="button" class="btn btn-ghost" data-go="meeting-edit/' + esc(m.id) + '">' + icon('edit') + '編輯</button>' +
        '<button type="button" class="btn btn-ghost is-danger" data-act="deleteMeeting" data-id="' + esc(m.id) + '">' + icon('trash') + '刪除</button></div></section>';
    }
    return html + '</main>';
  }

  /* ── 編輯：照文件的順序一步一步填 ── */

  function blankMotion() { return { id: '', no: '', subject: '', proposer: '', seconder: '', explain: '', method: '', resolution: '', table: '' }; }
  function blankAffair() { return { d: '', c: '', p: '', h: '' }; }
  function mtPristine(d) {
    return !d.title && !d.date && !d.fileUrl && !d.present && (d.motions || []).every(function (x) { return !x.subject && !x.explain && !x.method && !x.resolution; });
  }
  function mtDraftFor(r) {
    if (S.mtDraft && S.mtDraft.__for === r.a) {
      // 從某個類型／年度按「新增」進來、而草稿還沒打任何字：改用那個類型／年度當預設
      var q = r.q || {}, cur = S.mtDraft;
      var wantType = q.type || cur.type, wantYear = Number(q.year) || cur.year;
      if (r.a !== 'new' || !(q.type || q.year) || (wantType === cur.type && wantYear === cur.year) || !mtPristine(cur)) return cur;
    }
    var d;
    if (r.a === 'new') {
      var preset = r.q || {};
      d = { id: '', year: Number(preset.year) || new Date().getFullYear() - 1911, term: '', seq: '', type: preset.type || '理事會', title: '', date: '', location: '', chair: '', host: '', recorder: '秘書處',
        present: '', observers: '', expected: '', actual: '', note: '', fileUrl: '', fileName: '', audience: '會員', status: '發布', motions: [blankMotion()], affairs: [] };
      d.agenda = mtTemplate(d.type);
      // 同類型同年度已有會議時，次別預設接下去、屆別沿用
      var all = S.cache[mtKey()];
      if (all && all.meetings) {
        var same = all.meetings.filter(function (m) { return mtTypeOf(m) === d.type && mtYearOf(m) === d.year; });
        if (same.length) { d.seq = Math.max.apply(null, same.map(function (m) { return m.seq || 0; })) + 1; d.term = same[0].term || ''; }
      }
    } else {
      var m = mtFind(r.a);
      if (!m) return null;
      d = JSON.parse(JSON.stringify(m));
      d.motions = (d.motions || []).map(function (x) { return Object.assign(blankMotion(), x); });
      if (!d.motions.length) d.motions.push(blankMotion());
      d.agenda = d.agenda && d.agenda.length ? d.agenda.map(function (x) { return { t: x.t || '', c: x.c || '', k: x.k || '' }; }) : mtTemplate(d.type);
      d.affairs = (d.affairs || []).map(function (x) { return Object.assign(blankAffair(), x); });
    }
    d.__for = r.a;
    d.__paste = r.a === 'new';
    d.__agOpen = !agSame(d.agenda, mtTemplate(d.type));
    S.mtDraft = d;
    return d;
  }
  /** 把表單目前的內容收回 draft（新增、搬動項目前要先做，打到一半的字才不會不見） */
  function readMeetingForm(form) {
    var d = S.mtDraft;
    if (!form || !d) return d;
    ['title', 'year', 'term', 'seq', 'type', 'location', 'chair', 'host', 'recorder', 'present', 'observers', 'expected', 'actual', 'note', 'fileUrl', 'fileName', 'audience', 'status'].forEach(function (k) {
      var el = form.querySelector('[name="' + k + '"]:not([type=radio])') || form.querySelector('[name="' + k + '"]:checked');
      if (el) d[k] = el.value;
    });
    var dt = form.querySelector('[name="date"]');
    if (dt) d.date = fromInput(dt.value);
    var val = function (box, k) { var el = box.querySelector('[data-k="' + k + '"]'); return el ? el.value : ''; };
    if (form.querySelector('[data-ag-list]')) {
      d.agenda = Array.prototype.map.call(form.querySelectorAll('[data-ag]'), function (row) {
        return { t: val(row, 't'), c: val(row, 'c'), k: row.getAttribute('data-ag-k') || '' };
      });
      var box = form.querySelector('.ag-box');
      if (box) d.__agOpen = box.open;
    }
    if (form.querySelector('[data-af-list]')) {
      d.affairs = Array.prototype.map.call(form.querySelectorAll('[data-af]'), function (row) {
        return { d: val(row, 'd'), c: val(row, 'c'), p: val(row, 'p'), h: val(row, 'h') };
      });
    }
    var cards = form.querySelectorAll('[data-mo]');
    var list = [];
    Array.prototype.forEach.call(cards, function (card) {
      var mo = blankMotion();
      mo.id = card.getAttribute('data-mo-id') || '';
      MO_KEYS.forEach(function (k) { mo[k] = val(card, k); });
      var ex = card.querySelector('[data-k="extra"]');
      mo.no = (ex && ex.checked ? '臨時' : '') + String(mo.no || '').trim().replace(/^臨時動議|^臨時|^臨/, '');
      list.push(mo);
    });
    if (cards.length) d.motions = list;
    return d;
  }
  /** 上、下、刪除三顆小按鈕（議程項目、會務報告、議案共用） */
  function rowTools(prefix, i, total, what) {
    return '<div class="mo-tools">' +
      '<button type="button" class="iconbtn" data-act="' + prefix + 'Move" data-i="' + i + '" data-d="-1" aria-label="往上"' + (i === 0 ? ' disabled' : '') + '>' + icon('up') + '</button>' +
      '<button type="button" class="iconbtn" data-act="' + prefix + 'Move" data-i="' + i + '" data-d="1" aria-label="往下"' + (i === total - 1 ? ' disabled' : '') + '>' + icon('down') + '</button>' +
      '<button type="button" class="iconbtn is-danger" data-act="' + prefix + 'Del" data-i="' + i + '" aria-label="刪除' + what + '">' + icon('trash') + '</button></div>';
  }
  function stepHead(n, title, sub) {
    return '<div class="block-head step-head"><h2><span class="step-no">' + n + '</span>' + title + '</h2>' + (sub ? '<small class="muted">' + sub + '</small>' : '') + '</div>';
  }
  var AG_NOTE = {
    attendance: '自動印出「應到：○ 人　實到：○ 人」，人數在第 3 步填',
    affairs: '自動印出第 5 步的會務報告表格',
    motions: '自動印出第 6 步的討論事項',
    extra: '勾了「臨時動議」的議案會印在這一項下面'
  };
  var AG_PH = {
    attendance: '補充（選填），如：已達法定人數',
    affairs: '沒有表格時要印的文字（選填）',
    motions: '沒有議案時可填「無」（選填）',
    extra: '沒有臨時動議時可填「無」（選填）'
  };
  function agRow(a, i, total) {
    // 高度先照內容估（手機一行約 16 個字），打字時不會只看到半行
    var rows = Math.min(10, String(a.c || '').split('\n').reduce(function (n, ln) { return n + Math.max(1, Math.ceil(ln.length / 16)); }, 0));
    return '<div class="ag-row" data-ag="' + i + '" data-ag-k="' + esc(a.k || '') + '"><div class="ag-head"><span class="ag-no">' + cnOf(i + 1) + '、</span>' +
      '<input data-k="t" value="' + esc(a.t || '') + '" maxlength="60" placeholder="項目名稱" aria-label="第 ' + (i + 1) + ' 項的名稱">' + rowTools('mtAg', i, total, '這一項') + '</div>' +
      (AG_NOTE[a.k] ? '<p class="ag-note">' + AG_NOTE[a.k] + '</p>' : '') +
      '<textarea data-k="c" rows="' + rows + '" maxlength="3000" placeholder="' + esc(AG_PH[a.k] || '內容（選填）') + '" aria-label="第 ' + (i + 1) + ' 項的內容">' + esc(a.c || '') + '</textarea></div>';
  }
  function afRow(r, i, total) {
    var id = function (k) { return 'af-' + k + '-' + i; };
    return '<fieldset class="motion-edit af-row" data-af="' + i + '"><div class="mo-edit-head"><legend>第 ' + (i + 1) + ' 列</legend>' + rowTools('mtAf', i, total, '這一列') + '</div>' +
      '<div class="field-row"><div class="field"><label for="' + id('d') + '">日期/時間</label><input id="' + id('d') + '" data-k="d" value="' + esc(r.d || '') + '" placeholder="11/6(五) 16:00" maxlength="60"></div>' +
      '<div class="field"><label for="' + id('h') + '">承辦分會</label><input id="' + id('h') + '" data-k="h" value="' + esc(r.h || '') + '" placeholder="○○國際青年商會" maxlength="60"></div></div>' +
      '<div class="field"><label for="' + id('c') + '">活動內容</label><textarea id="' + id('c') + '" data-k="c" rows="2" maxlength="200" placeholder="例如：○○青商會長交接暨理監事宣誓就職典禮">' + esc(r.c || '') + '</textarea></div>' +
      '<div class="field"><label for="' + id('p') + '">地點</label><textarea id="' + id('p') + '" data-k="p" rows="2" maxlength="200" placeholder="餐廳或會館名稱，可以換行再寫地址">' + esc(r.p || '') + '</textarea></div></fieldset>';
  }
  function moEditCard(mo, i, total) {
    var ta = function (k, label, rows, ph) {
      return '<div class="field"><label for="mo-' + k + '-' + i + '">' + label + '</label><textarea id="mo-' + k + '-' + i + '" data-k="' + k + '" rows="' + rows + '" placeholder="' + esc(ph || '') + '">' + esc(mo[k] || '') + '</textarea></div>';
    };
    var extra = /^臨/.test(mo.no || '');
    var no = String(mo.no || '').replace(/^臨時動議|^臨時|^臨/, '');
    return '<fieldset class="motion-edit" data-mo="' + i + '" data-mo-id="' + esc(mo.id || '') + '"><div class="mo-edit-head"><legend>議案 ' + (i + 1) + '</legend>' + rowTools('mtMo', i, total, '這個議案') + '</div>' +
      '<div class="field-row mo-row"><div class="field"><label for="mo-no-' + i + '">案號</label><input id="mo-no-' + i + '" data-k="no" value="' + esc(no) + '" placeholder="自動" maxlength="20"></div>' +
      '<div class="field grow"><label for="mo-subject-' + i + '">案由</label><textarea id="mo-subject-' + i + '" data-k="subject" rows="3" placeholder="提請通過…討論案" maxlength="500">' + esc(mo.subject || '') + '</textarea></div></div>' +
      '<div class="field-row"><div class="field"><label for="mo-proposer-' + i + '">提案人</label><input id="mo-proposer-' + i + '" data-k="proposer" value="' + esc(mo.proposer || '') + '" placeholder="理事 王○○" maxlength="60"></div>' +
      '<div class="field"><label for="mo-seconder-' + i + '">附署人</label><input id="mo-seconder-' + i + '" data-k="seconder" value="' + esc(mo.seconder || '') + '" placeholder="副會長 林○○" maxlength="60"></div></div>' +
      ta('explain', '說明', 3, '依…辦理；如附件一') + ta('method', '辦法', 3, '1. 時間：\n2. 地點：\n3. 經費：') +
      '<details class="mo-table"' + (mo.table ? ' open' : '') + '><summary>附表（選填，例如入會申請名單）</summary>' +
      '<textarea id="mo-table-' + i + '" data-k="table" rows="4" maxlength="3000" aria-label="附表" placeholder="姓名｜任職公司｜出生年次｜地址｜推薦人\n王○○｜○○公司｜84｜台中市…｜林○○">' + esc(mo.table || '') + '</textarea>' +
      '<p class="hint">一行是表格的一列，欄位之間用「｜」隔開（半形 | 也可以），第一行是標題列。印出來會是有框線的表格。</p></details>' +
      ta('resolution', '決議', 2, '開會後再填，例如「照說明及辦法通過」。議程會留白，會議記錄才印出來') +
      '<label class="check mo-extra"><input type="checkbox" data-k="extra"' + (extra ? ' checked' : '') + '>這是臨時動議（印在「臨時動議」下面）</label>' +
      '</fieldset>';
  }

  function viewMeetingEdit(r) {
    if (!perm('meetingManage')) return forbidden();
    var isNew = r.a === 'new';
    var d = mtDraftFor(r);
    if (!d) {
      var one = ensure('meeting:' + r.a, function () { return Api.call('meeting', { id: r.a }); });
      if (!one) return topbar({ back: 'meetings', title: '編輯會議' }) + '<main class="view">' + skeleton(4) + '</main>';
      if (one.__error) return topbar({ back: 'meetings', title: '編輯會議' }) + '<main class="view">' + errorBlock(one.__error) + '</main>';
      d = mtDraftFor(r);
    }
    var types = MT_TYPES.slice();
    if (d.type && types.indexOf(d.type) < 0) types.unshift(d.type);
    var html = topbar({ back: isNew ? 'meetings' : 'meeting/' + d.id, title: isNew ? '新增會議' : '編輯會議' }) +
      '<main class="view"><form class="form mt-form" data-form="meeting" novalidate><input type="hidden" name="id" value="' + esc(d.id || '') + '">';
    if (S.backendOld) html += '<div class="banner is-muted">後端還沒更新，「會議程序」「會務報告」「附表」暫時存不起來，也還不能輸出文件；其他欄位照常。</div>';
    html += '<p class="mt-intro">照順序填完 1～7，儲存後就能一鍵輸出本會固定格式的議程（Word、PDF）；開完會回來補上決議，再輸出會議記錄。</p>';
    html += '<details class="paste"' + (d.__paste ? ' open' : '') + '><summary>' + icon('wand') + '已經有議程或紀錄的文字？貼上來自動帶入</summary>' +
      '<p class="hint">把 Word 裡的會議議程或會議紀錄全選、複製，貼到下面再按「解析帶入」。會抓出時間、地點、主席、出席名單、會議程序，以及每個案由的提案人、說明、辦法、決議。一次貼一場會議就好，附件裡的其他會議請分開新增。</p>' +
      '<textarea id="mt-paste" rows="6" placeholder="時間：115 年 11 月 5 日(星期四)20:00&#10;地點：本會會館&#10;主席：會長 ○○○　司儀：秘書長 ○○○　記錄：秘書處&#10;…&#10;案由(一)：提請通過…討論案&#10;　（提案人：理事 ○○○　附署人：副會長 ○○○）&#10;　說明：…&#10;　辦法：…&#10;　決議：…"></textarea>' +
      '<button type="button" class="btn btn-ghost" data-act="mtParse">' + icon('wand') + '解析帶入</button></details>';

    // 1 會議
    html += '<section class="block step">' + stepHead(1, '哪一場會議') +
      '<div class="field-row">' +
      field('會議類型', '<select id="mt-type" name="type">' + types.map(function (c) { return '<option' + (c === d.type ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select>', '', 'mt-type') +
      field('年度（民國）', '<input id="mt-year" name="year" type="number" inputmode="numeric" min="1" max="200" value="' + esc(d.year || '') + '">', '', 'mt-year') + '</div>' +
      '<div class="field-row">' +
      field('屆別', '<input id="mt-term" name="term" type="number" inputmode="numeric" min="1" max="999" value="' + esc(d.term || '') + '" placeholder="30">', '', 'mt-term') +
      field('第幾次', '<input id="mt-seq" name="seq" type="number" inputmode="numeric" min="1" max="999" value="' + esc(d.seq || '') + '" placeholder="11">', '', 'mt-seq') + '</div>' +
      field('會議名稱', '<input id="mt-title" name="title" required maxlength="120" value="' + esc(d.title || '') + '" placeholder="例如：第三十屆第十一次理事會">', '填了屆別和第幾次會自動命名，可以再改。文件標題會自動加上「會議議程」或「會議記錄」。', 'mt-title') +
      field('會議時間', '<input id="mt-date" type="datetime-local" name="date" value="' + toInput(d.date) + '">', '', 'mt-date') +
      field('地點', '<input id="mt-loc" name="location" maxlength="120" value="' + esc(d.location || '') + '" placeholder="本會會館">', '', 'mt-loc') + '</section>';

    // 2 主席、司儀、記錄
    html += '<section class="block step">' + stepHead(2, '主席、司儀、記錄') +
      field('主席', '<input id="mt-chair" name="chair" maxlength="60" value="' + esc(d.chair || '') + '" placeholder="會長 ○○○">', '', 'mt-chair') +
      '<div class="field-row">' +
      field('司儀', '<input id="mt-host" name="host" maxlength="60" value="' + esc(d.host || '') + '" placeholder="秘書長 ○○○">', '', 'mt-host') +
      field('記錄', '<input id="mt-rec" name="recorder" maxlength="60" value="' + esc(d.recorder || '') + '">', '', 'mt-rec') + '</div></section>';

    // 3 出席
    html += '<section class="block step">' + stepHead(3, '出席、列席') +
      '<div class="field-row">' +
      field('應到人數', '<input id="mt-exp" name="expected" inputmode="numeric" maxlength="10" value="' + esc(d.expected || '') + '">', '', 'mt-exp') +
      field('實到人數', '<input id="mt-act" name="actual" inputmode="numeric" maxlength="10" value="' + esc(d.actual || '') + '" placeholder="開會後填">', '', 'mt-act') + '</div>' +
      field('出席', '<textarea id="mt-present" name="present" rows="2" maxlength="1000" placeholder="開會後填，用「、」分隔姓名">' + esc(d.present || '') + '</textarea>', '', 'mt-present') +
      field('列席', '<textarea id="mt-obs" name="observers" rows="2" maxlength="1000" placeholder="開會後填">' + esc(d.observers || '') + '</textarea>', '', 'mt-obs') + '</section>';

    // 4 會議程序
    var changed = !agSame(d.agenda, mtTemplate(d.type));
    html += '<section class="block step">' + stepHead(4, '會議程序', d.agenda.length + ' 項') +
      '<p class="ag-flow">' + d.agenda.map(function (a, i) { return '<span>' + cnOf(i + 1) + '、' + esc(a.t || '（未命名）') + '</span>'; }).join('') + '</p>' +
      '<details class="ag-box"' + (d.__agOpen ? ' open' : '') + '><summary>' + (changed ? '程序已調整，點這裡繼續修改' : '沿用「' + esc(d.type) + '」的固定程序。要改順序、增減項目或填內容，點這裡') + '</summary>' +
      '<p class="hint ag-hint">項目會自動編號一、二、三…。議程的內容通常留白；開完會要輸出會議記錄前，再到各項填「略」「無」「無異議認可」等。</p>' +
      '<div data-ag-list>' + d.agenda.map(function (a, i) { return agRow(a, i, d.agenda.length); }).join('') + '</div>' +
      '<div class="ag-actions"><button type="button" class="btn btn-ghost" data-act="mtAgAdd">' + icon('plus') + '新增一項</button>' +
      '<button type="button" class="btn btn-ghost" data-act="mtAgReset"' + (changed ? '' : ' disabled') + '>還原成固定程序</button></div></details></section>';

    // 5 會務報告
    html += '<section class="block step">' + stepHead(5, '會務報告', d.affairs.length ? d.affairs.length + ' 列' : '選填') +
      '<p class="hint step-hint">近期要參加的活動，印出來是「日期/時間、活動內容、地點、承辦分會」四欄的表格。</p>' +
      '<div data-af-list>' + d.affairs.map(function (x, i) { return afRow(x, i, d.affairs.length); }).join('') + '</div>' +
      '<div class="ag-actions"><button type="button" class="btn btn-ghost" data-act="mtAfAdd">' + icon('plus') + '新增一列</button>' +
      '<button type="button" class="btn btn-ghost" data-act="mtAfImport">' + icon('calendar') + '帶入本會近期活動</button></div></section>';

    // 6 討論事項
    html += '<section class="block step">' + stepHead(6, '討論事項', d.motions.length + ' 個議案') +
      d.motions.map(function (mo, i) { return moEditCard(mo, i, d.motions.length); }).join('') +
      '<button type="button" class="btn btn-ghost btn-block" data-act="mtMoAdd">' + icon('plus') + '新增議案</button></section>';

    // 7 其他
    html += '<section class="block step">' + stepHead(7, '附件與公開範圍') +
      field('備註', '<textarea id="mt-note" name="note" rows="2" maxlength="2000" placeholder="只在 App 裡顯示，不會印在文件上（選填）">' + esc(d.note || '') + '</textarea>', '', 'mt-note') +
      '<div class="field"><label for="mt-filepick">會議檔案（選填）</label>' +
      (d.fileUrl ? '<div class="mt-filebox"><a href="' + esc(d.fileUrl) + '" data-ext>' + icon('doc') + esc(d.fileName || '已附上檔案') + '</a><button type="button" class="linkbtn is-danger-text" data-act="mtFileClear">移除</button></div>' : '') +
      '<input type="hidden" name="fileUrl" value="' + esc(d.fileUrl || '') + '"><input type="hidden" name="fileName" value="' + esc(d.fileName || '') + '">' +
      '<input id="mt-filepick" type="file" accept=".pdf,.jpg,.jpeg,.png,.doc,.docx,application/pdf,image/jpeg,image/png" data-mt-file><p id="mt-file-status" class="hint">' + (d.fileUrl ? '要換檔案就再選一次。' : '附件、簽到表掃描檔等。選擇後會上傳到本會的 Google 雲端硬碟「會議紀錄」資料夾。10MB 以內。') + '</p></div>' +
      field('誰看得到', '<select id="mt-aud" name="audience">' + audienceOptions(d.audience) + '</select>', '', 'mt-aud') +
      '<fieldset class="field"><legend>狀態</legend><div class="radios">' +
      '<label><input type="radio" name="status" value="發布"' + (d.status !== '草稿' ? ' checked' : '') + '>發布</label>' +
      '<label><input type="radio" name="status" value="草稿"' + (d.status === '草稿' ? ' checked' : '') + '>草稿（只有管理的幹部看得到）</label></div></fieldset></section>';

    html += '<div class="form-actions mt-save"><p class="hint">輸出的 Word 和 PDF 會存到雲端硬碟，會議頁面也會出現下載連結。議程的「決議」留白；會議記錄會印出決議。</p>' +
      (S.backendOld ? '' :
      '<button type="button" class="btn btn-primary btn-block" data-act="mtSaveExport" data-kind="agenda">' + icon('doc') + '儲存並輸出議程</button>' +
      '<button type="button" class="btn btn-ghost btn-block" data-act="mtSaveExport" data-kind="minutes">' + icon('minutes') + '儲存並輸出會議記錄</button>') +
      '<button type="submit" class="btn btn-ghost btn-block">只儲存，先不輸出</button></div>' +
      (isNew ? '' : '<button type="button" class="btn btn-ghost is-danger btn-block" data-act="deleteMeeting" data-id="' + esc(d.id) + '">' + icon('trash') + '刪除這場會議</button>') +
      '</form></main>';
    return html;
  }

  /** 屆別、第幾次、類型 → 「第三十屆第十一次理事會」；組不出來就回空字串 */
  function mtAutoTitle(d) {
    var term = Number(d.term), seq = Number(d.seq);
    if (!term || !seq || !d.type || ['其他', '籌備會', '委員會'].indexOf(d.type) >= 0) return '';
    return '第' + cnOf(term) + '屆第' + cnOf(seq) + '次' + d.type;
  }
  /** 改了類型／屆別／第幾次：名稱還沒自己打過就自動命名；程序還沒動過就換成新類型的固定程序 */
  function mtMetaChanged(el) {
    var form = el.closest('form'), cur = S.mtDraft;
    if (!form || !cur) return;
    var prevType = cur.type, prevAuto = mtAutoTitle(cur);
    var d = readMeetingForm(form);
    var auto = mtAutoTitle(d), titleEl = form.querySelector('[name="title"]');
    if (auto && titleEl && (!titleEl.value.trim() || titleEl.value.trim() === prevAuto)) { titleEl.value = auto; d.title = auto; }
    if (el.name === 'type' && d.type !== prevType && agSame(d.agenda, mtTemplate(prevType))) {
      d.agenda = mtTemplate(d.type);
      render();
      var sel = document.getElementById('mt-type');
      if (sel) sel.focus();
    }
  }

  /** 儲存；after = 'agenda'／'minutes' 時存完直接輸出那一種文件 */
  function mtSave(form, btn, after) {
    var d = readMeetingForm(form);
    var title = String(d.title || '').trim();
    if (!title) { toast('請填寫會議名稱', 'error'); form.querySelector('[name="title"]').focus(); return; }
    if (!d.year && !d.date) { toast('請填寫年度或會議時間', 'error'); form.querySelector('[name="year"]').focus(); return; }
    var motions = d.motions.filter(function (x) { return String(x.subject || '').trim(); });
    var payload = {};
    ['id', 'year', 'term', 'seq', 'type', 'date', 'location', 'chair', 'host', 'recorder', 'present', 'observers', 'expected', 'actual', 'note', 'fileUrl', 'fileName', 'audience', 'status'].forEach(function (k) { payload[k] = d[k]; });
    payload.title = title;
    payload.motions = motions;
    payload.agenda = d.agenda.filter(function (a) { return String(a.t || '').trim(); }).map(function (a) { return { t: a.t, c: a.c, k: a.k }; });
    payload.affairs = d.affairs.filter(function (x) { return String(x.d + x.c + x.p + x.h).trim(); });
    busy(btn, Api.call('saveMeeting', { meeting: payload })).then(function (res) {
      invalidate('meetings:'); invalidate('meeting:');
      S.cache['meeting:' + res.meeting.id] = { meeting: res.meeting };
      S.mtDraft = null;
      if (!d.id) S.meetingsInfo.count++;
      if (!S.meetingsInfo.latest || !S.meetingsInfo.latest.date || (res.meeting.date && res.meeting.date >= S.meetingsInfo.latest.date) || S.meetingsInfo.latest.id === res.meeting.id) {
        S.meetingsInfo.latest = res.meeting;
      }
      go('meeting/' + res.meeting.id, true);
      if (after) mtRunExport(res.meeting.id, after, '');
      else toast(d.id ? '會議已更新' : '會議已新增' + (motions.length ? '，' + motions.length + ' 個議案' : ''));
    }).catch(fail);
  }

  /** 輸出 Word＋PDF：先顯示「產生中」，好了換成下載連結 */
  function mtRunExport(id, kind, title) {
    var label = kind === 'minutes' ? '會議記錄' : '議程';
    openSheet('<div class="export-wait" role="status"><span class="spinner"></span><h2 class="sheet-title">正在產生' + label + '…</h2>' +
      '<p class="sheet-text">Word 和 PDF 會存到雲端硬碟的「會議紀錄」資料夾，大約 10～30 秒，請不要關掉這個畫面。</p></div>', '正在產生' + label);
    Api.call('exportMeeting', { id: id, kind: kind, title: title || '' }).then(function (res) {
      mtStore(res.meeting);
      if (route().name === 'meeting') render();
      var html = '<h2 class="sheet-title">' + label + '已輸出</h2><p class="sheet-text">「' + esc(res.title) + '」' +
        (res.demo ? '（示範模式不會真的產生檔案；正式使用時這裡會是雲端硬碟上的 Word 和 PDF。）' : '已存到雲端硬碟，會議頁面的「會議文件」也看得到。') + '</p><div class="export-links">';
      if (res.docx && !res.demo) html += '<a class="btn btn-primary btn-block" href="' + esc(res.docx) + '" data-ext>' + icon('doc') + '開啟 Word 檔</a>';
      if (res.pdf && !res.demo) html += '<a class="btn ' + (res.docx ? 'btn-ghost' : 'btn-primary') + ' btn-block" href="' + esc(res.pdf) + '" data-ext>' + icon('doc') + '開啟 PDF</a>';
      html += '</div>';
      if (res.demo) html += '<button type="button" class="btn btn-primary btn-block" data-act="closeSheet">知道了</button>';
      if (!res.pdf) html += '<div class="banner is-muted"><b>這次沒有轉出 PDF</b><br>Word 檔沒問題。可以用 Word 開啟後「另存新檔 → PDF」，或稍後再輸出一次。' + (res.pdfError ? '<br><small>' + esc(res.pdfError) + '</small>' : '') + '</div>';
      if (res.shared === false) html += '<div class="banner is-muted">檔案無法自動開放分享，其他會員可能打不開。請到雲端硬碟把檔案設為「知道連結的人可檢視」。</div>';
      if (res.folderUrl) html += '<p class="export-folder"><a class="linkbtn" href="' + esc(res.folderUrl) + '" data-ext>' + icon('next') + '開啟雲端硬碟的資料夾</a></p>';
      openSheet(html, label + '已輸出');
    }).catch(function (e) {
      closeSheet();
      fail(e);
    });
  }
  /** 把後端回來的會議放回快取（列表和單筆都換掉） */
  function mtStore(m) {
    if (!m || !m.id) return;
    Object.keys(S.cache).forEach(function (k) {
      var d = S.cache[k];
      if (k.indexOf('meetings:') === 0 && d && Array.isArray(d.meetings)) {
        d.meetings = d.meetings.map(function (x) { return x.id === m.id ? m : x; });
      }
    });
    S.cache['meeting:' + m.id] = { meeting: m };
  }

  /* ── 貼上議程／紀錄文字 → 欄位與案由 ── */

  var CN_DIGITS = { '零': 0, '○': 0, '〇': 0, '一': 1, '二': 2, '兩': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };
  function cnNum(s) {
    s = String(s || '').trim();
    if (!s) return 0;
    if (/^\d+$/.test(s)) return Number(s);
    var n = 0, cur = 0;
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i);
      if (ch === '十') { n += (cur || 1) * 10; cur = 0; }
      else if (ch === '百') { n += (cur || 1) * 100; cur = 0; }
      else if (CN_DIGITS.hasOwnProperty(ch)) cur = CN_DIGITS[ch];
      else return 0;
    }
    return n + cur;
  }
  function guessMeetingType(title) {
    if (/會員大會/.test(title)) return '會員大會';
    if (/理監事/.test(title)) return '理監事會';
    if (/理事會/.test(title)) return '理事會';
    if (/監事會/.test(title)) return '監事會';
    if (/籌備/.test(title)) return '籌備會';
    if (/委員會/.test(title)) return '委員會';
    return '其他';
  }
  var TITLE_LINE = /^(第[一二三四五六七八九十百\d]+屆|[\d一二三四五六七八九十百]+年度)[^\n]*?(會議|大會|籌備會|委員會)\s*(議程|紀錄|記錄)?/;
  function parseMinutes(text) {
    var src = String(text || '').replace(/\r\n?/g, '\n').replace(/[ \t　]+$/gm, '');
    var lines = src.split('\n');
    // 文件裡可能附了好幾場會議（附件一、二…）：只處理第一場
    var titleAt = [];
    lines.forEach(function (ln, i) {
      var s = ln.trim();
      if (TITLE_LINE.test(s) && !/提請|通過|案由|決議/.test(s) && s.length < 60) titleAt.push(i);
    });
    var extra = 0;
    if (titleAt.length > 1) { extra = titleAt.length - 1; src = lines.slice(0, titleAt[1]).join('\n'); lines = src.split('\n'); }
    var h = { motions: [] };
    var rawTitle = titleAt.length ? lines[titleAt[0]].trim() : '';
    if (rawTitle) {
      var t = rawTitle.replace(/\s+/g, '');
      var yr = /[（(](\d{2,4})年度[)）]/.exec(t);
      if (yr) h.year = Number(yr[1]) > 1911 ? Number(yr[1]) - 1911 : Number(yr[1]);
      t = t.replace(/[（(][^()（）]*年度[)）]/, '');
      var tm = /第([一二三四五六七八九十百\d]+)屆/.exec(t); if (tm) h.term = cnNum(tm[1]);
      var sq = /第([一二三四五六七八九十百\d]+)次/.exec(t); if (sq) h.seq = cnNum(sq[1]);
      t = t.replace(/(會議)?(議程|紀錄|記錄)$/, '');
      if (/會會議$/.test(t)) t = t.replace(/會議$/, ''); else if (/會議$/.test(t)) t = t.replace(/議$/, '');
      h.title = t;
      h.type = guessMeetingType(t);
    }
    var m;
    if ((m = /時間\s*[:：]\s*(\d{2,4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日(?:[^\n\d]*?(\d{1,2})\s*[:：]\s*(\d{2}))?/.exec(src))) {
      var y = Number(m[1]); if (y < 1911) y += 1911;
      h.date = y + '-' + pad(Number(m[2])) + '-' + pad(Number(m[3])) + 'T' + (m[4] ? pad(Number(m[4])) + ':' + m[5] : '00:00');
      if (!h.year) h.year = y - 1911;
    }
    var one = function (re) { var r = re.exec(src); return r ? r[1].replace(/\s+/g, ' ').trim() : ''; };
    var loc = /(?:^|\n)\s*地點\s*[:：]\s*([^\n]+)/.exec(src);
    h.location = loc ? loc[1].trim() : '';
    h.chair = one(/主席\s*[:：]\s*(.+?)\s*(?=(?:司儀|記錄|紀錄)\s*[:：]|\n|$)/);
    h.host = one(/司儀\s*[:：]\s*(.+?)\s*(?=(?:記錄|紀錄|主席)\s*[:：]|\n|$)/);
    h.recorder = one(/(?:記錄|紀錄)\s*[:：]\s*(.+?)\s*(?=(?:司儀|主席)\s*[:：]|\n|$)/);
    var names = function (re) { var r = re.exec(src); return r ? r[1].replace(/\s+/g, '').replace(/[,，]/g, '、').replace(/、+$/, '') : ''; };
    h.present = names(/(?:^|\n)\s*出席\s*[:：]\s*([\s\S]*?)(?=\n\s*(?:列席|[一二三四五六七八九十]+、|報告出席)|$)/);
    h.observers = names(/(?:^|\n)\s*列席\s*[:：]\s*([\s\S]*?)(?=\n\s*(?:[一二三四五六七八九十]+、|報告出席|出席\s*[:：])|$)/);
    h.expected = one(/應到\s*[:：]\s*(\d+)/);
    h.actual = one(/實到\s*[:：]\s*(\d+)/);
    // 案由
    var re = /案由\s*[（(]\s*([一二三四五六七八九十百\d]+)\s*[)）]\s*[:：]/g, starts = [], mm;
    var tempAt = (function () { var r = /臨時動議\s*[:：]/.exec(src); return r ? r.index : -1; })();
    while ((mm = re.exec(src))) starts.push({ no: mm[1], at: mm.index, end: mm.index + mm[0].length });
    var K = { '說明': 'explain', '辦法': 'method', '決議': 'resolution' };
    starts.forEach(function (st, i) {
      var block = src.slice(st.end, i + 1 < starts.length ? starts[i + 1].at : src.length);
      block = block.replace(/\n\s*(?:[一二三四五六七八九十]+、\s*)?(?:臨時動議|自由發言|法制顧問講評|散\s*會|附件[一二三四五六七八九十]*)[\s\S]*$/, '');
      var sec = { subject: '', explain: '', method: '', resolution: '' };
      var labels = /(^|\n)\s*(說明|辦法|決議)\s*[:：]/g, lm, cur = { k: 'subject', at: 0 };
      while ((lm = labels.exec(block))) {
        sec[cur.k] += block.slice(cur.at, lm.index);
        cur = { k: K[lm[2]], at: lm.index + lm[0].length };
      }
      sec[cur.k] += block.slice(cur.at);
      var mo = blankMotion();
      mo.no = (tempAt >= 0 && st.at > tempAt ? '臨時' : '') + st.no;
      var pr = /提案人\s*[:：]?\s*(.+?)\s*(?=附署人|[)）]|\n|$)/.exec(sec.subject); if (pr) mo.proposer = pr[1].trim();
      var se = /附署人\s*[:：]?\s*(.+?)\s*(?=[)）]|\n|$)/.exec(sec.subject); if (se) mo.seconder = se[1].trim();
      mo.subject = sec.subject.replace(/[（(]\s*提案人[\s\S]*?([)）]|$)/, '').replace(/提案人[\s\S]*$/, '').replace(/\s*\n\s*/g, '').replace(/\s{2,}/g, ' ').trim();
      ['explain', 'method', 'resolution'].forEach(function (k) {
        mo[k] = sec[k].split('\n').map(function (ln) { return ln.trim(); }).filter(Boolean).join('\n');
      });
      if (mo.subject) h.motions.push(mo);
    });
    // 會議程序：一、二、三…編號往上走的項目（編號往回跳的不算，免得把說明裡的「一、」當成程序）
    var itemRe = /(?:^|\n)[ \t　]*([一二三四五六七八九十]{1,3})、[ \t　]*([^\n:：]{2,30})[:：]?[ \t　]*([^\n]*)/g, items = [], im, lastNo = 0;
    while ((im = itemRe.exec(src))) {
      var no = cnNum(im[1]);
      if (no <= lastNo || no > lastNo + 8) continue;
      lastNo = no;
      items.push({ t: im[2].trim(), inline: im[3].trim(), start: im.index, bodyAt: im.index + im[0].length });
    }
    if (items.length >= 4) {
      var affairs = [];
      h.agenda = items.map(function (it, i) {
        var body = src.slice(it.bodyAt, i + 1 < items.length ? items[i + 1].start : src.length).split('\n').map(function (ln) { return ln.trim(); }).filter(Boolean);
        var k = /出席人數/.test(it.t) ? 'attendance' : /會務報告/.test(it.t) ? 'affairs' : /討論(事項|提案)/.test(it.t) ? 'motions' : /臨時動議/.test(it.t) ? 'extra' : '';
        var c = it.inline;
        if (k === 'attendance') c = c.replace(/應到\s*[:：]?\s*\d*\s*人?/, '').replace(/實到\s*[:：]?\s*\d*\s*人?/, '').replace(/^[\s，,、。]+|[\s，,、。]+$/g, '');
        else if (k === 'affairs') {
          body.forEach(function (ln) {      // 從 Word 複製表格時欄位之間是 Tab；抓得到就帶入，抓不到請手動填
            var cells = ln.split('\t').map(function (x) { return x.trim(); });
            if (cells.length >= 3 && !/活動內容/.test(ln)) affairs.push({ d: cells[0], c: cells[1], p: cells[2], h: cells[3] || '' });
          });
        } else if (!k && i + 1 < items.length) {
          var stop = body.findIndex(function (ln) { return /^(附件|案由)/.test(ln); });
          var extraLines = (stop >= 0 ? body.slice(0, stop) : body).slice(0, 15);
          if (extraLines.length) c = (c ? c + '\n' : '') + extraLines.join('\n');
        }
        return { t: it.t, c: c, k: k };
      });
      var seenKind = {};
      h.agenda.forEach(function (a) { if (a.k && seenKind[a.k]) a.k = ''; if (a.k) seenKind[a.k] = true; });
      if (affairs.length) h.affairs = affairs;
    }
    h.extraMeetings = extra;
    return h;
  }

  function mtApplyParsed(form, p) {
    var d = readMeetingForm(form);
    ['title', 'type', 'date', 'location', 'chair', 'host', 'recorder', 'present', 'observers', 'expected', 'actual'].forEach(function (k) { if (p[k]) d[k] = p[k]; });
    ['year', 'term', 'seq'].forEach(function (k) { if (p[k]) d[k] = p[k]; });
    if (p.date) d.date = fromInput(p.date);
    var blank = d.motions.every(function (x) { return !x.subject && !x.explain && !x.method && !x.resolution; });
    if (p.motions.length) d.motions = blank ? p.motions : d.motions.concat(p.motions);
    if (p.agenda && p.agenda.length) { d.agenda = p.agenda; d.__agOpen = !agSame(d.agenda, mtTemplate(d.type)); }
    if (p.affairs && p.affairs.length) d.affairs = p.affairs;
    d.__paste = false;
    return d;
  }

  function mtUpload(input) {
    var file = input.files && input.files[0];
    if (!file) return;
    var form = input.closest('form');
    var status = document.getElementById('mt-file-status');
    var submit = form ? form.querySelector('[type=submit]') : null;
    if (file.size > 10 * 1024 * 1024) { toast('檔案超過 10MB，請先壓縮', 'error'); input.value = ''; return; }
    var mime = file.type || (/\.pdf$/i.test(file.name) ? 'application/pdf' : /\.(jpe?g)$/i.test(file.name) ? 'image/jpeg' : /\.png$/i.test(file.name) ? 'image/png' : /\.docx$/i.test(file.name) ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : /\.doc$/i.test(file.name) ? 'application/msword' : '');
    if (!mime) { toast('只能上傳 PDF、JPG、PNG 或 Word 檔', 'error'); input.value = ''; return; }
    var reader = new FileReader();
    if (status) status.textContent = '上傳中，檔案越大越久，請稍候…';
    if (submit) submit.disabled = true;
    reader.onerror = function () { if (status) status.textContent = '讀取檔案失敗，請再選一次。'; if (submit) submit.disabled = false; };
    reader.onload = function () {
      var b64 = String(reader.result).replace(/^data:[^;]*;base64,/, '');
      Api.call('uploadMeetingFile', { name: file.name, mime: mime, base64: b64 }).then(function (res) {
        var d = readMeetingForm(form);
        d.fileUrl = res.url; d.fileName = res.name || file.name;
        render();
        toast(res.shared === false ? '已上傳，但無法自動開放分享，請到雲端硬碟把檔案設為「知道連結的人可檢視」' : '檔案已上傳', res.shared === false ? 'error' : '');
      }).catch(function (e) {
        if (status) status.textContent = '上傳失敗：' + (e && e.message ? e.message : '請再試一次');
        if (submit) submit.disabled = false;
        input.value = '';
      });
    };
    reader.readAsDataURL(file);
  }

  /* ═════════════ 畫面：出席統計 ═════════════ */

  function viewAttendance() {
    if (!perm('viewRegs')) return forbidden();
    var year = S.attYear || new Date().getFullYear();
    var key = 'att:' + year;
    var d = ensure(key, function () { return Api.call('attendanceStats', { year: year }); });
    var html = topbar({ back: 'me', title: '出席統計' }) + '<main class="view">';
    var thisYear = new Date().getFullYear();
    var years = d && d.years && d.years.length ? d.years.slice(0, 3) : [thisYear, thisYear - 1];
    if (years.indexOf(year) < 0) years.push(year);
    html += '<div class="seg" role="tablist" aria-label="年度">' + years.map(function (y) {
      return '<button type="button" role="tab" aria-selected="' + (y === year) + '" data-act="attYear" data-v="' + y + '">' + y + ' 年</button>';
    }).join('') + '</div>';
    if (!d) return html + skeleton(6) + '</main>';
    if (d.__error) return html + errorBlock(d.__error) + '</main>';
    var tab = S.attTab;
    html += '<div class="chips" role="tablist" aria-label="檢視" style="margin-top:12px">' + [['members', '會員出席'], ['events', '各場活動'], ['perfect', '全勤與排行']].map(function (x) {
      return '<button type="button" role="tab" aria-selected="' + (tab === x[0]) + '" data-act="attTab" data-v="' + x[0] + '">' + x[1] + '</button>';
    }).join('') + '</div>';
    var tools = '<div class="manage-actions" style="margin-top:4px"><button type="button" class="btn btn-ghost" data-act="copyAtt" data-year="' + year + '">' + icon('copy') + '複製統計表</button>' +
      '<button type="button" class="btn btn-ghost" data-act="exportAtt" data-year="' + year + '">' + icon('doc') + '匯出到試算表</button></div>';
    if (tab === 'events') return html + attEventsTab(d) + tools + '</main>';
    if (tab === 'perfect') return html + attPerfectTab(d) + tools + '</main>';
    html += '<p class="summary">' + d.year + ' 年已舉行例會 <b>' + d.meetingTotal + '</b> 場，其他活動 <b>' + d.otherTotal + '</b> 場。出席以掃碼報到或幹部點名為準。' +
      (S.meetingCategories.length > 1 ? '「例會」包含：' + esc(S.meetingCategories.join('、')) + '。' : '') + '</p>';
    if (!d.meetingTotal && !d.otherTotal) return html + empty('這一年還沒有已舉行的活動', '') + '</main>';
    html += '<div class="att-table"><div class="att-head"><span>會員</span><span>例會</span><span>其他</span></div>' + d.members.map(function (m) {
      var pct = d.meetingTotal ? Math.round(m.meetingAttended / d.meetingTotal * 100) : 0;
      return '<div class="att-line"><div class="att-name"><b>' + esc(m.name) + '</b><span>' + esc(m.role) + '</span></div>' +
        '<div class="att-cell"><b>' + m.meetingAttended + '</b><small>／' + d.meetingTotal + '</small><span class="capbar' + (d.meetingTotal && pct < 50 ? ' is-alert' : '') + '"><i style="width:' + pct + '%"></i></span></div>' +
        '<div class="att-cell"><b>' + m.otherAttended + '</b><small>／' + d.otherTotal + '</small></div></div>';
    }).join('') + '</div>';
    return html + tools + '</main>';
  }

  /* ═════════════ 畫面：通訊錄 ═════════════ */

  function viewDirectory() {
    if (!perm('directory')) {
      return topbar() + '<main class="view"><h1 class="page-title">會員通訊錄</h1>' + empty('通訊錄只開放給會員', '完成會員綁定後就能查看。', '<button type="button" class="btn btn-ghost" data-tab="me">前往綁定</button>') + '</main>';
    }
    var list = ensure('directory', function () { return Api.call('directory'); });
    var body;
    if (!list) body = skeleton(5);
    else if (list.__error) body = errorBlock(list.__error);
    else body = '<div id="dir-list">' + directoryList(list) + '</div>';
    var chips = '';
    if (list && !list.__error) {
      var inds = [];
      list.forEach(function (m) { if (m.industry && inds.indexOf(m.industry) < 0) inds.push(m.industry); });
      if (inds.length > 1) {
        chips = '<div class="chips" role="tablist" aria-label="行業"><button type="button" role="tab" aria-selected="' + (!S.dirIndustry) + '" data-act="dirIndustry" data-v="">全部</button>' +
          inds.map(function (i) { return '<button type="button" role="tab" aria-selected="' + (S.dirIndustry === i) + '" data-act="dirIndustry" data-v="' + esc(i) + '">' + esc(i) + '</button>'; }).join('') + '</div>';
      }
    }
    var shops = list && !list.__error ? list.filter(function (m) { return m.shop; }).length : 0;
    var tab = S.dirTab === 'shops' ? 'shops' : 'people';
    var seg = '<div class="seg" role="tablist" aria-label="通訊錄分頁">' +
      '<button type="button" role="tab" aria-selected="' + (tab === 'people') + '" data-act="dirTab" data-v="people">會友</button>' +
      '<button type="button" role="tab" aria-selected="' + (tab === 'shops') + '" data-act="dirTab" data-v="shops">會友商家' + (shops ? '（' + shops + '）' : '') + '</button></div>';
    return topbar() + '<main class="view"><div class="page-head"><h1 class="page-title">會員通訊錄</h1>' +
      '<button type="button" class="btn btn-small btn-ghost" data-go="officers/president">' + icon('award') + '歷屆會長</button></div>' + seg +
      '<div class="search" style="margin-top:12px">' + icon('search') + '<input type="search" data-filter="dir" placeholder="' + (tab === 'shops' ? '搜尋商家、地址、優惠' : '搜尋姓名、職稱、公司') + '" value="' + esc(S.dirQuery) + '" aria-label="搜尋"></div>' +
      chips + body + '</main>';
  }

  function directoryList(list) {
    if (S.dirTab === 'shops') return shopList(list);
    var q = S.dirQuery.trim().toLowerCase();
    if (S.dirIndustry) list = list.filter(function (m) { return m.industry === S.dirIndustry; });
    if (q) list = list.filter(function (m) { return (m.name + m.title + m.company + m.role + (m.industry || '')).toLowerCase().indexOf(q) >= 0; });
    if (!list.length) return empty('找不到符合的會員', '換個關鍵字或行業試試。');
    // 同一個角色的人放在同一組；組的順序依「權限」表：等級高的在前，同等級照表上的列順序
    var rank = {};
    rolesDesc().forEach(function (r, i) { rank[r.role] = i; });
    var byRole = {}, groups = [];
    list.forEach(function (m) {
      if (!byRole[m.role]) { byRole[m.role] = { role: m.role, items: [] }; groups.push(byRole[m.role]); }
      byRole[m.role].items.push(m);
    });
    groups.sort(function (a, b) {
      var ra = rank[a.role], rb = rank[b.role];
      if (ra === undefined || rb === undefined) return (ra === undefined) - (rb === undefined) || a.role.localeCompare(b.role);
      return ra - rb;
    });
    groups.forEach(function (g) { g.items.sort(byName); });
    return groups.map(function (g) {
      return '<h3 class="month">' + esc(g.role) + '<small>' + g.items.length + ' 位</small></h3><div class="rows">' + g.items.map(function (m) {
        return '<details class="drow"><summary><span class="avatar avatar-txt">' + esc(m.name.charAt(0)) + '</span><div class="drow-main"><b>' + esc(m.name) + '</b>' +
          '<span>' + esc([extraTitle(m.title, m.role), m.company].filter(Boolean).join('　')) + '</span></div>' +
          (m.phone ? '<a class="iconbtn" href="tel:' + esc(m.phone) + '" aria-label="打電話給' + esc(m.name) + '">' + icon('phone') + '</a>' : '') + '</summary>' +
          '<dl class="drow-more">' + (m.phone ? '<div><dt>手機</dt><dd><a href="tel:' + esc(m.phone) + '">' + esc(m.phone) + '</a></dd></div>'
            : m.phoneHidden ? '<div><dt>手機</dt><dd class="muted">未公開（本人未同意顯示）</dd></div>' : '') +
          (m.email ? '<div><dt>Email</dt><dd><a href="mailto:' + esc(m.email) + '">' + esc(m.email) + '</a></dd></div>'
            : m.emailHidden ? '<div><dt>Email</dt><dd class="muted">未公開</dd></div>' : '') +
          (m.company ? '<div><dt>公司</dt><dd>' + esc(m.company) + '</dd></div>' : '') +
          (m.industry ? '<div><dt>行業</dt><dd>' + esc(m.industry) + '</dd></div>' : '') +
          (m.joinYear ? '<div><dt>入會</dt><dd>' + esc(m.joinYear) + ' 年</dd></div>' : '') +
          (m.shop ? '<div><dt>商家</dt><dd><button type="button" class="linkbtn" data-act="dirTab" data-v="shops" data-q="' + esc(m.shop.name) + '">' + esc(m.shop.name) + '</button></dd></div>' : '') +
          '<div><dt>會員編號</dt><dd>' + esc(m.id) + '</dd></div></dl></details>';
      }).join('') + '</div>';
    }).join('');
  }

  /* ═════════════ 畫面：我的 ═════════════ */

  function bindSection() {
    var me = S.me;
    if (me.member) return '';
    if (me.disabled) return '<section class="block"><div class="banner is-danger">這個 LINE 帳號對應的會員目前停用中。如有疑問請洽秘書處。</div></section>';
    if (me.pendingRequest) {
      return '<section class="block card"><h2>綁定申請審核中</h2><p class="muted">你在 ' + fmtDate(me.pendingRequest.createdAt) +
        ' 以「' + esc(me.pendingRequest.name) + '」送出申請，秘書處確認後會用 LINE 通知你。</p></section>';
    }
    var nf = S.bindResult;
    var html = '<section class="block card" id="bind"><h2>綁定會員身分</h2>' +
      '<p class="muted">輸入入會時登記的姓名與手機，系統比對會員名冊後立即完成綁定。</p>' +
      '<form class="form" data-form="bind" novalidate>' +
      field('姓名', '<input id="b-name" name="name" autocomplete="name" required value="' + esc(nf ? nf.name : '') + '">', '', 'b-name') +
      field('手機', '<input id="b-phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" required placeholder="0912345678" value="' + esc(nf ? nf.phone : '') + '">', '', 'b-phone') +
      '<button type="submit" class="btn btn-primary btn-block">綁定</button>' +
      (S.demo ? '<p class="hint">示範：輸入「' + Mock.bindHint.name + '」與「' + Mock.bindHint.phone + '」可綁定成功</p>' : '') + '</form>';
    if (nf) {
      html += '<div class="notfound"><p><b>名冊裡找不到「' + esc(nf.name) + '／' + esc(nf.phone) + '」。</b></p>' +
        '<p>請確認與入會資料相同。如果你是新朋友，或手機號碼已變更，可以送出申請，由秘書處協助綁定。</p>' +
        '<form class="form" data-form="bindRequest" novalidate><input type="hidden" name="name" value="' + esc(nf.name) + '"><input type="hidden" name="phone" value="' + esc(nf.phone) + '">' +
        field('給秘書處的話（選填）', '<textarea id="b-note" name="note" rows="2" maxlength="200" placeholder="例如：去年參加過淨灘，想了解入會"></textarea>', '', 'b-note') +
        '<button type="submit" class="btn btn-ghost btn-block">送出申請</button></form></div>';
    }
    return html + '</section>';
  }

  function profileSection(me) {
    var m = me.member, a = me.attendance;
    var rows = [['公司／職業', m.company], ['行業', m.industry], ['Email', m.email], ['生日', m.birthday ? m.birthday.replace(/-/g, '/') : '']];
    var filled = rows.filter(function (r) { return r[1]; });
    var html = '<section class="block card profile-card"><div class="block-head"><h2>我的資料</h2>' +
      '<button type="button" class="linkbtn" data-act="editMe">' + icon('edit') + '編輯</button></div>';
    html += filled.length ? '<dl class="kv">' + filled.map(function (r) { return '<div><dt>' + r[0] + '</dt><dd>' + esc(r[1]) + '</dd></div>'; }).join('') + '</dl>'
      : '<p class="muted">補上公司、行業與生日，會友才找得到你，壽星祝福也才收得到。</p>';
    var shown = [m.phoneConsent ? '電話' : '', m.emailConsent ? 'Email' : ''].filter(Boolean);
    html += '<div class="consent-row' + (shown.length ? ' is-on' : '') + '"><div>' + icon(shown.length ? 'checkcircle' : 'phone') +
      '<div><b>' + (shown.length ? '通訊錄顯示我的' + shown.join('、') : '通訊錄不顯示我的電話與 Email') + '</b><span>' +
      (shown.length ? '只有本會會友看得到，可隨時調整' : '同意後，會友才能在通訊錄看到你的聯絡方式') + '</span></div></div>' +
      '<button type="button" class="btn btn-ghost btn-small" data-act="phoneConsent">' + (shown.length ? '調整' : '設定') + '</button></div>';
    if (a && (a.meetingTotal || a.otherTotal)) {
      var pct = a.meetingTotal ? Math.round(a.meetingAttended / a.meetingTotal * 100) : 0;
      html += '<div class="att-me"><div class="att-row"><span>' + a.year + ' 年例會出席</span><b>' + a.meetingAttended + '／' + a.meetingTotal + '</b></div>' +
        (a.meetingTotal ? '<span class="capbar"><i style="width:' + pct + '%"></i></span>' : '') +
        (a.otherTotal ? '<div class="att-row muted"><span>其他活動出席</span><b>' + a.otherAttended + '／' + a.otherTotal + '</b></div>' : '') + '</div>';
    }
    return html + '</section>';
  }

  function viewMe() {
    var me = S.me;
    var html = topbar() + '<main class="view"><h1 class="page-title">我的</h1>';
    html += '<section class="profile">' + avatar(me, 56) + '<div><b>' + esc(me.member ? me.member.name : me.lineName) + '</b>' +
      '<span>' + esc(me.role) + (me.member && extraTitle(me.member.title, me.role) ? '　' + esc(me.member.title) : '') + '</span>' +
      (me.member ? '<span class="muted">LINE：' + esc(me.lineName) + '</span>' : '') + '</div></section>';
    html += bindSection();
    if (me.member) html += progressSection(me) + profileSection(me) + familySection(me) + duesSection(me) + shopSection(me);
    html += friendNotice();

    var mine = S.events.filter(function (e) { return e.myReg && !isPast(e); });
    html += '<section class="block"><div class="block-head"><h2>我報名的活動</h2></div>' +
      (mine.length ? '<div class="rows rows-compact">' + mine.map(eventRow).join('') + '</div>' : '<p class="muted">目前沒有即將參加的活動。</p>') + '</section>';

    var more = [];
    if (S.docs.length || perm('newsManage')) {
      more.push(['docs', 'doc', '文件庫', S.docs.length ? '章程、會議紀錄、表單等 ' + S.docs.length + ' 份' : '還沒有文件']);
    }
    if (S.meetingsInfo.count || perm('meetingManage')) {
      more.push(['meetings', 'minutes', '會議紀錄', S.meetingsInfo.count ? '搜尋理事會、會員大會的案由與決議，' + S.meetingsInfo.count + ' 場' : '還沒有會議紀錄，按這裡新增']);
    }
    if (me.member && (S.polls.length || perm('newsManage'))) {
      var todo = S.polls.filter(function (p) { return p.open && !p.myChoices; }).length;
      more.push(['polls', 'vote', '調查', todo ? todo + ' 份等你回覆' : '時間、地點調查', todo]);
    }
    if (perm('directory')) more.push(['officers/president', 'award', '歷屆會長、歷屆主席', '依年份排列']);
    if (me.member) more.push(['@subscribeCal', 'calplus', '訂閱活動行事曆', '活動自動出現在手機行事曆']);
    if (me.member) more.push(['@poster', 'qr', '招募海報', '印出來貼在活動現場，掃描就能認識我們']);
    if (more.length) {
      html += '<section class="block"><div class="menu">' + more.map(function (it) {
        var target = it[0].charAt(0) === '@' ? 'data-act="' + it[0].slice(1) + '"' : 'data-go="' + it[0] + '"';
        return '<button type="button" class="menu-item" ' + target + '>' + icon(it[1]) + '<div><b>' + it[2] + '</b><span>' + esc(it[3]) + '</span></div>' +
          (it[4] ? '<i class="count">' + it[4] + '</i>' : '') + icon('next', 'chev') + '</button>';
      }).join('') + '</div></section>';
    }

    if (anyAdmin() || perm('viewRegs') || perm('duesManage')) {
      var items = [];
      if (canPush()) items.push(['admin/push', 'send', '發送通知', '依角色或活動推播 LINE 訊息']);
      if (perm('eventManage')) items.push(['event-edit/new', 'calendar', '新增活動', '']);
      if (perm('newsManage')) items.push(['news-edit/new', 'edit', '發布消息', '']);
      if (perm('newsManage')) items.push(['poll-edit/new', 'vote', '新增調查', '時間、地點、意見調查']);
      if (perm('viewRegs')) items.push(['admin/attendance', 'chart', '出席統計', '全年例會出席率']);
      if (perm('viewRegs')) items.push(['admin/prospects', 'flag', '入會進度', '預備會員的入會條件完成度']);
      if (perm('memberManage')) {
        items.push(['admin/requests', 'inbox', '綁定審核', S.pendingCount ? S.pendingCount + ' 筆待處理' : '沒有待處理的申請', S.pendingCount]);
        items.push(['admin/members', 'users', '會員管理', '職稱、會費標準、配偶、LINE 綁定']);
        items.push(['admin/handover', 'swap', '年度交接', '存檔卸任幹部、一次更新新年度職務']);
        items.push(['admin/audit', 'shield', '操作紀錄', '誰在什麼時候改了什麼']);
        items.push(['admin/net', 'pulse', '連線狀況', S.demo ? '示範模式不連後端' : Api.edgeSeen ? '加速層使用中' : '每次呼叫花了多久']);
      }
      if (!S.backendOld && (perm('memberManage') || perm('duesManage'))) items.push(['admin/spouses', 'heart', '會嫂、姑爺生日', '已婚會員的另一半，依月份排列']);
      if (perm('duesManage')) items.push(['admin/dues', 'coin', '會費管理', '登錄繳費、提醒未繳']);
      html += '<section class="block"><div class="block-head"><h2>' + (anyAdmin() ? '管理功能' : '幹部功能') + '</h2></div><div class="menu">' + items.map(function (it) {
        return '<button type="button" class="menu-item" data-go="' + it[0] + '">' + icon(it[1]) + '<div><b>' + it[2] + '</b>' + (it[3] ? '<span>' + esc(it[3]) + '</span>' : '') + '</div>' +
          (it[4] ? '<i class="count">' + it[4] + '</i>' : '') + icon('next', 'chev') + '</button>';
      }).join('') + '</div></section>';
    }

    html += '<section class="block about"><p>' + esc(CFG.ORG_NAME) + ' 會員專區</p>';
    if (S.demo) html += '<p>目前是示範模式，資料不會儲存。<button type="button" class="linkbtn" data-act="demoReset">還原示範資料</button></p>';
    else if (!Api.isInClient()) html += '<p><button type="button" class="linkbtn" data-act="logout">登出 LINE</button></p>';
    return html + '</section></main>';
  }

  /* ═════════════ 畫面：發送通知 ═════════════ */

  function pushDefaults() {
    return { mode: 'all', roles: [], eventId: '', pollId: '', title: '', text: '', linkType: 'home', linkId: '', linkUrl: '', when: 'now', sendAt: '', preview: null, previewKey: '' };
  }

  function viewPush() {
    if (!perm('push')) return forbidden();
    if (!S.pushReady) {
      return topbar({ back: 'me', title: '發送通知' }) + '<main class="view">' +
        empty('還沒連接 LINE 官方帳號', '建立官方帳號並在試算表選單「設定 LINE 金鑰」填入 Channel access token、重新部署後，就能發送通知。') + '</main>';
    }
    var p = S.push || (S.push = pushDefaults());
    var log = ensure('pushLog', function () { return Api.call('pushLog'); });
    var upcoming = S.events.filter(function (e) { return e.status !== '草稿'; }).slice().reverse();
    var roleChips = S.roles.filter(function (r) { return r.level > 0; }).slice().reverse().map(function (r) {
      return '<label class="chip-check"><input type="checkbox" name="roles" value="' + esc(r.role) + '"' + (p.roles.indexOf(r.role) >= 0 ? ' checked' : '') + '><span>' + esc(r.role) + '</span></label>';
    }).join('');
    var evOpts = '<option value="">選擇活動</option>' + upcoming.map(function (e) {
      return '<option value="' + esc(e.id) + '"' + (p.eventId === e.id ? ' selected' : '') + '>' + esc(fmtMD(e.start) + ' ' + e.title + (e.audienceLevel > 0 ? '' : '（公開）')) + '</option>';
    }).join('');
    var newsOpts = '<option value="">選擇消息</option>' + S.news.filter(function (n) { return n.status === '發布'; }).map(function (n) {
      return '<option value="' + esc(n.id) + '"' + (p.linkType === 'news' && p.linkId === n.id ? ' selected' : '') + '>' + esc(n.title) + '</option>';
    }).join('');
    var linkEvOpts = '<option value="">選擇活動</option>' + upcoming.map(function (e) {
      return '<option value="' + esc(e.id) + '"' + (p.linkType === 'event' && p.linkId === e.id ? ' selected' : '') + '>' + esc(fmtMD(e.start) + ' ' + e.title) + '</option>';
    }).join('');
    var openPolls = S.polls.filter(function (x) { return x.open; });
    var pollOpts = '<option value="">選擇調查</option>' + openPolls.map(function (x) {
      return '<option value="' + esc(x.id) + '"' + (p.pollId === x.id ? ' selected' : '') + '>' + esc(x.title) + '</option>';
    }).join('');
    var linkPollOpts = '<option value="">選擇調查</option>' + openPolls.map(function (x) {
      return '<option value="' + esc(x.id) + '"' + (p.linkType === 'poll' && p.linkId === x.id ? ' selected' : '') + '>' + esc(x.title) + '</option>';
    }).join('');
    function radio(v, label, sub) {
      return '<label class="choice"><input type="radio" name="mode" value="' + v + '"' + (p.mode === v ? ' checked' : '') + '><span><b>' + label + '</b>' + (sub ? '<small>' + sub + '</small>' : '') + '</span></label>';
    }

    var html = topbar({ back: 'me', title: '發送通知' }) + '<main class="view"><form class="form push" data-form="push" novalidate>';
    html += '<div id="quota" class="quota">' + quotaHtml(p.preview) + '</div>';
    html += '<section class="step"><h2><span class="step-n">1</span>發給誰</h2><div class="choices">' +
      radio('all', '全體已綁定會員', '') +
      radio('roles', '指定角色', '') + '<div class="choice-more" data-show="roles"><div class="chips">' + roleChips + '</div>' +
        (S.roles.some(function (r) { return r.officer; }) ? '<button type="button" class="linkbtn chips-all" data-act="pickOfficers">' + icon('check') + '勾選所有幹部</button>' : '') + '</div>' +
      radio('event', '活動報名者', '') + '<div class="choice-more" data-show="event"><select name="eventId" aria-label="活動">' + evOpts + '</select></div>' +
      radio('eventUnreplied', '活動未回覆者', '限會員以上的活動，提醒還沒回覆出席或請假的人') + '<div class="choice-more" data-show="eventUnreplied"><select name="eventId2" aria-label="活動">' + evOpts + '</select></div>' +
      (openPolls.length ? radio('pollUnvoted', '調查未填寫者', '提醒還沒填寫調查的會員') + '<div class="choice-more" data-show="pollUnvoted"><select name="pollId" aria-label="調查">' + pollOpts + '</select></div>' : '') +
      (perm('duesManage') ? radio('duesUnpaid', '會費未繳者', '依「會費標準」與繳費紀錄') + '<div class="choice-more" data-show="duesUnpaid"><select name="duesYear" aria-label="年度">' +
        [new Date().getFullYear(), new Date().getFullYear() + 1].map(function (y) { return '<option value="' + y + '"' + (Number(p.duesYear) === y ? ' selected' : '') + '>' + (y - 1911) + ' 年度</option>'; }).join('') + '</select></div>' : '') +
      radio('friends', '所有加入官方帳號的好友', '包含非會員，人數最多、額度用得最快') +
      '</div><p class="estimate" id="estimate" aria-live="polite">' + estimateHtml(p.preview) + '</p></section>';
    html += '<section class="step"><h2><span class="step-n">2</span>內容</h2>' +
      field('標題', '<input id="p-title" name="title" maxlength="60" required value="' + esc(p.title) + '" placeholder="例如：例會改地點通知">', '', 'p-title') +
      field('內容', '<textarea id="p-text" name="text" rows="5" maxlength="1000" required>' + esc(p.text) + '</textarea>', '<span id="p-count">' + p.text.length + '</span>／1000 字', 'p-text') +
      field('訊息按鈕', '<select id="p-link" name="linkType">' +
        [['none', '不附按鈕'], ['home', '開啟會員專區'], ['event', '查看活動'], ['news', '閱讀消息'], ['poll', '前往調查'], ['url', '開啟網址']].map(function (o) {
          return '<option value="' + o[0] + '"' + (p.linkType === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
        }).join('') + '</select>', '', 'p-link') +
      '<div class="choice-more" data-showlink="event"><select name="linkEvent" aria-label="連結的活動">' + linkEvOpts + '</select></div>' +
      '<div class="choice-more" data-showlink="news"><select name="linkNews" aria-label="連結的消息">' + newsOpts + '</select></div>' +
      '<div class="choice-more" data-showlink="poll"><select name="linkPoll" aria-label="連結的調查">' + linkPollOpts + '</select></div>' +
      '<div class="choice-more" data-showlink="url"><input name="linkUrl" type="url" inputmode="url" placeholder="https://…" value="' + esc(p.linkUrl) + '" aria-label="網址"></div>' +
      '</section>';
    var later = p.when === 'later';
    html += '<section class="step"><h2><span class="step-n">3</span>預覽與發送</h2><div id="lp">' + linePreview(p) + '</div>' +
      '<div class="seg seg-reply" role="radiogroup" aria-label="發送時間">' +
      '<label><input type="radio" name="when" value="now"' + (later ? '' : ' checked') + '><span>' + icon('send') + '立即發送</span></label>' +
      '<label><input type="radio" name="when" value="later"' + (later ? ' checked' : '') + '><span>' + icon('clock') + '預約發送</span></label></div>' +
      '<div data-when="later"' + (later ? '' : ' hidden') + '>' + field('發送時間', '<input id="p-at" type="datetime-local" name="sendAt" value="' + esc(p.sendAt || defaultSendAt()) + '">',
        '到時間後 5 分鐘內送出，收件人以發送當下的名單為準；送出前都可以取消', 'p-at') + '</div>' +
      '<button type="submit" class="btn btn-primary btn-block" id="p-send">' + icon(later ? 'clock' : 'send') + (later ? '預約發送' : '發送') + '</button></section>';
    html += '</form>';
    html += scheduledSection();

    html += '<section class="block"><div class="block-head"><h2>最近發送紀錄</h2></div>';
    if (!log) html += skeleton(2);
    else if (log.__error) html += errorBlock(log.__error);
    else if (!log.length) html += '<p class="muted">還沒有發送紀錄。</p>';
    else html += '<ol class="log">' + log.map(function (l) {
      return '<li><div><b>' + esc(l.title) + '</b><span>' + esc(l.audience) + '　' + (l.recipients === null ? '' : l.recipients + ' 人') + '</span></div>' +
        '<div class="log-side"><time>' + fmtDT(l.time) + '</time><span>' + esc(l.sender) + '</span>' +
        (l.result !== 'OK' ? '<span class="pill is-danger">失敗</span>' : '') + '</div></li>';
    }).join('') + '</ol>';
    return html + '</section></main>';
  }

  function quotaHtml(pv) {
    if (!pv || !pv.quota) return '<span class="muted">正在查詢本月訊息額度…</span>';
    var q = pv.quota;
    if (q.limit === null && q.used === null) return '<span class="muted">無法取得訊息額度' + (q.error ? '（' + esc(q.error) + '）' : '') + '</span>';
    if (q.limit === null) return '<span>本月已發送 <b>' + q.used + '</b> 則（無上限方案）</span>';
    var pct = Math.min(100, Math.round(q.used / q.limit * 100));
    return '<div class="quota-row"><span>本月訊息額度</span><span><b>' + q.used + '</b>／' + q.limit + ' 則</span></div>' +
      '<span class="capbar' + (pct > 80 ? ' is-alert' : '') + '"><i style="width:' + pct + '%"></i></span>';
  }
  function estimateHtml(pv) {
    if (!pv) return '計算收件人數中…';
    if (pv.error) return '<span class="is-danger-text">' + esc(pv.error) + '</span>';
    var n = pv.recipients;
    if (n === null || n === undefined) return '會發給所有好友，人數以 LINE 統計為準';
    var rem = pv.quota && pv.quota.remaining;
    var txt = '預計發給 <b>' + n + '</b> 人，用掉 ' + n + ' 則額度';
    if (pv.broadcast) txt = '預計約 <b>' + n + '</b> 位好友（依昨日統計），用掉約 ' + n + ' 則額度';
    if (rem !== null && rem !== undefined && n > rem) txt += '<span class="is-danger-text">，超過本月剩餘的 ' + rem + ' 則</span>';
    if (n === 0) txt = '目前沒有符合的收件人（對方需先完成 LINE 綁定）';
    return txt;
  }
  function linePreview(p) {
    var labels = { home: '開啟會員專區', event: '查看活動', news: '閱讀全文', poll: '前往填寫', url: '開啟連結' };
    var btn = p.linkType !== 'none' ? '<div class="lp-foot"><span class="lp-btn">' + labels[p.linkType] + '</span></div>' : '';
    return '<div class="lp" aria-label="LINE 訊息預覽"><span class="lp-avatar">' + logo('') + '</span><div class="lp-bubble"><div class="lp-body">' +
      '<div class="lp-org">' + esc(CFG.ORG_NAME) + '</div><div class="lp-title">' + (esc(p.title) || '<span class="muted">（標題）</span>') + '</div>' +
      '<div class="lp-text">' + (esc(p.text).replace(/\n/g, '<br>') || '<span class="muted">（內容）</span>') + '</div></div>' + btn + '</div></div>';
  }

  function readPushForm(form) {
    var p = S.push;
    var fd = new FormData(form);
    p.mode = fd.get('mode') || 'all';
    p.roles = fd.getAll('roles');
    p.eventId = (p.mode === 'eventUnreplied' ? fd.get('eventId2') : fd.get('eventId')) || '';
    p.title = fd.get('title') || '';
    p.text = fd.get('text') || '';
    p.pollId = fd.get('pollId') || '';
    p.duesYear = fd.get('duesYear') || '';
    p.linkType = fd.get('linkType') || 'none';
    p.linkId = p.linkType === 'event' ? fd.get('linkEvent') : p.linkType === 'news' ? fd.get('linkNews') : p.linkType === 'poll' ? fd.get('linkPoll') : '';
    p.linkUrl = fd.get('linkUrl') || '';
    p.when = fd.get('when') === 'later' ? 'later' : 'now';
    p.sendAt = fd.get('sendAt') || '';
    form.querySelectorAll('[data-show]').forEach(function (el) { el.hidden = el.getAttribute('data-show') !== p.mode; });
    form.querySelectorAll('[data-showlink]').forEach(function (el) { el.hidden = el.getAttribute('data-showlink') !== p.linkType; });
    form.querySelectorAll('[data-when]').forEach(function (el) { el.hidden = el.getAttribute('data-when') !== p.when; });
    var sb = form.querySelector('#p-send');
    if (sb && sb.getAttribute('data-when') !== p.when) {
      sb.setAttribute('data-when', p.when);
      sb.innerHTML = icon(p.when === 'later' ? 'clock' : 'send') + (p.when === 'later' ? '預約發送' : '發送');
    }
  }
  function pushAudience() {
    var p = S.push;
    if (p.mode === 'roles') return { mode: 'roles', roles: p.roles };
    if (p.mode === 'event' || p.mode === 'eventUnreplied') return { mode: p.mode, eventId: p.eventId };
    if (p.mode === 'pollUnvoted') return { mode: p.mode, pollId: p.pollId };
    if (p.mode === 'duesUnpaid') return { mode: p.mode, year: Number(p.duesYear) || new Date().getFullYear() };
    return { mode: p.mode };
  }
  var previewTimer = null;
  function refreshPushPreview() {
    var p = S.push;
    var key = JSON.stringify(pushAudience());
    if (key === p.previewKey && p.preview) return;
    var est = document.getElementById('estimate');
    if ((p.mode === 'roles' && !p.roles.length) || ((p.mode === 'event' || p.mode === 'eventUnreplied') && !p.eventId) || (p.mode === 'pollUnvoted' && !p.pollId)) {
      p.preview = Object.assign({}, p.preview || {}, { recipients: 0, error: p.mode === 'roles' ? '請至少選一個角色' : p.mode === 'pollUnvoted' ? '請選擇調查' : '請選擇活動' });
      p.previewKey = '';
      if (est) est.innerHTML = estimateHtml(p.preview);
      return;
    }
    clearTimeout(previewTimer);
    if (est) est.innerHTML = '計算收件人數中…';
    previewTimer = setTimeout(function () {
      Api.call('pushPreview', { audience: pushAudience() }).then(function (pv) {
        p.preview = pv;
        p.previewKey = key;
      }, function (e) {
        p.preview = { error: e.message };
        p.previewKey = '';
      }).then(function () {
        var q = document.getElementById('quota'), es = document.getElementById('estimate');
        if (q) q.innerHTML = quotaHtml(p.preview);
        if (es) es.innerHTML = estimateHtml(p.preview);
      });
    }, 350);
  }

  /* ═════════════ 畫面：會員管理 ═════════════ */

  function viewMembers() {
    if (!perm('memberManage')) return forbidden();
    var list = ensure('members', function () { return Api.call('members'); });
    var html = topbar({ back: 'me', title: '會員管理' }) + '<main class="view">';
    if (!list) return html + skeleton(6) + '</main>';
    if (list.__error) return html + errorBlock(list.__error) + '</main>';
    var bound = list.filter(function (m) { return m.bound; }).length;
    html += '<p class="summary">會員 <b>' + list.length + '</b> 位，已綁定 LINE <b>' + bound + '</b> 位' +
      (list.length - bound ? '，還有 ' + (list.length - bound) + ' 位未綁定' : '') + '</p>';
    var noTitle = list.filter(function (m) { return !m.title && m.status !== '停用'; }).length;
    if (S.memFilter === 'notitle' && !noTitle) S.memFilter = '';
    if (S.duesMeta && S.duesMeta.any) html += '<p class="hint mem-year">右邊的金額是 ' + S.duesMeta.roc + ' 年度會費，依職稱對應「會費標準」計算。</p>';
    var filters = [['', '全部']].concat(noTitle ? [['notitle', '沒填職稱 ' + noTitle]] : [], [['unbound', '未綁定'], ['disabled', '已停用']]).concat(S.roles.filter(function (r) { return r.level > 0; }).slice().reverse().map(function (r) { return [r.role, r.role]; }));
    html += '<div class="search">' + icon('search') + '<input type="search" data-filter="mem" placeholder="搜尋姓名、職稱、手機、編號" value="' + esc(S.memQuery) + '" aria-label="搜尋會員"></div>' +
      '<div class="chips" role="tablist" aria-label="篩選">' + filters.map(function (f) {
        return '<button type="button" role="tab" aria-selected="' + (S.memFilter === f[0]) + '" data-act="memFilter" data-v="' + esc(f[0]) + '">' + esc(f[1]) + '</button>';
      }).join('') + '</div>';
    html += '<div id="mem-list">' + memberRows(list) + '</div>';
    html += '<p class="hint">新增會員、修改姓名或手機，請直接在試算表的「會員」工作表編輯。</p>';
    return html + '</main>';
  }

  function memberRows(list) {
    var q = S.memQuery.trim().toLowerCase(), f = S.memFilter;
    list = list.filter(function (m) {
      if (f === 'unbound' && m.bound) return false;
      if (f === 'disabled' && m.status !== '停用') return false;
      if (f === 'notitle' && (m.title || m.status === '停用')) return false;
      if (f && ['unbound', 'disabled', 'notitle'].indexOf(f) < 0 && m.role !== f) return false;
      return !q || (m.name + m.phone + m.id + m.title).toLowerCase().indexOf(q) >= 0;
    });
    if (!list.length) return empty('沒有符合的會員', '');
    list = list.slice().sort(byLevelThenName);
    return '<div class="rows">' + list.map(function (m) {
      return '<button type="button" class="mrow' + (m.status === '停用' ? ' is-disabled' : '') + '" data-act="editMember" data-id="' + esc(m.id) + '">' +
        '<div class="mrow-main"><b>' + esc(m.name) + '</b><span class="mem-title' + (m.title ? '' : ' is-empty') + '">' + esc(m.title || '沒填職稱') +
        (m.title === m.role && m.roleKnown ? '' : '<small>角色 ' + esc(m.role || '未設定') + (m.roleKnown ? '' : '⚠') + '</small>') + '</span><span>' + esc(m.id) + '　' + esc(m.phone) + '</span></div>' +
        '<div class="mrow-side">' + (m.duesTotal ? '<span class="mem-dues">' + money(m.duesTotal) + '</span>' + (m.duesCls !== m.title ? '<span class="mem-cls">' + esc(m.duesCls) + '</span>' : '') : S.duesMeta && S.duesMeta.any ? '<span class="mem-cls">免繳</span>' : '') +
        '<span class="bound' + (m.bound ? ' is-on' : '') + '">' + (m.status === '停用' ? '已停用' : m.bound ? '已綁定' : '未綁定') + '</span></div></button>';
    }).join('') + '</div>';
  }

  /** 職稱下拉；清單沒有的可以選「其他」自己打 */
  function titleSelect(id, cur) {
    var list = (S.duesMeta ? S.duesMeta.titles : []).map(function (t) { return t.title; });
    if (!list.length) return '<input id="' + id + '" name="title" maxlength="40" value="' + esc(cur) + '" placeholder="例如：理事、公關主委">';
    if (cur && list.indexOf(cur) < 0) list = [cur].concat(list);
    return '<select id="' + id + '" name="title" data-title><option value=""' + (cur ? '' : ' selected') + '>請選擇</option>' +
      list.map(function (t) { return '<option' + (t === cur ? ' selected' : '') + '>' + esc(t) + '</option>'; }).join('') +
      '<option value="__other">其他（自行輸入）</option></select><input name="titleOther" class="title-other" maxlength="40" placeholder="例如：2027財務長/2026理事" aria-label="自行輸入職稱" hidden>';
  }
  function formTitle(form) {
    var el = form.elements.title, v = el ? el.value : '';
    return String(v === '__other' ? form.elements.titleOther.value : v).trim();
  }
  /** 編輯會員時即時試算適用的收費標準；規則與後端 Club.gs 的 duesClassOf_() 相同，存檔後以後端算的為準 */
  function duesPick(m) {
    function titleForYear(title, role, year, map) {
      title = title.replace(/[\s　]+/g, '');
      if (!/\d{2,4}/.test(title)) return title;
      var segs = title.split(/[\/／、,，;；]+/).map(function (s) {
        var x = /^(\d{2,4})(?:年度|年)?(.*)$/.exec(s);
        var y = x ? Number(x[1]) : 0;
        return { y: y && y < 1911 ? y + 1911 : y, t: x ? x[2] : s };
      });
      for (var i = segs.length - 2; i >= 0; i--) if (!segs[i].t) segs[i].t = segs[i + 1].t;   // 2007/2017會長
      segs = segs.filter(function (s) { return s.t; });
      var has = function (f) { return segs.filter(f)[0]; };
      var now = has(function (s) { return s.y === year; }) || has(function (s) { return !s.y; });
      if (has(function (s) { return /夫人$/.test(s.t); })) return '夫人';
      if (now) return now.t;
      if (role && role !== '會長' && role !== '特友' && map[role] && !has(function (s) { return s.t === role; })) return role;
      if (role === '特友') return 'OB會友';
      if (has(function (s) { return s.t === '會長' && s.y === year - 1; })) return '輔導會長';
      if (has(function (s) { return s.t === '會長' && s.y < year; })) return '前會長';
      return '會友';
    }
    var meta = S.duesMeta;
    if (!meta || !meta.any) return null;
    var by = {}, map = {};
    meta.standards.forEach(function (r) { by[r.cls] = r; });
    meta.titles.forEach(function (t) { map[t.title] = t.cls; });
    if (m.duesClass) return m.duesClass === '免收' ? null : { cls: m.duesClass, how: 'set', rule: by[m.duesClass] || null };
    var jy = Number(String(m.joinYear || '').replace(/\D/g, '')) || 0;
    if (jy && jy < 1911) jy += 1911;
    var isNew = jy === meta.year && !!by['新會友'] && (!m.role || m.role === '會員');
    var pick = function (cls, how) { return cls === '會友' && isNew ? { cls: '新會友', how: 'join', rule: by['新會友'] } : { cls: cls, how: how, rule: by[cls] }; };
    var title = titleForYear(String(m.title || ''), m.role || '', meta.year, map);
    var names = title ? [[title, 'title'], [m.role, 'role']] : [[m.role, 'role']];
    for (var i = 0; i < names.length; i++) {
      var n = names[i][0], to = n ? map[n] : '';
      if (to === '免收') return null;
      if (to && by[to]) return pick(to, names[i][1]);
      if (n && by[n]) return pick(n, names[i][1]);
    }
    var ROLE = { '會長': '會長', '副會長': '副會長', '理事': '理事', '監事': '監事', '會員': '會友', '預備會員': '見習會友', '特友': 'OB會友' }, mapped = ROLE[m.role];
    if (mapped && by[mapped]) return pick(mapped, 'role');
    if (isNew) return pick('會友', 'join');
    if (mapped || !m.role) return null;
    return by['會友'] ? pick('會友', 'default') : null;
  }
  var DUES_HOW = { set: '個別指定', title: '依職稱', join: '今年新入會', role: '沒有對應的職稱，依角色推定', 'default': '職稱沒有對應，先比照會友' };
  function memberDuesBox(m) {
    var meta = S.duesMeta;
    if (!meta || !meta.any) return '';
    var c = duesPick(m);
    var head = '<div class="mdues-head"><span>' + meta.roc + ' 年度收費標準</span><b>' + (c ? esc(c.cls) : '免繳') + '</b>' + (c ? '<small>' + DUES_HOW[c.how] + '</small>' : '') + '</div>';
    return '<div class="mdues">' + head + (c && c.rule ? duesItemsHtml(c.rule.items, c.rule.total, c.rule.note) : c ? '<p class="hint">「會費標準」裡沒有「' + esc(c.cls) + '」。</p>' : '') +
      (meta.borrowed ? '<p class="hint">' + esc(meta.label) + '</p>' : '') + '</div>';
  }
  function refreshMemberDues(form) {
    var box = document.getElementById('m-dues-box');
    var m = (Array.isArray(S.cache.members) ? S.cache.members : []).filter(function (x) { return x.id === form.elements.id.value; })[0];
    if (!box || !m) return;
    box.innerHTML = memberDuesBox({ title: formTitle(form), role: form.elements.role.value, duesClass: form.elements.duesClass ? form.elements.duesClass.value : '', joinYear: m.joinYear });
  }
  /** 婚姻狀況＋配偶資料（會員管理、「我的 → 婚姻與配偶」共用）。id：u = 本人、m = 會員管理 */
  function spouseFields(m, id) {
    if (S.backendOld) return '';   // 舊後端不會存這些欄位，先不顯示，免得填了沒存到
    var sp = m.spouse, self = id === 'u', mdOnly = sp && !sp.birthday && sp.month, today = new Date().toISOString().slice(0, 10);
    var opts = [['已婚', '已婚'], ['未婚', '未婚'], ['', self ? '不提供' : '未填']];
    return '<div class="spouse"><fieldset class="field"><legend>婚姻狀況</legend><div class="radios">' + opts.map(function (o) {
      return '<label><input type="radio" name="marital" value="' + o[0] + '" data-marital' + (m.marital === o[0] && (o[0] || !self) ? ' checked' : '') + '>' + o[1] + '</label>';
    }).join('') + '</div></fieldset>' +
      '<div class="spouse-more" data-spouse' + (m.marital === '已婚' ? '' : ' hidden') + '>' +
      field('配偶姓名', '<input id="' + id + '-sp-name" name="spouseName" maxlength="30" autocomplete="off" value="' + esc(sp ? sp.name : '') + '">', '', id + '-sp-name') +
      field('配偶生日', '<input id="' + id + '-sp-bday" name="spouseBirthday" type="date" value="' + esc(sp ? sp.birthday : '') + '" max="' + today + '"' + (mdOnly ? ' data-md="1"' : '') + '>',
        mdOnly ? '目前登記 ' + sp.month + ' 月 ' + sp.day + ' 日（沒有年份），要改再選日期' : '', id + '-sp-bday') + '</div>' +
      (sp ? '<p class="hint is-warn" data-spouse-del hidden>儲存後，已登記的配偶姓名、生日會一起刪除。</p>' : '') +
      '<p class="hint">' + (self ? '只有你、會長、秘書處和財務長看得到，不會出現在通訊錄。填寫前請先徵得另一半同意。' : '只有本人、會長、秘書處和財務長看得到，不會出現在通訊錄。') + '</p></div>';
  }
  /** 沒選婚姻狀況時回傳 null */
  function readSpouse(form) {
    if (!form.elements.marital) return undefined;
    var on = form.querySelector('[name="marital"]:checked');
    if (!on) return null;
    if (on.value !== '已婚') return { marital: on.value, married: false };
    var out = { marital: '已婚', married: true, name: form.elements.spouseName.value.trim() }, b = form.elements.spouseBirthday;
    if (b.value || !b.hasAttribute('data-md')) out.birthday = b.value;
    return out;
  }
  function sameSpouse(x, m) {
    var sp = m.spouse || { name: '', birthday: '' };
    if (x.marital !== (m.marital || '')) return false;
    return !x.married || (x.name === sp.name && (x.birthday === undefined || x.birthday === sp.birthday));
  }
  /** 「我的」頁的婚姻與配偶 */
  function familySection(me) {
    if (S.backendOld) return '';
    var m = me.member, sp = m.spouse || {}, ymd = function (s) { return s ? s.replace(/-/g, '/') : ''; };
    var html = '<section class="block card family-card"><div class="block-head"><h2>婚姻與配偶</h2>' +
      (m.marital ? '<button type="button" class="linkbtn" data-act="editFamily">' + icon('edit') + '編輯</button>' : '') + '</div>';
    if (!m.marital) {
      return html + '<p class="muted">還沒填寫。已婚的話，可以登記另一半的姓名和生日，本會好準備生日祝福。</p>' +
        '<button type="button" class="btn btn-ghost btn-block" data-act="editFamily">填寫</button></section>';
    }
    var rows = [['婚姻狀況', m.marital]];
    if (m.marital === '已婚') rows.push(['配偶姓名', sp.name], ['配偶生日', ymd(sp.birthday) || (sp.month ? sp.month + '/' + sp.day : '')]);
    return html + '<dl class="kv">' + rows.map(function (r) { return '<div><dt>' + r[0] + '</dt><dd' + (r[1] ? '' : ' class="muted"') + '>' + esc(r[1] || '未填') + '</dd></div>'; }).join('') + '</dl></section>';
  }
  function openFamily(welcome) {
    var m = S.me && S.me.member;
    if (!m || S.backendOld) return;
    openSheet('<h2 class="sheet-title">' + (welcome ? '綁定完成，再補一項資料' : '婚姻與配偶') + '<small>' + (welcome ? '之後可以在「我的 → 婚姻與配偶」修改' : '可以隨時修改') + '</small></h2>' +
      '<form class="form" data-form="updateSpouse" novalidate>' + spouseFields(m, 'u') +
      '<div class="form-actions"><button type="submit" class="btn btn-primary btn-block">儲存</button>' +
      (welcome ? '<button type="button" class="btn btn-ghost btn-block family-later" data-act="closeSheet">之後再填</button>' : '') + '</div></form>', '婚姻與配偶');
  }
  /** 剛綁定完成：還沒填婚姻狀況的人，順便請他填 */
  function askFamily() {
    if (S.backendOld || !S.me || !S.me.member || S.me.member.marital) return false;
    openFamily(true);
    return true;
  }

  /* 會嫂、姑爺生日（已婚會員的另一半） */
  function viewSpouses() {
    if (!perm('memberManage') && !perm('duesManage')) return forbidden();
    var d = ensure('spouses', function () { return Api.call('spouses'); });
    var html = topbar({ back: 'me', title: '會嫂、姑爺生日' }) + '<main class="view">';
    if (!d) return html + skeleton(5) + '</main>';
    if (d.__error) return html + errorBlock(d.__error) + '</main>';
    if (!d.list.length) return html + empty('還沒有配偶資料', perm('memberManage') ? '到「會員管理」編輯會員、婚姻狀況選「已婚」，或在試算表的「會員配偶」工作表填寫。會員也可以在「我的 → 婚姻與配偶」自己填。' : '會員可以在「我的 → 婚姻與配偶」自己填，或請秘書處登錄。') + '</main>';
    var now = d.list.filter(function (x) { return x.month === d.month; });
    html += '<section class="block sp-now"><div class="block-head"><h2>' + d.month + ' 月生日<small>' + now.length + ' 位</small></h2>' +
      (now.length ? '<button type="button" class="linkbtn" data-act="copySpouses">' + icon('copy') + '複製名單</button>' : '') + '</div>' +
      (now.length ? spouseRows(now) : '<p class="muted">這個月沒有人生日。</p>') + '</section>' +
      '<div class="search">' + icon('search') + '<input type="search" data-filter="sp" placeholder="搜尋配偶或會員姓名" value="' + esc(S.spQuery) + '" aria-label="搜尋"></div>' +
      '<div id="sp-list">' + spouseList(d) + '</div>';
    return html + '</main>';
  }
  function spouseRows(list) {
    var can = perm('memberManage');
    return '<div class="rows">' + list.map(function (x) {
      var tag = can ? 'button type="button" data-act="spouseMember" data-id="' + esc(x.memberId) + '"' : 'div';
      return '<' + tag + ' class="mrow"><span class="sp-day">' + (x.month ? x.month + '/' + x.day : '—') + '</span><div class="mrow-main"><b' + (x.name ? '' : ' class="muted"') + '>' + esc(x.name || '姓名未填') + '</b><span class="dues-sub">' + esc(x.memberName + '　' + x.title) + '</span></div></' + (can ? 'button' : 'div') + '>';
    }).join('') + '</div>';
  }
  function spouseList(d) {
    var q = S.spQuery.trim().toLowerCase();
    var list = d.list.filter(function (x) { return !q || (x.name + x.memberName).toLowerCase().indexOf(q) >= 0; });
    if (!list.length) return empty('沒有符合的資料', '');
    var html = '';
    // 從下個月開始往後排，這個月的放最後；沒填生日的另外列
    for (var i = 1; i <= 12; i++) {
      var mon = (d.month - 1 + i) % 12 + 1, g = list.filter(function (x) { return x.month === mon; });
      if (g.length && (q || mon !== d.month)) html += '<h3 class="month">' + mon + ' 月<small>' + g.length + ' 位</small></h3>' + spouseRows(g);
    }
    var none = list.filter(function (x) { return !x.month; });
    if (none.length) html += '<h3 class="month">還沒填生日<small>' + none.length + ' 位</small></h3>' + spouseRows(none);
    return html;
  }

  function memberSheet(m) {
    var roles = S.roles.filter(function (r) { return r.level > 0 && r.level <= S.me.level; }).slice().reverse();
    return '<h2 class="sheet-title">' + esc(m.name) + '<small>' + esc(m.id) + '　' + esc(m.phone) + '</small></h2>' +
      '<form class="form" data-form="member" novalidate><input type="hidden" name="id" value="' + esc(m.id) + '">' +
      field('角色', '<select id="m-role" name="role">' + roles.map(function (r) {
        return '<option' + (r.role === m.role ? ' selected' : '') + '>' + esc(r.role) + '</option>';
      }).join('') + '</select>', '角色決定能看到哪些內容、能使用哪些管理功能', 'm-role') +
      field('職稱', titleSelect('m-title', m.title), S.duesMeta && S.duesMeta.titles.length ? '可以寫成「2027財務長/2026理事」，會費依年度取用' : '', 'm-title') +
      '<div id="m-dues-box" aria-live="polite">' + memberDuesBox(m) + '</div>' +
      (S.duesClasses.length ? '<details class="m-except"' + (m.duesClass ? ' open' : '') + '><summary>這位會員要用別的收費標準</summary>' +
        field('會費身分（例外才選）', '<select id="m-dues" name="duesClass"><option value=""' + (!m.duesClass ? ' selected' : '') + '>不指定，依職稱</option>' +
        S.duesClasses.concat(S.duesClasses.indexOf('免收') < 0 ? ['免收'] : []).map(function (c) { return '<option' + (c === m.duesClass ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') +
        (m.duesClass && m.duesClass !== '免收' && S.duesClasses.indexOf(m.duesClass) < 0 ? '<option selected>' + esc(m.duesClass) + '</option>' : '') + '</select>',
        '只影響這個人，例如理事同時是 OB 會兄', 'm-dues') + '</details>' : '') +
      spouseFields(m, 'm') +
      '<label class="check"><input type="checkbox" name="disabled"' + (m.status === '停用' ? ' checked' : '') + '><span>停用這位會員<small>停用後只能看到公開內容，也不會收到會員推播</small></span></label>' +
      '<div class="form-actions"><button type="submit" class="btn btn-primary btn-block">儲存</button></div></form>' +
      '<div class="sheet-sub"><p><b>LINE 綁定</b>　' + (m.bound ? esc(m.lineName || '已綁定') + '（' + fmtDate(m.boundAt) + '）' : '尚未綁定') + '</p>' +
      (m.bound ? '<button type="button" class="btn btn-ghost is-danger btn-block" data-act="unbind" data-id="' + esc(m.id) + '">解除 LINE 綁定</button><p class="hint">會員換手機或換 LINE 帳號時使用，解除後請對方重新綁定。</p>' : '') + '</div>';
  }

  /* ═════════════ 畫面：綁定審核 ═════════════ */

  function viewRequests() {
    if (!perm('memberManage')) return forbidden();
    var d = ensure('requests', function () { return Api.call('requests'); });
    var html = topbar({ back: 'me', title: '綁定審核' }) + '<main class="view">';
    if (!d) return html + skeleton(3) + '</main>';
    if (d.__error) return html + errorBlock(d.__error) + '</main>';
    html += '<p class="summary">名冊比對不到的人會出現在這裡。確認身分後可以綁到既有會員，或新增為會員。</p>';
    if (!d.pending.length) html += empty('沒有待處理的申請', '');
    else html += d.pending.map(function (q) {
      return '<article class="req card"><div class="req-head"><b>' + esc(q.name) + '</b><time>' + fmtDT(q.createdAt) + '</time></div>' +
        '<dl class="req-info"><div><dt>手機</dt><dd><a href="tel:' + esc(q.phone) + '">' + esc(q.phone) + '</a></dd></div>' +
        '<div><dt>LINE 名稱</dt><dd>' + esc(q.lineName || '—') + '</dd></div>' +
        (q.note ? '<div><dt>留言</dt><dd>' + esc(q.note) + '</dd></div>' : '') + '</dl>' +
        '<div class="req-actions"><button type="button" class="btn btn-ghost btn-small" data-act="reqLink" data-id="' + esc(q.id) + '">綁到既有會員</button>' +
        '<button type="button" class="btn btn-ghost btn-small" data-act="reqCreate" data-id="' + esc(q.id) + '">新增為會員</button>' +
        '<button type="button" class="btn btn-ghost btn-small is-danger" data-act="reqReject" data-id="' + esc(q.id) + '">拒絕</button></div></article>';
    }).join('');
    if (d.handled.length) {
      html += '<details class="handled"><summary>已處理（' + d.handled.length + '）</summary><ol class="log">' + d.handled.map(function (q) {
        return '<li><div><b>' + esc(q.name) + '</b><span>' + esc(q.status) + (q.memberId ? '　' + esc(q.memberId) : '') + '</span></div>' +
          '<div class="log-side"><time>' + fmtDT(q.handledAt) + '</time><span>' + esc(q.handledBy) + '</span></div></li>';
      }).join('') + '</ol></details>';
    }
    return html + '</main>';
  }

  /* ═════════════ 畫面：活動月曆 ═════════════ */

  function monthKey(t) { return t.y * 12 + (t.m - 1); }

  function monthView() {
    var today = tp(new Date().toISOString());
    var key = S.calMonth || monthKey(today);
    var y = Math.floor(key / 12), m = key % 12 + 1;
    var first = Date.UTC(y, m - 1, 1);
    var startW = new Date(first).getUTCDay();
    var days = new Date(Date.UTC(y, m, 0)).getUTCDate();
    var byDay = {}, cats = [], total = 0;
    S.events.forEach(function (e) {
      var t = tp(e.start);
      if (!t || t.y !== y || t.m !== m) return;
      (byDay[t.day] = byDay[t.day] || []).push(e);
      if (cats.indexOf(e.category) < 0) cats.push(e.category);
      total++;
    });
    var sel = S.calDay;
    if (!sel || sel < first || sel >= first + days * 86400000) {
      var withEv = Object.keys(byDay).map(Number).sort(function (a, b) { return a - b; });
      var upcoming = withEv.filter(function (d) { return d >= today.day; });
      sel = (today.y === y && today.m === m) ? today.day : (upcoming[0] || withEv[0] || first);
    }
    var cells = '';
    for (var i = 0; i < startW; i++) cells += '<span class="cal-pad" aria-hidden="true"></span>';
    for (var d = 1; d <= days; d++) {
      var dayMs = Date.UTC(y, m - 1, d);
      var w = (startW + d - 1) % 7;
      var evs = byDay[dayMs] || [];
      var cls = 'cal-day' + (w === 6 ? ' is-sat' : w === 0 ? ' is-sun' : '') + (dayMs === today.day ? ' is-today' : '') +
        (dayMs === sel ? ' is-sel' : '') + (evs.length ? ' has-ev' : '');
      var dots = evs.slice(0, 3).map(function (e) {
        return '<i style="--c:' + esc(catColor(e.category)) + '"' + (e.status === '取消' ? ' class="is-x"' : '') + '></i>';
      }).join('') + (evs.length > 3 ? '<em>+' + (evs.length - 3) + '</em>' : '');
      cells += '<button type="button" class="' + cls + '" data-act="calDay" data-v="' + dayMs + '" aria-pressed="' + (dayMs === sel) + '" aria-label="' +
        m + '月' + d + '日（' + WD[w] + '）' + (evs.length ? '，' + evs.length + ' 場活動' : '') + (dayMs === today.day ? '，今天' : '') + '"><b>' + d + '</b><span class="cal-dots">' + dots + '</span></button>';
    }
    var html = '<section class="cal" aria-label="活動月曆"><div class="cal-nav">' +
      '<button type="button" class="iconbtn" data-act="calMonth" data-d="-1" aria-label="上個月">' + icon('back') + '</button>' +
      '<h2 aria-live="polite">' + y + ' 年 ' + m + ' 月</h2>' +
      '<button type="button" class="iconbtn" data-act="calMonth" data-d="1" aria-label="下個月">' + icon('next') + '</button></div>' +
      '<div class="cal-week" aria-hidden="true">' + WD.map(function (x, i) {
        return '<span' + (i === 6 ? ' class="is-sat"' : i === 0 ? ' class="is-sun"' : '') + '>' + x + '</span>';
      }).join('') + '</div><div class="cal-grid">' + cells + '</div>' +
      '<div class="cal-foot"><span>本月 ' + total + ' 場活動</span>' +
      (key !== monthKey(today) ? '<button type="button" class="linkbtn" data-act="calMonth" data-d="0">回到本月</button>' : '') + '</div>' +
      (cats.length ? '<div class="cal-legend">' + cats.map(catTag).join('') + '</div>' : '') + '</section>';
    if (first + days * 86400000 < Date.now() - 120 * 86400000) html += '<p class="hint" style="margin-top:8px">月曆只顯示近 4 個月內與未來的活動。</p>';
    var list = byDay[sel] || [];
    var st = new Date(sel);
    html += '<h3 class="month cal-sel-head' + weekendCls({ w: st.getUTCDay() }) + '">' + (st.getUTCMonth() + 1) + ' 月 ' + st.getUTCDate() + ' 日（' + WD[st.getUTCDay()] + '）' +
      (sel === today.day ? '<small>今天</small>' : '') + '</h3>' +
      (list.length ? '<div class="rows">' + list.map(eventRow).join('') + '</div>' : '<p class="muted cal-none">這天沒有活動。</p>');
    return html;
  }

  /* ═════════════ 入會進度 ═════════════ */

  function progressList(items, compact) {
    return '<div class="prog-list">' + items.map(function (i) {
      var pct = Math.min(100, Math.round(i.done / Math.max(1, i.need) * 100));
      return '<div class="prog-item' + (i.ok ? ' is-ok' : '') + '"><div class="prog-row"><span>' + (i.ok ? icon('checkcircle') : '<i class="prog-dot" aria-hidden="true"></i>') +
        '<b>' + esc(i.name) + '</b>' + (i.ok ? '<span class="sr">已完成</span>' : '') + '</span><span class="prog-n"><b>' + Math.min(i.done, i.need) + '</b>／' + i.need + '</span></div>' +
        '<span class="capbar"><i style="width:' + pct + '%"></i></span>' +
        (!compact && (i.desc || (i.categories && i.categories.length)) ? '<small>' + esc(i.desc || ('參加「' + i.categories.join('、') + '」')) + '</small>' : '') + '</div>';
    }).join('') + '</div>';
  }

  function progressSection(me) {
    var p = me.progress;
    if (!p) return '';
    return '<section class="block card prog-card"><div class="block-head"><h2>入會進度</h2><span class="pill' + (p.complete ? ' is-ok' : '') + '">' +
      (p.complete ? '已全部完成' : '已完成 ' + p.okCount + '／' + p.items.length + ' 項') + '</span></div>' + progressList(p.items) +
      (p.complete ? '<p class="banner is-ok">恭喜！你已達到入會門檻，請洽秘書處辦理正式入會。</p>'
        : '<p class="hint" style="margin-top:12px">出席以活動現場掃碼報到或幹部點名為準。</p>') + '</section>';
  }

  function progressMini() {
    var p = S.me && S.me.progress;
    if (!p || p.complete) return '';
    var pct = Math.round(p.okCount / p.items.length * 100);
    return '<a class="prog-mini" href="#/me" data-tab="me"><div><b>入會進度</b><span>已完成 ' + p.okCount + '／' + p.items.length + ' 項條件</span></div>' +
      '<span class="capbar" aria-hidden="true"><i style="width:' + pct + '%"></i></span>' + icon('next', 'chev') + '</a>';
  }

  function viewProspects() {
    if (!perm('viewRegs')) return forbidden();
    var d = ensure('prospects', function () { return Api.call('prospects'); });
    var html = topbar({ back: 'me', title: '入會進度' }) + '<main class="view">';
    if (!d) return html + skeleton(4) + '</main>';
    if (d.__error) return html + errorBlock(d.__error) + '</main>';
    if (!d.requirements.length) {
      return html + empty('還沒有設定入會條件', '請在試算表的「入會條件」工作表填寫：適用角色、條件名稱、活動類別、次數。') + '</main>';
    }
    html += '<div class="card req-rules">' + d.requirements.map(function (r) {
      return '<p><b>' + esc(r.role) + '</b>　' + r.items.map(function (i) { return esc(i.name) + ' ' + i.need + ' 次'; }).join('、') + '</p>';
    }).join('') + '<p class="hint">條件在試算表的「入會條件」工作表修改。出席以掃碼報到或幹部點名為準。</p></div>';
    if (!d.members.length) return html + empty('目前沒有需要追蹤的會員', '') + '</main>';
    var list = d.members.slice().sort(function (a, b) {
      return ((b.progress ? b.progress.okCount : 0) - (a.progress ? a.progress.okCount : 0)) || byName(a, b);
    });
    var done = list.filter(function (m) { return m.progress && m.progress.complete; }).length;
    html += '<p class="summary">追蹤中 <b>' + list.length + '</b> 位，已達門檻 <b>' + done + '</b> 位</p>';
    html += list.map(function (m) {
      var p = m.progress;
      return '<article class="card prospect"><div class="block-head"><div class="prospect-who"><b>' + esc(m.name) + '</b><span>' +
        esc([m.role, m.company, m.joinYear ? m.joinYear + ' 年加入' : ''].filter(Boolean).join('　')) + '</span></div>' +
        (p ? '<span class="pill' + (p.complete ? ' is-ok' : '') + '">' + (p.complete ? '已達門檻' : p.okCount + '／' + p.items.length) + '</span>' : '') + '</div>' +
        (p ? progressList(p.items, true) : '') + '</article>';
    }).join('');
    return html + '</main>';
  }

  /* ═════════════ 歷屆會長、歷屆主席、年度交接 ═════════════ */

  var HONOR_TABS = { president: '歷屆會長', chair: '歷屆主席' };

  /** 歷屆會長／主席的一列：年度（屆別）｜姓名（職稱、公司、備註） */
  function honorRows(kind, list) {
    var canEdit = perm('memberManage');
    return '<ol class="honors">' + list.map(function (x) {
      var no = x.termNo ? (/^\d+$/.test(x.termNo) ? '第 ' + x.termNo + ' 屆' : x.termNo) : '';
      var showTitle = x.title !== (kind === 'chair' ? '主席' : '會長') ? x.title : '';
      var sub = [showTitle, x.company, x.note].filter(Boolean).join('・');
      return '<li' + (x.current ? ' class="is-current"' : '') + '><div class="honor-year"><b>' + esc(x.term || '本屆') + '</b>' + (no ? '<span>' + esc(no) + '</span>' : '') + '</div>' +
        '<div class="honor-who"><b>' + esc(x.name) + '</b>' + (x.current ? '<span class="pill is-ok">現任</span>' : '') +
        (sub ? '<span class="honor-sub">' + esc(sub) + '</span>' : '') + '</div>' +
        (canEdit && x.key ? '<button type="button" class="iconbtn" data-act="honorEdit" data-kind="' + kind + '" data-key="' + esc(x.key) + '" aria-label="修改 ' + esc(x.name) + '">' + icon('edit') + '</button>' : '') + '</li>';
    }).join('') + '</ol>';
  }

  function honorView(kind, d) {
    var all = (d.honors && d.honors[kind]) || [];
    var desc = S.honorDesc;
    var list = desc ? all.slice().reverse() : all;
    var label = kind === 'president' ? '會長' : '主席';
    var html = '<div class="honor-tools"><span class="muted">共 ' + all.length + ' 位</span>' +
      (all.length > 1 ? '<button type="button" class="linkbtn" data-act="honorSort">' + icon('swap') + (desc ? '最新的在前' : '最早的在前') + '</button>' : '') +
      (perm('memberManage') ? '<button type="button" class="btn btn-small btn-ghost" data-act="honorAdd" data-kind="' + kind + '">' + icon('plus') + '新增</button>' : '') + '</div>';
    if (!all.length) {
      return html + empty('還沒有歷屆' + label + '的資料', perm('memberManage')
        ? '按「新增」從會員名單選人，或在試算表「歷屆' + label + '」工作表填寫（姓名可以下拉選）。'
        : '秘書處補上資料後就會出現在這裡。');
    }
    return html + honorRows(kind, list) +
      (perm('memberManage') ? '<p class="hint">也可以在試算表「歷屆' + label + '」工作表維護：姓名從會員名單下拉選，會員編號與公司會自動帶入；年度寫西元或民國都可以。</p>' : '');
  }

  function viewOfficers(r) {
    if (!perm('directory')) return forbidden();
    var tab = HONOR_TABS[r && r.a] ? r.a : 'president';
    var d = ensure('officers', function () { return Api.call('officers'); });
    var html = topbar({ back: 'directory', title: HONOR_TABS[tab] }) + '<main class="view">';
    html += '<div class="seg" role="tablist" aria-label="歷屆名單">' + [['president', '歷屆會長'], ['chair', '歷屆主席']].map(function (x) {
      return '<button type="button" role="tab" aria-selected="' + (tab === x[0]) + '" data-go="officers/' + x[0] + '" data-replace="1">' + x[1] + '</button>';
    }).join('') + '</div>';
    if (!d) return html + skeleton(5) + '</main>';
    if (d.__error) return html + errorBlock(d.__error) + '</main>';
    return html + honorView(tab, d) + '</main>';
  }

  function viewHandover() {
    if (!perm('memberManage')) return forbidden();
    var list = ensure('members', function () { return Api.call('members'); });
    var html = topbar({ back: 'me', title: '年度交接' }) + '<main class="view">';
    if (!list) return html + skeleton(6) + '</main>';
    if (list.__error) return html + errorBlock(list.__error) + '</main>';
    var active = list.filter(function (m) { return m.status !== '停用'; }).slice().sort(byLevelThenName);
    var officers = active.filter(function (m) { return !!officerTitleOf(m); });
    var now = new Date();
    var term = now.getMonth() >= 6 ? now.getFullYear() : now.getFullYear() - 1;
    var myId = S.me.member && S.me.member.id;
    var allowed = S.roles.filter(function (r) { return r.level > 0 && r.level <= S.me.level; }).slice().reverse();
    function roleOpts(cur) {
      var opts = allowed.slice();
      if (!opts.some(function (r) { return r.role === cur; })) opts.unshift({ role: cur || '' });
      return opts.map(function (r) { return '<option' + (r.role === cur ? ' selected' : '') + '>' + esc(r.role) + '</option>'; }).join('');
    }
    html += '<p class="summary">新年度開始前做一次：先把卸任幹部存進試算表「歷屆幹部」工作表（卸任的會長、主席也會自動加進歷屆會長、歷屆主席），再一次更新新年度的角色與職稱。</p>';
    html += '<form class="form" data-form="handover" novalidate>';
    html += '<section class="step"><h2><span class="step-n">1</span>存檔卸任幹部</h2>' +
      field('卸任年度', '<input id="h-term" name="term" maxlength="20" required value="' + term + '">', '同一年度重複存檔會覆蓋原本的紀錄，不會重複', 'h-term') +
      (officers.length ? '<div class="choices">' + officers.map(function (m) {
        return '<label class="choice"><input type="checkbox" name="archive" value="' + esc(m.id) + '" checked><span><b>' + esc(officerTitleOf(m)) + '　' + esc(m.name) + '</b><small>' + esc(m.role) + '</small></span></label>';
      }).join('') + '</div>' : '<p class="muted">名冊上目前沒有幹部。</p>') + '</section>';
    html += '<section class="step"><h2><span class="step-n">2</span>新年度職務</h2>' +
      '<p class="hint">直接修改角色與職稱，沒改的人不會變動。卸任的人把角色改回「會員」、職稱改成「會友」，就不會再列在本屆幹部。會費會依新的職稱計算。你自己的角色不能在這裡修改。</p>' +
      (officers.length ? '<div class="ho-tools"><button type="button" class="btn btn-ghost btn-small" data-act="hoClear">勾選的卸任幹部：改回會員、職稱會友</button></div>' : '') +
      '<div class="search">' + icon('search') + '<input type="search" data-filter="ho" placeholder="搜尋姓名" aria-label="搜尋會員"></div>' +
      '<div class="ho-list">' + active.map(function (m) {
        var locked = m.level > S.me.level;
        return '<div class="ho-row" data-ho="' + esc(m.id) + '" data-name="' + esc(m.name) + '"><div class="ho-who"><b>' + esc(m.name) + '</b><span>' +
          esc(m.role + (extraTitle(m.title, m.role) ? '　' + m.title : '')) + '</span></div><div class="ho-inputs">' +
          '<select name="role:' + esc(m.id) + '" aria-label="' + esc(m.name) + ' 的角色"' + (m.id === myId || locked ? ' disabled' : '') + '>' + roleOpts(m.role) + '</select>' +
          '<input name="title:' + esc(m.id) + '" maxlength="40" list="title-list" value="' + esc(m.title) + '" placeholder="職稱" aria-label="' + esc(m.name) + ' 的職稱"' + (locked ? ' disabled' : '') + '></div></div>';
      }).join('') + '</div></section>';
    if (S.duesMeta) html += '<datalist id="title-list">' + S.duesMeta.titles.map(function (t) { return '<option value="' + esc(t.title) + '">'; }).join('') + '</datalist>';
    html += '<section class="step"><h2><span class="step-n">3</span>完成交接</h2><p class="estimate" id="ho-summary" aria-live="polite"></p>' +
      '<button type="submit" class="btn btn-primary btn-block">完成交接</button></section></form>';
    return html + '</main>';
  }

  /** 讀交接表單，算出存檔名單與有變動的會員 */
  function readHandover(form) {
    var fd = new FormData(form);
    var list = Array.isArray(S.cache.members) ? S.cache.members : [];
    var changes = [];
    list.forEach(function (m) {
      var r = fd.get('role:' + m.id), t = fd.get('title:' + m.id);
      var c = { id: m.id }, any = false;
      if (r !== null && r !== m.role) { c.role = r; any = true; }
      if (t !== null && String(t).trim() !== (m.title || '')) { c.title = String(t).trim(); any = true; }
      var row = form.querySelector('[data-ho="' + m.id + '"]');
      if (row) row.classList.toggle('is-changed', any);
      if (any) changes.push(c);
    });
    return { term: String(fd.get('term') || '').trim(), archive: fd.getAll('archive'), changes: changes };
  }
  function hoSummary(form) {
    var h = readHandover(form);
    var el = document.getElementById('ho-summary');
    if (el) el.innerHTML = '存檔 <b>' + h.archive.length + '</b> 位卸任幹部、更新 <b>' + h.changes.length + '</b> 位會員';
  }

  /** 通訊錄名單（有快取就用快取） */
  function loadDirectory() {
    return S.cache.directory && !S.cache.directory.__error ? Promise.resolve(S.cache.directory)
      : Api.call('directory').then(function (l) { S.cache.directory = l; return l; });
  }
  function honorAutoText(m) {
    if (!m) return '不在會員名單的人，只會記姓名。';
    return '會自動帶入：會員編號 ' + m.id + (m.company ? '、' + m.company : '');
  }
  function openHonorForm(kind, item, members) {
    var label = kind === 'president' ? '會長' : '主席';
    members = (members || []).slice().sort(byName);
    var picked = item ? members.filter(function (m) { return m.id === item.memberId; })[0] || null : null;
    var other = !!item && !picked;
    var opts = '<option value="">請選擇會員</option>' + members.map(function (m) {
      return '<option value="' + esc(m.id) + '"' + (picked && picked.id === m.id ? ' selected' : '') + '>' + esc(m.name + (m.company ? '　' + m.company : '')) + '</option>';
    }).join('') + '<option value="__other"' + (other ? ' selected' : '') + '>不在會員名單（自己輸入姓名）</option>';
    S.honorMembers = members;
    openSheet('<h2 class="sheet-title">' + (item ? '修改' : '新增') + '歷屆' + label + '</h2>' +
      '<form class="form" data-form="honor" novalidate><input type="hidden" name="kind" value="' + kind + '"><input type="hidden" name="key" value="' + esc(item ? item.key : '') + '">' +
      '<div class="field-row">' +
      field('年度', '<input id="h-year" name="term" required maxlength="20" inputmode="numeric" value="' + esc(item ? item.term : '') + '" placeholder="例如 2025">', '西元或民國年都可以', 'h-year') +
      field('屆別（選填）', '<input id="h-no" name="termNo" maxlength="10" inputmode="numeric" value="' + esc(item ? item.termNo : '') + '" placeholder="例如 39">', '', 'h-no') + '</div>' +
      field('姓名', '<select id="h-member" name="memberId">' + opts + '</select>', '<span id="h-auto">' + esc(picked || other ? honorAutoText(picked) : '從會員名單選，會自動帶入會員編號與公司') + '</span>', 'h-member') +
      '<div data-other' + (other ? '' : ' hidden') + '>' + field('姓名（不在會員名單）', '<input id="h-name" name="name" maxlength="30" autocomplete="off" value="' + esc(other ? item.name : '') + '">', '', 'h-name') + '</div>' +
      (kind === 'chair'
        ? field('職稱', '<input id="h-title" name="title" required maxlength="40" value="' + esc(item ? item.title : '主席') + '" placeholder="例如：特友會主席">', '要包含「主席」兩個字', 'h-title')
        : '') +
      field('備註（選填）', '<input id="h-note" name="note" maxlength="60" value="' + esc(item ? item.note : '') + '" placeholder="例如：創會會長、連任">', '', 'h-note') +
      '<div class="form-actions"><button type="submit" class="btn btn-primary btn-block">儲存</button>' +
      (item ? '<button type="button" class="btn btn-ghost is-danger btn-block" data-act="honorDelete" data-kind="' + kind + '" data-key="' + esc(item.key) + '" data-name="' + esc(item.term + ' ' + item.name) + '">刪除這筆</button>' : '') +
      '</div></form>', (item ? '修改' : '新增') + '歷屆' + label);
  }

  /* ═════════════ 畫面：調查 ═════════════ */

  function pollState(p) {
    if (!p.open) return '<span class="pill is-muted">已結束</span>';
    if (p.myChoices) return '<span class="pill is-ok">已回覆</span>';
    return '<span class="pill is-alert">尚未回覆</span>';
  }
  function pollRow(p) {
    return '<a class="nrow poll-row" href="#/poll/' + encodeURIComponent(p.id) + '" data-nav><div class="nrow-top">' + icon('vote', 'poll-ic') +
      '<span>' + (p.multi ? '可複選' : '單選') + '</span><time>' + (p.deadline ? (p.open ? '截止 ' + fmtMD(p.deadline) : fmtDate(p.deadline) + ' 結束') : (p.open ? '' : '已結束')) + '</time></div>' +
      '<div class="nrow-title">' + esc(p.title) + '</div><div class="erow-state">' + pollState(p) + '<span class="poll-voters">' + p.voters + ' 人回覆</span></div></a>';
  }
  function upsertPoll(p) {
    var lite = Object.assign({}, p, { options: p.options.map(function (o) { return { text: o.text, count: o.count }; }) });
    delete lite.unvoted;
    var i = S.polls.findIndex(function (x) { return x.id === p.id; });
    if (i >= 0) S.polls[i] = lite; else S.polls.unshift(lite);
  }

  function viewPolls() {
    var add = perm('newsManage') ? '<button type="button" class="btn btn-small" data-go="poll-edit/new">' + icon('plus') + '新增調查</button>' : '';
    var html = topbar({ back: 'home', title: '調查', actions: add }) + '<main class="view">';
    if (!S.me.member) return html + empty('調查只開放給會員', '完成會員綁定後就能參加。', '<button type="button" class="btn btn-ghost" data-tab="me">前往綁定</button>') + '</main>';
    var open = S.polls.filter(function (p) { return p.open; }), closed = S.polls.filter(function (p) { return !p.open; });
    if (!S.polls.length) return html + empty('目前沒有調查', perm('newsManage') ? '聚餐日期、地點、會服尺寸，都可以開一份調查，大家勾選後自動統計。' : '') + '</main>';
    if (open.length) html += '<h3 class="month">進行中<small>' + open.length + ' 份</small></h3><div class="rows">' + open.map(pollRow).join('') + '</div>';
    if (closed.length) html += '<h3 class="month">已結束</h3><div class="rows">' + closed.map(pollRow).join('') + '</div>';
    return html + '</main>';
  }

  function viewPoll(r) {
    var id = r.a;
    var d = ensure('poll:' + id, function () { return Api.call('poll', { id: id }); });
    var html = topbar({ back: 'polls', title: '調查' }) + '<main class="view view-detail">';
    if (!d) return html + skeleton(4) + '</main>';
    if (d.__error) return html + errorBlock(d.__error) + '</main>';
    var p = d, mine = p.myChoices || [];
    var top = Math.max.apply(null, p.options.map(function (o) { return o.count; }).concat([0]));
    html += '<div class="detail-head"><span class="cat" style="--c:#0E8C8C">調查</span><h1>' + esc(p.title) + '</h1>' +
      '<p class="byline">' + (p.multi ? '可複選' : '單選') + '　' + (p.deadline ? (p.open ? '截止 ' : '已於 ') + esc(fmtDT(p.deadline)) + (p.open ? '' : ' 截止') : (p.open ? '沒有截止時間' : '已結束')) +
      '　' + p.voters + ' 人回覆</p></div>' + (p.description ? '<div class="prose">' + richText(p.description) + '</div>' : '');
    html += '<form class="form" data-form="vote" novalidate><input type="hidden" name="pollId" value="' + esc(p.id) + '"><div class="poll-opts" role="group" aria-label="選項">' +
      p.options.map(function (o, i) {
        var pct = p.voters ? Math.round(o.count / p.voters * 100) : 0;
        return '<label class="popt' + (mine.indexOf(i) >= 0 ? ' is-mine' : '') + (o.count && o.count === top ? ' is-lead' : '') + '">' +
          '<input type="' + (p.multi ? 'checkbox' : 'radio') + '" name="choice" value="' + i + '"' + (mine.indexOf(i) >= 0 ? ' checked' : '') + (p.open ? '' : ' disabled') + '>' +
          '<span class="popt-body"><span class="popt-top"><b>' + esc(o.text) + '</b><span class="popt-n">' + o.count + ' 票</span></span>' +
          '<span class="capbar"><i style="width:' + pct + '%"></i></span>' +
          (o.names && o.names.length ? '<span class="popt-names">' + o.names.map(esc).join('、') + '</span>' : '') + '</span></label>';
      }).join('') + '</div>' +
      (p.open ? '<button type="submit" class="btn btn-primary btn-block">' + (p.myChoices ? '更新我的選擇' : '送出') + '</button>'
        : '<div class="banner is-muted">調查已結束，以上是最後結果。</div>') + '</form>';
    if (perm('newsManage')) {
      html += '<section class="manage" style="margin-top:22px"><h2>管理這份調查</h2><div class="manage-actions">' +
        '<button type="button" class="btn btn-ghost" data-go="poll-edit/' + esc(p.id) + '">' + icon('edit') + '編輯</button>' +
        '<button type="button" class="btn btn-ghost" data-act="pollStatus" data-id="' + esc(p.id) + '" data-open="' + (p.open ? '0' : '1') + '">' + (p.open ? '提前結束' : '重新開放') + '</button>' +
        (canPush() && p.open ? '<button type="button" class="btn btn-ghost" data-act="pushFor" data-type="poll" data-id="' + esc(p.id) + '">' + icon('send') + '提醒未填寫者</button>' : '') +
        '<button type="button" class="btn btn-ghost" data-act="copyPoll" data-id="' + esc(p.id) + '">' + icon('copy') + '複製結果</button>' +
        '<button type="button" class="btn btn-ghost is-danger" data-act="deletePoll" data-id="' + esc(p.id) + '">' + icon('trash') + '刪除</button></div></section>';
    }
    if (p.unvoted) {
      html += '<section class="reglist"><h3 class="sub-head">尚未填寫（' + p.unvoted.length + '）</h3>' + (p.unvoted.length ? '<p class="names">' + p.unvoted.map(function (u) {
        return '<span' + (u.bound ? '' : ' class="is-unbound" title="尚未綁定 LINE"') + '>' + esc(u.name) + '</span>';
      }).join('') + '</p>' : '<p class="muted">大家都填好了。</p>') + '</section>';
    }
    return html + '</main>';
  }

  function viewPollEdit(r) {
    if (!perm('newsManage')) return forbidden();
    var isNew = r.a === 'new';
    var p = isNew ? { multi: true, audience: '', options: [], voters: 0 } : (S.cache['poll:' + r.a] || S.polls.filter(function (x) { return x.id === r.a; })[0]);
    if (!p || p.__error) return topbar({ back: 'polls', title: '編輯調查' }) + '<main class="view">' + empty('找不到這份調查', '') + '</main>';
    var levels = S.roles.filter(function (x) { return x.level > 0 && x.level <= S.me.level; });
    var lowest = levels.length ? levels[0].level : 0;
    var audOpts = '<option value="">全體會員</option>' + levelOptions(levels.filter(function (x) { return x.level > lowest; }), p.audience, levelLabel);
    return topbar({ back: isNew ? 'polls' : 'poll/' + p.id, title: isNew ? '新增調查' : '編輯調查' }) +
      '<main class="view"><form class="form" data-form="poll" novalidate><input type="hidden" name="id" value="' + esc(p.id || '') + '">' +
      field('標題', '<input id="v-title" name="title" required maxlength="60" value="' + esc(p.title || '') + '" placeholder="例如：十二月聯誼晚會日期">', '', 'v-title') +
      field('說明（選填）', '<textarea id="v-desc" name="description" rows="3" maxlength="500" placeholder="例如：請勾選可以出席的日期，票數最多的日期會在理監事會確認">' + esc(p.description || '') + '</textarea>', '', 'v-desc') +
      field('選項', '<textarea id="v-opts" name="options" rows="5" required placeholder="12/5（六）晚上&#10;12/12（六）晚上&#10;12/19（六）晚上">' + esc(p.options.map(function (o) { return o.text; }).join('\n')) + '</textarea>',
        '一行一個選項，2 到 20 個' + (p.voters ? '。<b class="is-danger-text">已經有 ' + p.voters + ' 人回覆，改動選項文字後，原本選這個選項的回覆就不再計算。</b>' : ''), 'v-opts') +
      '<label class="check"><input type="checkbox" name="multi"' + (p.multi ? ' checked' : '') + '><span>可複選<small>時間調查建議打勾，讓大家勾選所有可以的時段</small></span></label>' +
      '<div class="field-row">' + field('誰可以填', '<select id="v-aud" name="audience">' + audOpts + '</select>', '', 'v-aud') +
      field('截止時間（選填）', '<input id="v-dl" type="datetime-local" name="deadline" value="' + toInput(p.deadline) + '">', '', 'v-dl') + '</div>' +
      (canPush() && isNew ? '<label class="check"><input type="checkbox" name="notify"><span>建立後用 LINE 通知可以填的會員<small>每位收件人用掉 1 則訊息額度</small></span></label>' : '') +
      '<div class="form-actions"><button type="submit" class="btn btn-primary btn-block">' + (isNew ? '建立調查' : '儲存變更') + '</button></div></form></main>';
  }

  /* ═════════════ 會友商家 ═════════════ */

  function mapSearchUrl(addr) {
    return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(addr);
  }

  function shopCard(m) {
    var s = m.shop;
    var meta = [m.title || (isOfficerRole(m.role) ? m.role : ''), m.industry].filter(Boolean).map(esc).join(' · ');
    return '<article class="card shop"><h3 class="shop-name">' + esc(s.name) + '</h3>' +
      '<div class="shop-owner"><span class="avatar avatar-txt" aria-hidden="true">' + esc(m.name.charAt(0)) + '</span>' +
      '<p><b>' + esc(m.name) + '</b>' + (meta ? '<span>' + meta + '</span>' : '') + '</p></div>' +
      (s.offer ? '<p class="shop-offer">' + icon('gift') + '<b>會友優惠</b><span>' + esc(s.offer) + '</span></p>' : '') +
      (s.intro ? '<p class="shop-intro">' + esc(s.intro) + '</p>' : '') +
      (s.address || s.hours ? '<dl class="shop-info">' + (s.address ? '<div>' + icon('pin') + '<dd>' + esc(s.address) + '</dd></div>' : '') +
        (s.hours ? '<div>' + icon('clock') + '<dd>' + esc(s.hours) + '</dd></div>' : '') + '</dl>' : '') +
      '<div class="shop-actions">' + (s.address ? '<a class="btn btn-ghost btn-small" href="' + esc(mapSearchUrl(s.address)) + '" data-ext>' + icon('map') + '地圖</a>' : '') +
      (m.phone ? '<a class="btn btn-ghost btn-small" href="tel:' + esc(m.phone) + '">' + icon('phone') + '電話</a>' : '') +
      (s.url ? '<a class="btn btn-ghost btn-small" href="' + esc(s.url) + '" data-ext>' + icon('link') + '網站</a>' : '') + '</div></article>';
  }

  function shopList(list) {
    var q = S.dirQuery.trim().toLowerCase();
    var all = list.filter(function (m) { return m.shop; });
    list = all;
    if (S.dirIndustry) list = list.filter(function (m) { return m.industry === S.dirIndustry; });
    if (q) list = list.filter(function (m) {
      var s = m.shop;
      return (s.name + s.intro + s.address + s.offer + m.name + (m.industry || '')).toLowerCase().indexOf(q) >= 0;
    });
    if (!all.length) return empty('還沒有會友登錄商家', '到「我的」頁登錄自己的店，會友聚餐、送禮就會想到你。', '<button type="button" class="btn btn-ghost" data-tab="me">登錄我的商家</button>');
    if (!list.length) return empty('找不到符合的商家', '換個關鍵字或行業試試。');
    list = list.slice().sort(function (a, b) { return byName({ name: a.shop.name }, { name: b.shop.name }); });
    return '<div class="shops">' + list.map(shopCard).join('') + '</div>';
  }

  function shopSection(me) {
    var s = me.member.shop;
    var html = '<section class="block card shop-me"><div class="block-head"><h2>我的商家</h2>' +
      '<button type="button" class="linkbtn" data-act="editShop">' + icon(s ? 'edit' : 'plus') + (s ? '編輯' : '登錄') + '</button></div>';
    if (!s) return html + '<p class="muted">登錄你的店家或公司，會友在通訊錄的「會友商家」就找得到你，也可以提供會友優惠。</p></section>';
    return html + '<p class="shop-me-name"><b>' + esc(s.name) + '</b>' + (s.address ? '<span>' + esc(s.address) + '</span>' : '') + '</p>' +
      (s.offer ? '<p class="shop-offer">' + icon('gift') + '<b>會友優惠</b><span>' + esc(s.offer) + '</span></p>' : '') + '</section>';
  }

  /* ═════════════ 預約推播 ═════════════ */

  function defaultSendAt() {
    var t = tp(new Date(Date.now() + 86400000).toISOString());
    return t.y + '-' + pad(t.m) + '-' + pad(t.d) + 'T09:00';
  }

  function scheduledSection() {
    var d = ensure('scheduled', function () { return Api.call('scheduledPushes'); });
    if (!d || d.__error) return '';
    var failed = d.done.filter(function (x) { return x.status === '失敗'; }).slice(0, 3);
    if (!d.pending.length && !failed.length) return '';
    return '<section class="block"><div class="block-head"><h2>預約中的通知</h2></div><ol class="log">' + d.pending.map(function (x) {
      return '<li><div><b>' + esc(x.title) + '</b><span>' + esc(x.audienceLabel) + '　' + esc(x.createdBy) + ' 預約</span></div>' +
        '<div class="log-side"><time>' + fmtDT(x.sendAt) + '</time><button type="button" class="linkbtn is-danger" data-act="cancelScheduled" data-id="' + esc(x.id) + '">取消預約</button></div></li>';
    }).join('') + failed.map(function (x) {
      return '<li><div><b>' + esc(x.title) + '</b><span>' + esc(x.result) + '</span></div><div class="log-side"><time>' + fmtDT(x.sendAt) + '</time><span class="pill is-danger">預約發送失敗</span></div></li>';
    }).join('') + '</ol>' + (d.pending.length ? '<p class="hint" style="margin-top:8px">預約的通知會在設定時間後 5 分鐘內送出，收件人以發送當下的名單為準。</p>' : '') + '</section>';
  }

  /* ═════════════ 版本、暫存首頁資料 ═════════════ */

  function cmpVer(a, b) {
    var x = String(a || '').split('.').map(Number), y = String(b || '').split('.').map(Number);
    for (var i = 0; i < Math.max(x.length, y.length); i++) {
      var d = (x[i] || 0) - (y[i] || 0);
      if (d) return d;
    }
    return 0;
  }

  /* ── 更新到新版：重新下載網站檔案（略過手機暫存），再重新載入 ── */
  function refreshAssets() {
    if (!window.fetch) return Promise.resolve();
    var urls = [location.pathname];
    Array.prototype.forEach.call(document.querySelectorAll('script[src], link[rel="stylesheet"][href]'), function (el) {
      var u = el.getAttribute('src') || el.getAttribute('href');
      if (u && !/^(https?:)?\/\//i.test(u)) urls.push(new URL(u, location.href).toString()); // 只處理自己網站的檔案
    });
    var jobs = urls.map(function (u) {
      return fetch(u, { cache: 'reload', credentials: 'same-origin' }).catch(function () {});
    });
    return Promise.race([Promise.all(jobs), new Promise(function (r) { setTimeout(r, 5000); })]);
  }
  function reloadFresh() {
    var q = new URLSearchParams(location.search);
    q.set('v', String(Date.now()));
    location.replace(location.pathname + '?' + q.toString() + location.hash);
  }
  /** 手機拿到的 app.js 跟 index.html 要求的版本不同：重新下載後重整一次（同一組版本只試一次，不會一直重整） */
  function healStaleFiles() {
    if (!REQUESTED_VERSION || REQUESTED_VERSION === APP_VERSION) return false;
    var key = REQUESTED_VERSION + '>' + APP_VERSION;
    try {
      if (localStorage.getItem('jci.heal') === key) return false;
      localStorage.setItem('jci.heal', key);
    } catch (e) { return false; }
    refreshAssets().then(reloadFresh);
    return true;
  }
  /** 這個版本已經按過「重新整理」但還是舊檔（手機暫存還沒過期） */
  function updateTried() {
    try {
      var t = JSON.parse(localStorage.getItem('jci.updTry') || 'null');
      return !!(t && t.from === APP_VERSION && t.to === S.serverVersion && Date.now() - t.at < 3600000);
    } catch (e) { return false; }
  }

  function versionBar() {
    if (S.updateNeeded && !S.updDismissed) {
      if (updateTried()) {
        return '<div class="updbar is-soft" role="status"><span>新版已經發布，手機上暫存的舊檔還沒過期，通常 10 分鐘內會自動換成新版。' +
          '<small>目前 ' + esc(APP_VERSION) + '，新版 ' + esc(S.serverVersion) + '</small></span>' +
          '<span class="updbar-acts"><button type="button" class="btn btn-small btn-onbrand" data-act="hardReload">再試一次</button>' +
          '<button type="button" class="btn btn-small btn-onbrand-ghost" data-act="updDismiss">稍後</button></span></div>';
      }
      return '<div class="updbar" role="status"><span>系統已更新，請重新整理使用新版</span><button type="button" class="btn btn-small btn-onbrand" data-act="hardReload">重新整理</button></div>';
    }
    if (S.backendOld && anyAdmin()) {
      return '<div class="updbar is-warn" role="status"><span>後端還是舊版本' + (S.serverVersion ? '（' + esc(S.serverVersion) + '）' : '') +
        '，請秘書處把 Apps Script 換成新程式並「部署新版本」</span></div>';
    }
    return '';
  }

  function initCacheKey() {
    var u = Api.userKey();
    return u ? 'jci.init.' + u : '';
  }
  /** 把首頁資料存在這支手機，下次打開先顯示，背景再更新（只存自己的，換帳號會清掉別人的） */
  function saveInitCache(d) {
    if (S.demo) return;
    var k = initCacheKey();
    if (!k) return;
    try {
      for (var i = localStorage.length - 1; i >= 0; i--) {
        var key = localStorage.key(i);
        if (key && key.indexOf('jci.init.') === 0 && key !== k) localStorage.removeItem(key);
      }
      localStorage.setItem(k, JSON.stringify({ at: Date.now(), v: APP_VERSION, d: d }));
    } catch (e) { /* 空間不足或無痕模式：不影響使用 */ }
  }
  function loadInitCache() {
    if (S.demo) return null;
    var k = initCacheKey();
    if (!k) return null;
    try {
      var o = JSON.parse(localStorage.getItem(k) || 'null');
      if (o && o.v === APP_VERSION && Date.now() - o.at < 7 * 86400000) return o.d;
    } catch (e) { /* ignore */ }
    return null;
  }

  function needQr() {
    return Api.loadScriptOnce('js/qrcode.js?v=' + APP_VERSION, function () { return !!window.qrcode; });
  }

  /* ═════════════ 活動：複製 ═════════════ */

  var CN_NUM = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'];
  /** 「十月份月例會」→「十一月份月例會」：只換掉標題裡的月份 */
  function renameMonth(title, from, to) {
    var cn = new RegExp('(^|[^一二三四五六七八九十])' + CN_NUM[from] + '月');
    if (cn.test(title)) return title.replace(cn, '$1' + CN_NUM[to] + '月');
    var ar = new RegExp('(^|\\D)' + from + '月');
    if (ar.test(title)) return title.replace(ar, '$1' + to + '月');
    return title;
  }
  /** 複製活動：日期預設為 4 週後同一時間（同一個星期幾），已過就再往後推 */
  function copyOf(src) {
    var s = Date.parse(src.start);
    var t = s + 28 * 86400000;
    while (t < Date.now()) t += 7 * 86400000;
    var delta = t - s;
    var shift = function (iso) { return iso ? new Date(Date.parse(iso) + delta).toISOString() : ''; };
    var a = tp(src.start), b = tp(new Date(t).toISOString());
    return {
      title: a.m !== b.m ? renameMonth(src.title, a.m, b.m) : src.title, category: src.category,
      start: new Date(t).toISOString(), end: shift(src.end), deadline: shift(src.deadline),
      location: src.location, mapUrl: src.mapUrl, audience: src.audience, capacity: src.capacity, fee: src.fee,
      description: src.description, imageUrl: src.imageUrl, status: '發布', _from: src.title
    };
  }

  /* ═════════════ 操作紀錄 ═════════════ */

  /* ═════════════ 連線狀況（管理員看每次呼叫的耗時、加速層有沒有生效） ═════════════ */
  function viewNet() {
    if (!anyAdmin()) return forbidden();
    var list = Api.stats.slice().reverse();
    var html = topbar({ back: 'me', title: '連線狀況', actions: '<button type="button" class="btn btn-small btn-ghost" data-act="netTest">再測一次</button>' }) + '<main class="view">';
    var status;
    if (S.demo) status = ['is-muted', '示範模式', '沒有連到後端，這裡只有示範資料。'];
    else if (Api.fallbackActive) status = ['is-danger', '加速層連不上，已改走 Apps Script', '這次打開期間都直接連 Apps Script；請到 Cloudflare 看 Worker 是否正常。'];
    else if (Api.edgeSeen) status = ['is-ok', '加速層使用中', '讀取類的動作命中暫存時，不用等 Apps Script。'];
    else status = ['is-muted', '直接連 Apps Script', '沒有偵測到加速層。想加快速度，照 README「加速層」一節建立 Cloudflare Worker。'];
    html += '<div class="banner ' + status[0] + '"><b>' + esc(status[1]) + '</b><br>' + esc(status[2]) + '</div>';
    var done = list.filter(function (x) { return !x.err && x.action.charAt(0) !== '（'; });
    function avg(arr) { return arr.length ? Math.round(arr.reduce(function (a, x) { return a + x.ms; }, 0) / arr.length) : null; }
    var hits = done.filter(function (x) { return x.edge === 'HIT'; }), miss = done.filter(function (x) { return x.edge === 'MISS' || x.edge === 'BYPASS'; }), direct = done.filter(function (x) { return !x.edge; });
    var cells = [];
    if (hits.length) cells.push(['命中暫存', avg(hits), hits.length]);
    if (miss.length) cells.push(['經加速層到 Apps Script', avg(miss), miss.length]);
    if (direct.length) cells.push(['直連 Apps Script', avg(direct), direct.length]);
    if (cells.length) {
      html += '<div class="net-sum">' + cells.map(function (c) {
        return '<div><span>' + esc(c[0]) + '</span><b>' + c[1] + '<small> ms</small></b><em>' + c[2] + ' 次</em></div>';
      }).join('') + '</div>';
    }
    html += '<p class="hint">時間是從手機送出到收到回應。Apps Script 通常要 1～3 秒，閒置一陣子後的第一次可能更久；命中暫存通常 0.3 秒內。</p>';
    if (!list.length) return html + empty('還沒有紀錄', '在 App 裡操作幾個畫面後再回來看。') + '</main>';
    html += '<ol class="netlog">' + list.map(function (x) {
      var cls = x.err ? 'is-err' : x.edge === 'HIT' ? 'is-hit' : '';
      var tag = x.err ? (x.err === 'NETWORK' ? '連不上' : x.err === 'OVERLOAD' ? '忙碌' : 'HTTP ' + x.err)
        : x.edge === 'HIT' ? '命中暫存' : x.edge === 'MISS' ? '加速層→後端' : x.edge === 'BYPASS' ? '寫入→後端' : (x.action.charAt(0) === '（' ? '' : '直連');
      return '<li class="' + cls + '"><div><b>' + esc(x.action) + '</b><span>' + esc(fmtDT(new Date(x.at).toISOString()).replace(/^.*?）/, '')) + (x.note ? '　' + esc(x.note) : '') + '</span></div>' +
        '<div class="net-ms">' + (x.ms ? '<b>' + x.ms + '</b>' : '') + (x.up ? '<small>後端 ' + x.up + ' ms</small>' : '') + '</div>' +
        (tag ? '<span class="pill ' + (x.err ? 'is-danger' : x.edge === 'HIT' ? 'is-ok' : 'is-muted') + '">' + esc(tag) + '</span>' : '') + '</li>';
    }).join('') + '</ol>';
    return html + '</main>';
  }

  function viewAudit() {
    if (!perm('memberManage')) return forbidden();
    var list = ensure('audit', function () { return Api.call('auditLog'); });
    var html = topbar({ back: 'me', title: '操作紀錄' }) + '<main class="view">';
    if (!list) return html + skeleton(5) + '</main>';
    if (list.__error) return html + errorBlock(list.__error) + '</main>';
    html += '<p class="summary">誰在什麼時候改了角色、刪了資料、取消活動、登錄會費……都會記在這裡。這裡顯示最近 300 筆，完整紀錄在試算表的「操作紀錄」工作表。</p>' +
      '<div class="search">' + icon('search') + '<input type="search" data-filter="audit" placeholder="搜尋人名、動作、內容" value="' + esc(S.auditQuery) + '" aria-label="搜尋紀錄"></div>' +
      '<div id="audit-list">' + auditRows(list) + '</div>';
    return html + '</main>';
  }
  function auditRows(list) {
    var q = S.auditQuery.trim().toLowerCase();
    if (q) list = list.filter(function (x) { return (x.actor + x.action + x.target + x.detail).toLowerCase().indexOf(q) >= 0; });
    if (!list.length) return empty(q ? '找不到符合的紀錄' : '還沒有紀錄', '');
    var out = '', day = '';
    list.forEach(function (x) {
      var d = fmtDate(x.time);
      if (d !== day) { out += (day ? '</ol>' : '') + '<h3 class="month">' + esc(fmtMD(x.time)) + '</h3><ol class="log audit">'; day = d; }
      out += '<li><div><b>' + esc(x.action) + (x.target ? '　' + esc(x.target) : '') + '</b>' + (x.detail ? '<span>' + esc(x.detail) + '</span>' : '') + '</div>' +
        '<div class="log-side"><time>' + esc(tp(x.time) ? tp(x.time).hm : '') + '</time><span>' + esc(x.actor) + '</span></div></li>';
    });
    return out + '</ol>';
  }

  /* ═════════════ 會費 ═════════════ */

  function money(n) {
    return n === null || n === undefined || n === '' ? '' : Number(n).toLocaleString('en-US') + ' 元';
  }

  /** 收費明細：項目 → 金額，最後一列合計 */
  function duesItemsHtml(items, total, note) {
    var rows = (items || []).map(function (x) { return '<li><span>' + esc(x.name) + '</span><b>' + Number(x.amount).toLocaleString('en-US') + '</b></li>'; }).join('');
    return '<ul class="dues-items">' + rows + '<li class="total"><span>合計</span><b>' + Number(total || 0).toLocaleString('en-US') + ' 元</b></li></ul>' +
      (note ? '<p class="dues-note">' + esc(note) + '</p>' : '');
  }
  function duesSection(me) {
    var list = me.dues || [];
    if (!list.length) return '';
    var unpaidDesc = '';
    var rows = list.map(function (x) {
      if (!x.paid && x.required && x.desc) unpaidDesc = x.desc;
      var paidLine = x.paid ? '已於 ' + fmtDate(x.paid.paidAt) + ' 繳納' + (x.paid.amount ? ' ' + money(x.paid.amount) : '') + (x.paid.method ? '（' + x.paid.method + '）' : '') : '';
      var head = '<div class="dues-row"><div><b>' + (x.roc || x.year) + ' 年度會費</b>' +
        (x.cls ? '<span>收費標準：' + esc(x.cls) + (x.how && x.how !== 'set' ? '<small>（' + esc(x.howLabel || '') + '）</small>' : '') + '</span>' : '<span>不用繳</span>') + '</div>' +
        '<span class="pill ' + (x.paid ? 'is-ok' : x.required ? 'is-alert' : 'is-muted') + '">' + (x.paid ? '已繳' : x.required ? '未繳' : '免繳') + '</span></div>';
      var body = '';
      if (x.unknownClass) body = '<p class="hint">「會費標準」裡沒有「' + esc(x.cls) + '」這種身分，請洽財務長。</p>';
      else if (x.required) body = duesItemsHtml(x.items, x.amount, x.note) + (x.borrowed && x.standardLabel ? '<p class="hint">' + esc(x.standardLabel) + '</p>' : '');
      if (paidLine) body += '<p class="dues-paid">' + esc(paidLine) + '</p>';
      if (x.paid && x.paid.receipt) body += '<button type="button" class="btn btn-ghost btn-block" data-go="receipt/' + x.year + '">' + icon('doc') + '看電子收據</button>';
      return '<div class="dues-year">' + head + body + '</div>';
    }).join('');
    return '<section class="block card dues-me"><div class="block-head"><h2>會費</h2></div>' + rows +
      (unpaidDesc ? '<p class="dues-desc">' + esc(unpaidDesc) + '</p>' : '') +
      '<p class="hint">收費標準依你的職稱（會長、理事、會友、OB 會友…）計算；繳費紀錄由財務長登錄，有疑問請洽財務長。</p></section>';
  }

  function viewDues() {
    if (!perm('duesManage')) return forbidden();
    var cy = new Date().getFullYear();
    var year = S.duesYear || (new Date().getMonth() + 1 >= 11 ? cy + 1 : cy);
    var d = ensure('dues:' + year, function () { return Api.call('dues', { year: year }); });
    var html = topbar({ back: 'me', title: '會費管理' }) + '<main class="view">';
    var years = d && d.years ? d.years : [cy - 1, cy, cy + 1];
    html += '<div class="seg" role="tablist" aria-label="年度">' + years.map(function (y) {
      return '<button type="button" role="tab" aria-selected="' + (y === year) + '" data-act="duesYear" data-v="' + y + '">' + (y - 1911) + ' 年度</button>';
    }).join('') + '</div>';
    if (!d) return html + skeleton(6) + '</main>';
    if (d.__error) return html + errorBlock(d.__error) + '</main>';
    var t = d.totals;
    html += '<div class="dues-sum"><div><b>' + t.paid + '</b><span>已繳</span></div><div class="is-alert"><b>' + t.unpaid + '</b><span>未繳</span></div>' +
      '<div><b>' + t.required + '</b><span>應繳人數</span></div><div class="is-money"><b>' + Number(t.collected).toLocaleString('en-US') + '</b><span>已收（元）</span></div>' +
      '<div class="is-money"><b>' + Number(t.expected || 0).toLocaleString('en-US') + '</b><span>應收（元）</span></div></div>';
    if (!d.hasStandards) html += '<div class="banner is-muted">還沒有設定會費標準。請在試算表的「會費標準」工作表填寫每種身分的各項金額。</div>';
    else {
      html += '<details class="dues-std"><summary>' + icon('coin') + '收費標準' + (d.standardLabel ? '<small>' + esc(d.standardLabel) + '</small>' : '') + '<small>' + d.standards.length + ' 種職稱</small></summary>' +
        (d.borrowed ? '<p class="hint">這個年度在「會費標準」還沒有自己的列，先沿用最近一年的標準；要調整就在工作表新增該年度的列。</p>' : '') +
        '<div class="dues-std-list">' + d.standards.map(function (r) {
          return '<div class="dues-std-row"><div class="dues-std-head"><b>' + esc(r.cls) + '</b><span>' + Number(r.total).toLocaleString('en-US') + ' 元</span></div>' +
            '<p>' + (r.items.length ? r.items.map(function (x) { return esc(x.name) + ' ' + Number(x.amount).toLocaleString('en-US'); }).join('　') : '（只有合計）') + (r.note ? '　<i>' + esc(r.note) + '</i>' : '') + '</p></div>';
        }).join('') + '</div>' +
        '<p class="hint">每位會員依「職稱」對應收費標準（試算表「職稱」工作表）；職稱是會友、當年度入會的算新會友。個別例外在「會員管理」指定會費身分。</p></details>';
      var unknown = d.members.filter(function (m) { return m.unknownClass; });
      if (unknown.length) html += '<p class="hint">這些會員的「會費身分」在標準表裡找不到：' + esc(unknown.map(function (m) { return m.name; }).join('、')) + '。</p>';
    }
    var f = S.duesFilter;
    html += '<div class="chips" role="tablist" aria-label="篩選" style="margin-top:14px">' + [['', '全部'], ['unpaid', '未繳'], ['paid', '已繳']].map(function (x) {
      return '<button type="button" role="tab" aria-selected="' + (f === x[0]) + '" data-act="duesFilter" data-v="' + x[0] + '">' + x[1] + '</button>';
    }).join('') + '</div>' +
      '<div class="search">' + icon('search') + '<input type="search" data-filter="dues" placeholder="搜尋姓名" value="' + esc(S.duesQuery) + '" aria-label="搜尋會員"></div>' +
      '<div id="dues-list">' + duesRows(d) + '</div>';
    var acts = [];
    if (canPush() && t.unpaid) acts.push('<button type="button" class="btn btn-ghost" data-act="pushFor" data-type="dues" data-id="' + year + '">' + icon('send') + 'LINE 提醒未繳的 ' + t.unpaid + ' 位</button>');
    if (t.unpaid) acts.push('<button type="button" class="btn btn-ghost" data-act="copyUnpaid" data-year="' + year + '">' + icon('copy') + '複製未繳名單</button>');
    if (acts.length) html += '<div class="manage-actions" style="margin-top:14px">' + acts.join('') + '</div>';
    html += '<p class="hint" style="margin-top:12px">點會員登錄繳費。紀錄存在試算表的「會費」工作表，也可以直接在那裡修改。</p>';
    return html + '</main>';
  }
  function duesRows(d) {
    var q = S.duesQuery.trim().toLowerCase(), f = S.duesFilter;
    var list = d.members.filter(function (m) {
      if (f === 'unpaid' && (m.paid || !m.required)) return false;
      if (f === 'paid' && !m.paid) return false;
      return !q || (m.name + m.role + m.title + (m.cls || '')).toLowerCase().indexOf(q) >= 0;
    }).sort(function (a, b) { return (!!a.paid - !!b.paid) || byLevelThenName(a, b); });
    if (!list.length) return empty(f === 'unpaid' ? '大家都繳了' : '沒有符合的會員', '');
    return '<div class="rows">' + list.map(function (m) {
      return '<button type="button" class="mrow" data-act="duesEdit" data-id="' + esc(m.id) + '" data-year="' + d.year + '">' +
        '<div class="mrow-main"><b>' + esc(m.name) + '</b><span class="dues-sub">' + esc([m.cls ? m.cls + (m.how && m.how !== 'set' ? '（' + (m.howLabel || '推定') + '）' : '') : '', m.role !== m.cls ? m.role : '', m.title !== m.cls ? extraTitle(m.title, m.role) : ''].filter(Boolean).join('　')) + '</span></div>' +
        '<div class="mrow-side">' + (m.paid ? '<span class="pill is-ok">已繳</span><span class="bound">' + esc(fmtMD(m.paid.paidAt)) + (m.paid.amount ? ' ' + money(m.paid.amount) : '') + '</span>'
          : (m.required ? '<span class="pill is-alert">未繳</span>' : '<span class="pill is-muted">免繳</span>') + (m.amount ? '<span class="bound">' + money(m.amount) + '</span>' : '')) + '</div></button>';
    }).join('') + '</div>';
  }
  /** 登錄繳費時要不要傳收據：第一次登錄預設傳；已登錄的要重傳才勾 */
  function receiptOption(m, p) {
    if (S.backendOld || !S.pushReady) return '';
    if (!m.bound) return '<p class="hint">' + esc(m.name) + ' 還沒綁定 LINE，不能傳送電子收據。登錄後可以打開收據截圖給他。</p>';
    var sent = p && p.receipt && p.receipt.sentAt;
    return '<label class="check"><input type="checkbox" name="receipt"' + (p ? '' : ' checked') + '><span>' + (sent ? '重新傳送' : '傳送') + '電子收據給 ' + esc(m.name) +
      '<small>' + (sent ? '上次傳送：' + esc(fmtDate(p.receipt.sentAt)) + '。' : '') + '用 LINE 傳給本人，用掉 1 則訊息額度</small></span></label>';
  }
  /** 25100 → 貳萬伍仟壹佰 */
  function cnMoney(n) {
    var D = '零壹貳參肆伍陸柒捌玖', U = ['', '拾', '佰', '仟'];
    n = Math.round(Number(n) || 0);
    if (!n) return '零';
    var part = function (x) {
      var out = '', zero = false;
      for (var i = 3; i >= 0; i--) {
        var d = Math.floor(x / Math.pow(10, i)) % 10;
        if (d) { out += (zero && out ? '零' : '') + D.charAt(d) + U[i]; zero = false; } else zero = true;
      }
      return out;
    };
    var hi = Math.floor(n / 10000), lo = n % 10000;
    return (hi ? part(hi) + '萬' : '') + (lo ? (hi && lo < 1000 ? '零' : '') + part(lo) : '');
  }
  function receiptPaper(x) {
    var t = tp(x.paidAt);
    var items = x.items.length ? x.items : [{ name: x.roc + ' 年度會費', amount: x.total || x.amount }];
    return '<article class="receipt"><header>' + logo('receipt-logo') + '<div><p>' + esc(CFG.ORG_NAME || '') + '</p><h2>電子收據</h2></div></header>' +
      '<dl class="receipt-meta"><div><dt>收據編號</dt><dd>' + esc(x.no || '—') + '</dd></div><div><dt>繳費日期</dt><dd>民國 ' + (t.y - 1911) + ' 年 ' + t.m + ' 月 ' + t.d + ' 日</dd></div>' +
      (x.method ? '<div><dt>繳費方式</dt><dd>' + esc(x.method) + '</dd></div>' : '') + '</dl>' +
      '<p class="receipt-to">茲收到　<b>' + esc(x.name) + '</b>　' + x.roc + ' 年度會費' + (x.cls ? '（' + esc(x.cls) + '）' : '') + '</p>' +
      '<table><thead><tr><th>項目</th><th>金額</th></tr></thead><tbody>' + items.map(function (i) { return '<tr><td>' + esc(i.name) + '</td><td>' + Number(i.amount).toLocaleString('en-US') + '</td></tr>'; }).join('') + '</tbody>' +
      '<tfoot>' + (x.total && x.total !== x.amount ? '<tr class="due"><td>應收合計</td><td>' + x.total.toLocaleString('en-US') + '</td></tr>' : '') +
      '<tr class="sum"><td>實收總金額</td><td>' + money(x.amount) + '</td></tr></tfoot></table>' +
      '<p class="receipt-cn">新臺幣 ' + cnMoney(x.amount) + ' 元整</p>' +
      '<footer><span>經手人　' + esc(x.by || '—') + '</span><span class="receipt-stamp" aria-label="已收訖">已收訖</span></footer></article>';
  }
  /** 收據頁：receipt/2027 是自己的；receipt/2027/M001 是財務長看會員的 */
  function viewReceipt(r) {
    var year = Number(r.a) || 0, x = null, mine = !r.b;
    if (mine) x = ((S.me && S.me.receipts) || []).filter(function (y) { return y.year === year; })[0];
    else {
      if (!perm('duesManage')) return forbidden();
      var d = ensure('dues:' + year, function () { return Api.call('dues', { year: year }); });
      if (!d) return topbar({ back: 'admin/dues', title: '電子收據' }) + '<main class="view">' + skeleton(4) + '</main>';
      if (d.__error) return topbar({ back: 'admin/dues', title: '電子收據' }) + '<main class="view">' + errorBlock(d.__error) + '</main>';
      var m = d.members.filter(function (y) { return y.id === r.b; })[0];
      x = m && m.paid && m.paid.receipt;
    }
    var html = topbar({ back: mine ? 'me' : 'admin/dues', title: '電子收據' }) + '<main class="view">';
    if (!x) return html + empty('找不到這張收據', mine ? '繳費紀錄可能已經更正，請洽財務長。' : '這位會員沒有登錄金額的繳費紀錄。') + '</main>';
    return html + receiptPaper(x) + '<p class="hint receipt-hint">可以直接截圖保存。' + (mine ? '內容有誤請洽財務長。' : '') + '</p></main>';
  }
  function duesSheet(m, year) {
    var p = m.paid;
    var today = tp(new Date().toISOString());
    var dateVal = p ? (function (t) { return t.y + '-' + pad(t.m) + '-' + pad(t.d); })(tp(p.paidAt)) : today.y + '-' + pad(today.m) + '-' + pad(today.d);
    var method = p ? p.method : '轉帳';
    return '<h2 class="sheet-title">' + esc(m.name) + '<small>' + (year - 1911) + ' 年度會費　' + esc(m.cls || m.role) + (m.cls && m.how && m.how !== 'set' ? '（' + esc(m.howLabel || '推定') + '）' : '') + '</small></h2>' +
      (m.items && m.items.length ? '<details class="dues-sheet-items"><summary>收費明細' + (m.amount ? '　合計 ' + money(m.amount) : '') + '</summary>' + duesItemsHtml(m.items, m.amount, '') + '</details>' : (m.amount ? '<p class="hint">應繳 ' + money(m.amount) + '</p>' : '')) +
      (p ? '<div class="banner is-ok" style="margin:0 0 14px">已登錄：' + esc(fmtDate(p.paidAt)) + (p.amount ? '　' + money(p.amount) : '') + (p.recordedBy ? '　由 ' + esc(p.recordedBy) + ' 登錄' : '') + '</div>' : '') +
      '<form class="form" data-form="dues" novalidate><input type="hidden" name="memberId" value="' + esc(m.id) + '"><input type="hidden" name="year" value="' + year + '">' +
      '<div class="field-row">' + field('金額', '<input id="du-amt" name="amount" type="number" min="0" inputmode="numeric" value="' + esc(p && p.amount !== null ? p.amount : (m.amount || '')) + '">', '', 'du-amt') +
      field('繳費日期', '<input id="du-date" name="paidAt" type="date" value="' + dateVal + '">', '', 'du-date') + '</div>' +
      field('方式', '<select id="du-method" name="method">' + ['轉帳', '現金', '其他'].map(function (x) {
        return '<option' + (x === method ? ' selected' : '') + '>' + x + '</option>';
      }).join('') + '</select>', '', 'du-method') +
      field('備註（選填，不會印在收據上）', '<input id="du-note" name="note" maxlength="100" value="' + esc(p ? p.note : '') + '" placeholder="例如：轉帳末五碼 12345">', '', 'du-note') +
      receiptOption(m, p) +
      '<div class="form-actions"><button type="submit" class="btn btn-primary btn-block">' + (p ? '更新繳費紀錄' : '登錄為已繳') + '</button></div>' +
      (p && p.receipt ? '<button type="button" class="btn btn-ghost btn-block" data-act="receiptOpen" data-id="' + esc(m.id) + '" data-year="' + year + '">' + icon('doc') + '看電子收據</button>' : '') +
      (p ? '<button type="button" class="btn btn-ghost is-danger btn-block" data-act="duesUnpay" data-id="' + esc(m.id) + '" data-year="' + year + '">改回未繳</button>' : '') + '</form>';
  }

  /* ═════════════ 行事曆訂閱 ═════════════ */

  function calSubSheet(f) {
    return '<h2 class="sheet-title">訂閱活動行事曆<small>訂閱一次，之後新活動、改期、取消都會自動同步</small></h2>' +
      '<div class="menu">' +
      '<button type="button" class="menu-item" data-act="openScheme" data-url="' + esc(f.webcal) + '">' + icon('calplus') + '<div><b>iPhone／iPad 行事曆</b><span>按下後選「訂閱」</span></div>' + icon('next', 'chev') + '</button>' +
      '<button type="button" class="menu-item" data-act="openUrl" data-url="' + esc(f.google) + '">' + icon('calendar') + '<div><b>Google 日曆</b><span>請用電腦開啟這個連結加入，手機會自動同步</span></div>' + icon('next', 'chev') + '</button>' +
      '<button type="button" class="menu-item" data-act="copyText" data-text="' + esc(f.url) + '">' + icon('copy') + '<div><b>複製訂閱網址</b><span>貼到行事曆的「以網址新增／加入已訂閱的行事曆」</span></div>' + icon('next', 'chev') + '</button>' +
      '</div>' +
      '<details class="howto"><summary>iPhone 按了沒反應？</summary><ol><li>先按「複製訂閱網址」</li><li>打開「設定 → 行事曆 → 帳號 → 加入帳號 → 其他」</li><li>選「加入已訂閱的行事曆」，貼上網址</li></ol></details>' +
      '<p class="hint">行事曆 App 每隔幾小時才會更新一次，剛改的活動可能要等一下。這個網址只給你自己用，裡面看得到你的報名狀態；不小心分享出去可以' +
      '<button type="button" class="linkbtn is-danger" data-act="resetCal">重設網址</button>，舊的就會失效。</p>';
  }

  /* ═════════════ 認識我們（招募） ═════════════ */

  var DEFAULT_INTRO = '我們是國際青年商會（JCI）在台中龍井的分會，由 40 歲以下的青年組成。透過公益服務、自我成長訓練與國際交流，一起成為更好的領導者，也認識各行各業的好朋友。歡迎先來參加公開活動，認識我們！';

  function viewJoin() {
    var me = S.me;
    var pub = S.events.filter(function (e) { return e.audienceLevel === 0 && e.status === '發布' && !isPast(e); }).slice(0, 4);
    var html = topbar({ back: 'home', title: '認識我們' }) + '<main class="view view-join">';
    html += '<section class="join-hero">' + logo('join-logo') + '<h1>' + esc(CFG.ORG_NAME || '') + '</h1><p>' + esc(CFG.ORG_INTRO || DEFAULT_INTRO) + '</p></section>';
    html += '<ul class="join-points">' + [['users', '各行各業的朋友'], ['flag', '公益服務'], ['chart', '領導力訓練'], ['share', '國際交流']].map(function (x) {
      return '<li>' + icon(x[0]) + '<span>' + x[1] + '</span></li>';
    }).join('') + '</ul>';
    html += '<section class="block"><div class="block-head"><h2>近期公開活動</h2><a href="#/events" data-tab="events">全部活動</a></div>' +
      (pub.length ? '<div class="rows">' + pub.map(eventRow).join('') + '</div>' : '<p class="muted">近期沒有公開活動，可以先留下聯絡方式，有活動時我們會通知你。</p>') + '</section>';
    if (me.member) {
      html += '<section class="block card"><h2>你已經是會員了</h2><p class="muted">歡迎把這一頁分享給想認識我們的朋友。</p>' +
        '<button type="button" class="btn btn-ghost btn-block" data-act="poster">' + icon('qr') + '開啟招募海報（可列印）</button></section>';
    } else if (me.pendingRequest) {
      html += '<section class="block card"><h2>已收到你的資料</h2><p class="muted">我們會盡快和你聯絡，謝謝你！</p></section>';
    } else {
      html += '<section class="block card" id="join-form"><h2>想進一步認識？</h2><p class="muted">留下姓名與手機，秘書處會和你聯絡，邀請你參加活動。已經是會員的人填入會資料，會直接完成綁定。</p>' +
        '<form class="form" data-form="joinRequest" novalidate>' +
        field('姓名', '<input id="j-name" name="name" autocomplete="name" required>', '', 'j-name') +
        field('手機', '<input id="j-phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" required placeholder="0912345678">', '', 'j-phone') +
        field('想說的話（選填）', '<textarea id="j-note" name="note" rows="2" maxlength="200" placeholder="例如：朋友介紹、想參加淨灘"></textarea>', '', 'j-note') +
        '<button type="submit" class="btn btn-primary btn-block">送出</button></form></section>';
      if (S.friend === false && (Api.addFriendUrl() || S.demo)) {
        html += '<button type="button" class="btn btn-line btn-block" data-act="addFriend" style="height:48px">' + icon('chat') + '加入官方帳號，收到活動消息</button>';
      }
    }
    return html + '</main>';
  }

  /* ═════════════ 出席報表 ═════════════ */

  function attEventsTab(d) {
    if (!d.events.length) return empty('這一年還沒有已舉行的活動', '');
    var out = '', month = '';
    d.events.slice().reverse().forEach(function (e) {
      var t = tp(e.start);
      var m = t.y + ' 年 ' + t.m + ' 月';
      if (m !== month) { out += (month ? '</div>' : '') + '<h3 class="month">' + m + '</h3><div class="rows">'; month = m; }
      var pct = e.registered ? Math.round(e.attended / e.registered * 100) : 0;
      out += '<a class="erow att-ev" href="#/event/' + encodeURIComponent(e.id) + '" data-nav><div class="erow-date' + weekendCls(t) + '"><span class="erow-m">' + t.m + '月</span><b>' + t.d +
        '</b><span class="erow-w">週' + WD[t.w] + '</span></div><div class="erow-body">' + catTag(e.category) + (e.meeting ? '<span class="tag tag-meet">計入例會</span>' : '') +
        '<div class="erow-title">' + esc(e.title) + '</div><div class="erow-meta">報到 <b>' + e.attended + '</b> 人／報名 ' + e.registered + ' 人</div>' +
        (e.registered ? '<span class="capbar"><i style="width:' + pct + '%"></i></span>' : '') + '</div></a>';
    });
    return out + '</div>';
  }
  function attPerfectTab(d) {
    if (!d.meetingTotal) return empty('這一年還沒有舉行例會', '');
    var full = d.members.filter(function (m) { return m.meetingAttended >= d.meetingTotal; }).sort(byName);
    var ranked = d.members.filter(function (m) { return m.meetingAttended > 0; }).slice().sort(function (a, b) {
      return (b.meetingAttended - a.meetingAttended) || (b.otherAttended - a.otherAttended) || byName(a, b);
    }).slice(0, 10);
    return '<section class="block"><h3 class="month">例會全勤<small>' + full.length + ' 位（共 ' + d.meetingTotal + ' 場）</small></h3>' +
      (full.length ? '<div class="names award">' + full.map(function (m) { return '<span>' + icon('award') + esc(m.name) + '</span>'; }).join('') + '</div>' : '<p class="muted">目前沒有人全勤。</p>') +
      '</section><section class="block"><h3 class="month">例會出席排行</h3><ol class="rank">' + ranked.map(function (m) {
        return '<li><b>' + esc(m.name) + '</b><span>' + esc(m.role) + '</span><em>' + m.meetingAttended + '／' + d.meetingTotal + '</em></li>';
      }).join('') + '</ol></section>';
  }

  /* ═════════════ 主要 render ═════════════ */

  var VIEWS = {
    home: viewHome, events: viewEvents, event: viewEvent, 'event-edit': viewEventEdit,
    news: function (r) { return r.a ? viewNewsItem(r) : viewNews(); },
    'news-edit': viewNewsEdit, directory: viewDirectory, me: viewMe, receipt: viewReceipt, checkin: viewCheckin,
    docs: viewDocs, 'doc-edit': viewDocEdit,
    meetings: viewMeetings, meeting: viewMeeting, 'meeting-edit': viewMeetingEdit,
    polls: viewPolls, poll: viewPoll, 'poll-edit': viewPollEdit, officers: viewOfficers, join: viewJoin,
    admin: function (r) {
      if (r.a === 'push') return viewPush();
      if (r.a === 'members') return viewMembers();
      if (r.a === 'spouses') return viewSpouses();
      if (r.a === 'requests') return viewRequests();
      if (r.a === 'attendance') return viewAttendance();
      if (r.a === 'prospects') return viewProspects();
      if (r.a === 'handover') return viewHandover();
      if (r.a === 'dues') return viewDues();
      if (r.a === 'audit') return viewAudit();
      if (r.a === 'net') return viewNet();
      return viewMe();
    }
  };

  function render() {
    if (!S.ready) return;
    var r = route();
    var fn = VIEWS[r.name] || viewHome;
    var html;
    try {
      html = fn(r);
    } catch (e) {
      console.error(e);
      html = topbar({ back: 'home', title: '' }) + '<main class="view">' + errorBlock(e) + '</main>';
    }
    var focusSel = null;
    var ae = document.activeElement;
    if (ae && ae.matches && ae.matches('input[data-filter]')) focusSel = 'input[data-filter="' + ae.getAttribute('data-filter') + '"]';
    $app.innerHTML = demoBar() + versionBar() + html;
    var isRoot = !!ROOTS[r.name] && !(r.name === 'news' && r.a);
    renderTabbar(r, isRoot);
    document.body.classList.toggle('has-tabbar', isRoot);
    document.body.classList.toggle('has-actionbar', !!$app.querySelector('.actionbar'));
    if (r.path !== lastPath) {
      window.scrollTo(0, 0);
      lastPath = r.path;
      var tgt = $app.querySelector('[data-scroll-into-view]');
      if (tgt) setTimeout(function () { try { tgt.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (e) { tgt.scrollIntoView(); } }, 60);
    }
    if (focusSel) {
      var el = $app.querySelector(focusSel);
      if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    }
    var pf = $app.querySelector('form[data-form="push"]');
    if (pf) { readPushForm(pf); refreshPushPreview(); }
    var hf = $app.querySelector('form[data-form="handover"]');
    if (hf) hoSummary(hf);
  }

  function renderTabbar(r, isRoot) {
    var tabs = [['home', '首頁', 'home'], ['events', '活動', 'calendar'], ['news', '消息', 'news']];
    if (perm('directory')) tabs.push(['directory', '通訊錄', 'book']);
    tabs.push(['me', '我的', 'user']);
    $tabbar.hidden = !isRoot;
    $tabbar.innerHTML = tabs.map(function (t) {
      var badge = t[0] === 'me' && S.pendingCount ? '<i class="badge" aria-label="' + S.pendingCount + ' 筆待審核">' + S.pendingCount + '</i>' : '';
      return '<a class="tab" href="#/' + t[0] + '" data-tab="' + t[0] + '"' + (r.name === t[0] ? ' aria-current="page"' : '') + '>' + icon(t[2]) + '<span>' + t[1] + '</span>' + badge + '</a>';
    }).join('');
  }

  /* ═════════════ 對話框、提示 ═════════════ */

  var toastTimer = null;
  function toast(msg, kind) {
    $toast.textContent = msg;
    $toast.className = 'toast show' + (kind ? ' is-' + kind : '');
    $toast.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { $toast.className = 'toast'; }, kind === 'error' ? 4200 : 2600);
  }
  function fail(e) {
    toast(e && e.message ? e.message : '發生錯誤，請再試一次', 'error');
  }

  var sheetResolve = null;
  var sheetReturnFocus = null;
  var sheetCloseTimer = null;
  function openSheet(html, label) {
    clearTimeout(sheetCloseTimer);      // 剛關掉一個又馬上開另一個：別讓前一個的收尾把新的清掉
    if ($layer.hidden || !sheetReturnFocus) sheetReturnFocus = document.activeElement;   // 換內容時保留最初的焦點來源
    $layer.innerHTML = '<div class="scrim" data-act="closeSheet"></div><div class="sheet" role="dialog" aria-modal="true" aria-label="' + esc(label || '') + '">' +
      '<button type="button" class="iconbtn sheet-close" data-act="closeSheet" aria-label="關閉">' + icon('close') + '</button>' + html + '</div>';
    $layer.hidden = false;
    document.body.classList.add('sheet-open');
    requestAnimationFrame(function () {
      $layer.classList.add('open');
      var f = $layer.querySelector('input:not([type=hidden]),select,textarea,button[type=submit]');
      if (f && f.tagName !== 'BUTTON') f.focus(); else $layer.querySelector('.sheet').focus();
    });
  }
  function closeSheet(result) {
    if (!$layer.classList.contains('open') && $layer.hidden) return;
    $layer.classList.remove('open');
    document.body.classList.remove('sheet-open');
    clearTimeout(sheetCloseTimer);
    sheetCloseTimer = setTimeout(function () { $layer.hidden = true; $layer.innerHTML = ''; }, 220);
    if (sheetResolve) { var r = sheetResolve; sheetResolve = null; r(result || null); }
    if (sheetReturnFocus && sheetReturnFocus.focus) try { sheetReturnFocus.focus(); } catch (e) { /* ignore */ }
  }
  /** 確認對話框：回傳 Promise<FormData|null> */
  function confirmSheet(o) {
    return new Promise(function (resolve) {
      openSheet('<h2 class="sheet-title">' + esc(o.title) + '</h2>' + (o.body ? '<p class="sheet-text">' + o.body + '</p>' : '') +
        '<form class="form" data-form="__confirm" novalidate>' + (o.extra || '') +
        '<div class="form-actions two"><button type="button" class="btn btn-ghost" data-act="closeSheet">' + esc(o.cancel || '返回') + '</button>' +
        '<button type="submit" class="btn ' + (o.danger ? 'btn-danger' : 'btn-primary') + '">' + esc(o.ok) + '</button></div></form>', o.title);
      sheetResolve = resolve;
    });
  }

  function busy(btn, promise) {
    if (btn) { btn.disabled = true; btn.setAttribute('aria-busy', 'true'); }
    return promise.then(function (v) {
      if (btn) { btn.disabled = false; btn.removeAttribute('aria-busy'); }
      return v;
    }, function (e) {
      if (btn) { btn.disabled = false; btn.removeAttribute('aria-busy'); }
      throw e;
    });
  }

  function copyText(text) {
    var done = function () { toast('已複製'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text); done(); });
    }
    fallbackCopy(text);
    done();
    return Promise.resolve();
  }
  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e) { /* ignore */ }
    document.body.removeChild(ta);
  }

  /** 儲存結果提示：通知被略過時，後端訊息已包含「活動已儲存」之類的前綴 */
  function saveToast(prefix, push) {
    if (push && push.skipped) return toast(push.message, /沒有送出/.test(push.message) ? 'error' : '');
    toast(prefix + (push ? '，已通知 ' + push.sent + ' 人' : ''));
  }

  /** 條文要捲到最底才能勾選；內容本來就放得下時直接開放 */
  function armTermsGate() {
    var box = document.getElementById('terms'), hint = document.getElementById('terms-hint');
    var cbs = document.querySelectorAll('.consent-cb'), sb = document.querySelector('form[data-form="phoneConsent"] button[type=submit]');
    if (!box || !cbs.length) return;
    function unlock() {
      Array.prototype.forEach.call(cbs, function (cb) {
        if (!cb.getAttribute('data-locked')) cb.disabled = false;
        cb.closest('.check').classList.remove('is-gated');
      });
      if (sb) sb.disabled = false;
      if (hint) hint.textContent = '已讀完說明，勾選即表示同意。';
      box.removeEventListener('scroll', check);
    }
    function check() {
      if (box.scrollTop + box.clientHeight >= box.scrollHeight - 6) unlock();
    }
    box.addEventListener('scroll', check);
    check();
  }

  function gcalStamp(iso) {
    return new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  }
  function googleCalUrl(ev) {
    var end = ev.end || new Date(Date.parse(ev.start) + 7200000).toISOString();
    var details = (ev.description ? ev.description + '\n\n' : '') + '報名與詳情：' + Api.liffUrl('event/' + ev.id);
    return 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=' + encodeURIComponent(ev.title) +
      '&dates=' + gcalStamp(ev.start) + '/' + gcalStamp(end) + '&details=' + encodeURIComponent(details) +
      (ev.location ? '&location=' + encodeURIComponent(ev.location) : '') + '&ctz=Asia/Taipei';
  }
  function qrSvg(text) {
    try {
      var qr = window.qrcode(0, 'M');
      qr.addData(text);
      qr.make();
      return qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
    } catch (e) {
      return '<p class="muted">無法產生 QR code</p>';
    }
  }
  function qrSheet(ev, q) {
    var when = q.open ? '<span class="pill is-ok">報到進行中</span>' : '<span class="pill is-muted">報到時間：' + fmtDT(q.from) + ' 起</span>';
    return '<div class="qr-head"><span class="qr-label">' + icon('qr') + '活動報到</span><h2 class="qr-title">' + esc(ev ? ev.title : '') + '</h2>' +
      (ev && ev.start ? '<p class="qr-when">' + esc(fmtWhen(ev.start, ev.end)) + (ev.location ? '<br>' + esc(ev.location) : '') + '</p>' : '') + '</div>' +
      '<div class="qr-box">' + qrSvg(q.url) + '</div>' +
      '<p class="qr-code">報到碼 <b>' + esc(q.code) + '</b></p><p class="sheet-text" style="text-align:center">' + when + '</p>' +
      '<p class="hint">把這個畫面投影或列印在報到桌，會員用 LINE 掃描（LINE 首頁右上角的掃描）就能自己報到。報到時間為活動開始前 2 小時到結束後 3 小時。</p>' +
      '<div class="form-actions two"><button type="button" class="btn btn-ghost" data-act="copyText" data-text="' + esc(q.url) + '">' + icon('copy') + '複製連結</button>' +
      '<button type="button" class="btn btn-ghost" data-act="checkinQr" data-id="' + esc(ev ? ev.id : '') + '" data-renew="1">' + icon('refresh') + '換一組報到碼</button></div>' +
      '<p class="hint">換報到碼後，舊的 QR code 就失效，適合用在有人把連結外流的時候。</p>';
  }
  /* ── 代為報名（秘書長幫會員或非會員報名、請假、取消） ── */
  function canProxy(ev) {
    return perm('regProxy') && ev.status === '發布' && !isPast(ev);
  }
  /** 這位會員在這場活動目前的回覆：{ regId, status, count, note, proxyBy, name, guest } 或 null */
  function proxyCurrent(d, memberId, regId) {
    var hit = null;
    ((d && d.registrations) || []).forEach(function (r) {
      if ((regId && r.regId === regId) || (!regId && memberId && r.memberId === memberId)) hit = Object.assign({ status: '報名' }, r);
    });
    ((d && d.leaves) || []).forEach(function (r) {
      if ((regId && r.regId === regId) || (!regId && memberId && r.memberId === memberId)) hit = Object.assign({ status: '請假', count: 1, guest: false }, r);
    });
    return hit;
  }
  /** 看得到這場活動的會員（從通訊錄名單過濾），存在 S.proxyCands */
  function proxyCandidates(d) {
    var listP = S.cache.directory && !S.cache.directory.__error ? Promise.resolve(S.cache.directory)
      : Api.call('directory').then(function (l) { S.cache.directory = l; return l; });
    return listP.then(function (list) {
      var min = d && d.audienceLevel ? d.audienceLevel : 1;
      S.proxyCands = list.filter(function (m) { return m.level > 0 && m.level >= min; }).slice().sort(byLevelThenName);
      return S.proxyCands;
    });
  }
  function proxyStateText(cur) {
    if (!cur) return '';
    return cur.status === '請假' ? '已請假' : '已報名 ' + cur.count + ' 人';
  }
  function proxyRows(cands, q) {
    q = (q || '').trim().toLowerCase();
    var d = S.cache['event:' + S.proxyEvent];
    var list = cands.filter(function (m) { return !q || (m.name + m.role + (m.title || '') + (m.company || '')).toLowerCase().indexOf(q) >= 0; }).slice(0, 60);
    if (!list.length) return '<p class="muted" style="padding:14px">沒有符合的會員</p>';
    return list.map(function (m) {
      var cur = proxyCurrent(d, m.id);
      return '<button type="button" class="menu-item" data-act="proxyPick" data-event="' + esc(S.proxyEvent) + '" data-id="' + esc(m.id) + '"><span class="avatar avatar-txt">' + esc(m.name.charAt(0)) + '</span>' +
        '<div><b>' + esc(m.name) + '</b><span>' + esc(m.role + (extraTitle(m.title, m.role) ? '　' + m.title : '')) + '</span></div>' +
        (cur ? '<span class="pill ' + (cur.status === '請假' ? 'is-muted' : 'is-ok') + '">' + esc(proxyStateText(cur)) + '</span>' : icon('plus', 'chev')) + '</button>';
    }).join('');
  }
  function openProxyForm(evId, t) {
    var d = S.cache['event:' + evId];
    var ev = d && !d.__error ? d : findEvent(evId);
    if (!ev) return;
    var cur = t.guestNew ? null : proxyCurrent(d, t.memberId, t.regId);
    var guest = !!t.guestNew || !!(cur && cur.guest);
    var mem = !guest && (S.proxyCands || []).filter(function (m) { return m.id === (t.memberId || (cur && cur.memberId)); })[0];
    var unrep = ((d && d.unreplied) || []).filter(function (u) { return u.id === t.memberId; })[0];
    var name = (cur && cur.name) || (mem && mem.name) || (unrep && unrep.name) || '';
    var roleText = mem ? mem.role + (extraTitle(mem.title, mem.role) ? '　' + mem.title : '') : unrep ? unrep.role : guest ? '非會員' : '';
    var started = Date.parse(ev.start) <= Date.now();
    var canAttend = !started, canLeave = !guest;
    var mode = cur && cur.status === '請假' ? 'leave' : canAttend ? 'attend' : 'leave';
    if (!canLeave) mode = 'attend';
    var count = cur && cur.status !== '請假' ? cur.count : 1;
    var who = t.guestNew
      ? field('姓名', '<input id="x-name" name="gname" required maxlength="30" autocomplete="off">', '', 'x-name') +
        field('手機', '<input id="x-phone" name="gphone" type="tel" inputmode="tel" required placeholder="0912345678" autocomplete="off">', '主辦單位聯絡用，不會公開', 'x-phone')
      : '<div class="proxy-who"><span class="avatar avatar-txt">' + esc(name.charAt(0)) + '</span><div><b>' + esc(name) + '</b><span>' + esc(roleText) + '</span></div>' +
        (cur ? '<span class="pill ' + (cur.status === '請假' ? 'is-muted' : 'is-ok') + '">' + esc(proxyStateText(cur)) + '</span>' : '<span class="pill">未回覆</span>') + '</div>';
    var seg = canAttend && canLeave ? '<div class="seg seg-reply" role="radiogroup" aria-label="回覆">' +
      '<label><input type="radio" name="reply" value="出席"' + (mode === 'attend' ? ' checked' : '') + '><span>' + icon('check') + '出席</span></label>' +
      '<label><input type="radio" name="reply" value="請假"' + (mode === 'leave' ? ' checked' : '') + '><span>' + icon('leave') + '請假</span></label></div>'
      : '<input type="hidden" name="reply" value="' + (mode === 'leave' ? '請假' : '出席') + '">';
    var left = ev.capacity > 0 ? ev.capacity - ev.regCount + (cur && cur.status !== '請假' ? cur.count : 0) : null;
    var notes = [];
    if (canAttend && ev.deadline && Date.parse(ev.deadline) < Date.now()) notes.push('已過報名截止時間，仍可代為報名。');
    if (canAttend && left !== null) notes.push('名額還剩 ' + Math.max(0, left) + ' 位。');
    if (started) notes.push('活動已開始，只能幫忙請假；到場的人請用「現場加入」。');
    var attendFields = '<div data-reply="出席"' + (mode !== 'attend' ? ' hidden' : '') + '>' +
      '<div class="field"><label for="x-count">人數（含本人）</label><div class="stepper">' +
      '<button type="button" class="iconbtn" data-act="step" data-d="-1" aria-label="減少">' + icon('minus') + '</button>' +
      '<input id="x-count" name="count" type="number" min="1" max="10" inputmode="numeric" value="' + count + '">' +
      '<button type="button" class="iconbtn" data-act="step" data-d="1" aria-label="增加">' + icon('plus') + '</button></div></div>' +
      field('備註', '<textarea id="x-note" name="note" rows="2" maxlength="200" placeholder="例如：吃素、攜伴姓名、電話報名">' + esc(cur && cur.status !== '請假' ? cur.note || '' : '') + '</textarea>', '', 'x-note') + '</div>';
    var leaveFields = canLeave ? '<div data-reply="請假"' + (mode !== 'leave' ? ' hidden' : '') + '>' +
      field('請假原因（選填）', '<textarea id="x-reason" name="reason" rows="2" maxlength="200" placeholder="例如：出差、家裡有事">' + esc(cur && cur.status === '請假' ? cur.note || '' : '') + '</textarea>', '', 'x-reason') + '</div>' : '';
    var notify = canPush() && !guest ? '<label class="check"><input type="checkbox" name="notify"><span>用 LINE 通知本人<small>對方有綁定 LINE 才收得到，用掉 1 則訊息額度</small></span></label>' : '';
    var submitText = mode === 'leave' ? '送出請假' : cur ? '更新報名' : '代為報名';
    openSheet('<h2 class="sheet-title">' + (cur ? '修改回覆' : '代為報名') + '<small>' + esc(ev.title) + '</small></h2>' +
      '<form class="form" data-form="proxy" novalidate><input type="hidden" name="eventId" value="' + esc(ev.id) + '">' +
      '<input type="hidden" name="memberId" value="' + esc(guest ? '' : (t.memberId || (cur && cur.memberId) || '')) + '">' +
      '<input type="hidden" name="regId" value="' + esc(cur ? cur.regId : '') + '">' +
      '<input type="hidden" name="who" value="' + esc(name) + '">' + who + seg +
      (notes.length ? '<p class="hint">' + notes.map(esc).join('<br>') + '</p>' : '') + attendFields + leaveFields + notify +
      '<div class="form-actions"><button type="submit" class="btn btn-primary btn-block" data-proxy-submit>' + submitText + '</button>' +
      (cur && !(cur.status !== '請假' && started) ? '<button type="button" class="btn btn-ghost is-danger btn-block" data-act="proxyCancel" data-event="' + esc(ev.id) + '" data-reg="' + esc(cur.regId) + '" data-name="' + esc(name) + '" data-leave="' + (cur.status === '請假' ? '1' : '') + '">' + (cur.status === '請假' ? '取消他的請假' : '取消他的報名') + '</button>' : '') +
      '</div></form>', '代為報名');
  }

  function walkinRows(cands, q) {
    q = (q || '').trim().toLowerCase();
    var list = cands.filter(function (m) { return !q || (m.name + m.role + m.company).toLowerCase().indexOf(q) >= 0; }).slice(0, 40);
    if (!list.length) return '<p class="muted" style="padding:14px">沒有符合的會員</p>';
    return list.map(function (m) {
      return '<button type="button" class="menu-item" data-act="walkinPick" data-id="' + esc(m.id) + '"><span class="avatar avatar-txt">' + esc(m.name.charAt(0)) + '</span><div><b>' + esc(m.name) + '</b><span>' + esc(m.role + (extraTitle(m.title, m.role) ? '　' + m.title : '')) + '</span></div>' + icon('plus', 'chev') + '</button>';
    }).join('');
  }

  /* ═════════════ 畫面：掃碼報到 ═════════════ */

  function viewCheckin(r) {
    var id = r.a, code = r.b;
    var detail = ensure('event:' + id, function () { return Api.call('event', { id: id }); });
    var html = topbar({ back: 'events', title: '活動報到' }) + '<main class="view view-checkin">';
    if (!detail) return html + skeleton(3) + '</main>';
    if (detail.__error) return html + errorBlock(detail.__error) + '</main>';
    var ev = detail;
    var done = S.checkinDone[id];
    html += '<div class="checkin-card">' + catTag(ev.category) + '<h1>' + esc(ev.title) + '</h1>' +
      '<p class="muted">' + esc(fmtWhen(ev.start, ev.end)) + (ev.location ? '　' + esc(ev.location) : '') + '</p>';
    var mr = ev.myReg;
    if ((mr && mr.attended) || (done && done.at)) {
      html += '<div class="checkin-ok">' + icon('checkcircle') + '<b>' + (done && done.already ? '你已經報到過了' : '報到完成') + '</b>' +
        '<span>' + esc(S.me.member ? S.me.member.name : S.me.lineName) + '　' + fmtDT((mr && mr.attended) || done.at).replace(/^.*?）/, '') + '</span></div>' +
        '<a class="btn btn-ghost btn-block" href="#/event/' + encodeURIComponent(ev.id) + '" data-nav>查看活動</a>';
    } else if (done && done.error) {
      html += '<div class="banner is-danger">' + esc(done.error) + '</div>' +
        '<button type="button" class="btn btn-primary btn-block" data-act="doCheckin" data-event="' + esc(id) + '" data-code="' + esc(code) + '">再試一次</button>';
    } else if (!S.me.member && !mr) {
      html += '<div class="banner is-muted">你還沒有綁定會員身分，也沒有報名這場活動。</div>' +
        (ev.regOpen ? '<a class="btn btn-primary btn-block" href="#/event/' + encodeURIComponent(ev.id) + '" data-nav>先去報名</a>' : '') +
        '<a class="btn btn-ghost btn-block" href="#/me" data-nav>綁定會員身分</a>';
    } else if (!ev.checkinOpen) {
      html += '<div class="banner is-muted">目前不在報到時間。報到開放：' + esc(fmtDT(ev.checkinFrom)) + ' 到 ' + esc(fmtDT(ev.checkinTo)) + '</div>';
    } else {
      html += '<p class="sheet-text">' + esc(S.me.member ? S.me.member.name : S.me.lineName) + (mr ? '，你已報名 ' + mr.count + ' 人' : mr === null && S.me.member ? '，你沒有事先報名，報到後會自動補登' : '') + '</p>' +
        '<button type="button" class="btn btn-primary btn-block btn-big" data-act="doCheckin" data-event="' + esc(id) + '" data-code="' + esc(code) + '">' + icon('scan') + '我到了，報到</button>';
    }
    return html + '</div></main>';
  }

  /** 分享到 LINE 聊天室用的 Flex 訊息 */
  function shareFlex(ev) {
    var rows = [['時間', fmtWhen(ev.start, ev.end)]];
    if (ev.location) rows.push(['地點', ev.location]);
    if (ev.fee) rows.push(['費用', ev.fee]);
    var bubble = {
      type: 'bubble',
      body: { type: 'box', layout: 'vertical', spacing: 'md', contents: [
        { type: 'text', text: CFG.ORG_NAME + '｜' + (ev.category || '活動'), size: 'xs', color: '#0567B1', weight: 'bold', wrap: true },
        { type: 'text', text: ev.title, size: 'lg', weight: 'bold', wrap: true, color: '#13243A' },
        { type: 'box', layout: 'vertical', spacing: 'sm', margin: 'md', contents: rows.map(function (r) {
          return { type: 'box', layout: 'baseline', spacing: 'md', contents: [
            { type: 'text', text: r[0], size: 'sm', color: '#8A94A3', flex: 2 },
            { type: 'text', text: r[1], size: 'sm', color: '#13243A', flex: 7, wrap: true }] };
        }) }] },
      footer: { type: 'box', layout: 'vertical', contents: [
        { type: 'button', style: 'primary', color: '#0567B1', height: 'sm', action: { type: 'uri', label: '查看與報名', uri: Api.liffUrl('event/' + ev.id) } }] }
    };
    if (ev.imageUrl) bubble.hero = { type: 'image', url: ev.imageUrl, size: 'full', aspectRatio: '20:13', aspectMode: 'cover' };
    return [{ type: 'flex', altText: '【活動】' + ev.title, contents: bubble }];
  }

  function findEvent(id) {
    var d = S.cache['event:' + id];
    return d && !d.__error ? d : S.events.filter(function (e) { return e.id === id; })[0];
  }

  /* ═════════════ 動作 ═════════════ */

  var ACTS = {
    back: function (el) { back(el.getAttribute('data-parent')); },
    closeSheet: function () { closeSheet(null); },
    refresh: function (el) {
      busy(el, reloadAll()).then(function () { toast('已更新'); }, fail);
    },
    retry: function () { S.cache = {}; reloadAll().catch(fail); },
    logout: function () { Api.logout(); },
    demoRole: function () {
      openSheet('<h2 class="sheet-title">切換示範身分</h2><p class="sheet-text">同一個畫面，不同角色看到的內容與功能不同。</p><div class="menu">' +
        Mock.roleNames().map(function (r) {
          return '<button type="button" class="menu-item" data-act="demoPick" data-v="' + esc(r) + '"><div><b>' + esc(r) + '</b><span>' +
            esc((S.roles.filter(function (x) { return x.role === r; })[0] || {}).desc || '') + '</span></div>' + (Mock.getRole() === r ? icon('check', 'chev') : '') + '</button>';
        }).join('') + '</div>', '切換示範身分');
    },
    demoPick: function (el) {
      Mock.setRole(el.getAttribute('data-v'));
      closeSheet();
      S.bindResult = null;
      S.push = null;
      reloadAll().then(function () { toast('目前身分：' + Mock.getRole()); }, fail);
    },
    demoReset: function () {
      Mock.reset();
      S.bindResult = null;
      reloadAll().then(function () { toast('示範資料已還原'); }, fail);
    },
    addFriend: function () {
      if (S.demo) {
        Mock.setFriend(true);
        S.friend = true;
        render();
        toast('示範：已加入好友');
        return;
      }
      Api.openExternal(Api.addFriendUrl());
    },
    evFilter: function (el) { S.evFilter = el.getAttribute('data-v'); render(); },
    newsCat: function (el) { S.newsCat = el.getAttribute('data-v'); render(); },
    memFilter: function (el) { S.memFilter = el.getAttribute('data-v'); render(); },
    dirIndustry: function (el) { S.dirIndustry = el.getAttribute('data-v'); render(); },
    attYear: function (el) { S.attYear = Number(el.getAttribute('data-v')); render(); },
    copyAtt: function (el) {
      var d = S.cache['att:' + el.getAttribute('data-year')];
      if (!d || !d.members) return;
      var lines = [d.year + ' 年出席統計（例會 ' + d.meetingTotal + ' 場、其他活動 ' + d.otherTotal + ' 場）', '姓名\t角色\t例會出席\t其他活動'];
      d.members.forEach(function (m) { lines.push(m.name + '\t' + m.role + '\t' + m.meetingAttended + '/' + d.meetingTotal + '\t' + m.otherAttended + '/' + d.otherTotal); });
      copyText(lines.join('\n'));
    },
    editMe: function () {
      var m = S.me.member;
      if (!m) return;
      var inds = S.industries || [];
      var known = inds.indexOf(m.industry) >= 0;
      var other = m.industry && !known;
      var sel = '<select id="u-industry" name="industrySel"><option value=""' + (!m.industry ? ' selected' : '') + '>未填</option>' +
        inds.map(function (i) { return '<option value="' + esc(i) + '"' + (i === m.industry ? ' selected' : '') + '>' + esc(i) + '</option>'; }).join('') +
        '<option value="__other"' + (other ? ' selected' : '') + '>其他（自行輸入）</option></select>' +
        '<input id="u-industry-other" name="industryOther" maxlength="30" value="' + esc(other ? m.industry : '') + '" placeholder="請輸入行業"' + (other ? '' : ' hidden') + ' style="margin-top:8px">';
      openSheet('<h2 class="sheet-title">編輯我的資料<small>姓名與手機如需修改請洽秘書處</small></h2>' +
        '<form class="form" data-form="updateMe" novalidate>' +
        field('公司／職業', '<input id="u-company" name="company" maxlength="60" value="' + esc(m.company) + '" autocomplete="organization">', '', 'u-company') +
        field('行業', sel, '會友在通訊錄可以依行業找到你', 'u-industry') +
        field('Email', '<input id="u-email" name="email" type="email" inputmode="email" maxlength="80" value="' + esc(m.email) + '" autocomplete="email">', '', 'u-email') +
        field('生日', '<input id="u-birthday" name="birthday" type="date" value="' + esc(m.birthday) + '" max="' + new Date().toISOString().slice(0, 10) + '">', '生日當天會收到祝福；首頁的「本月壽星」只顯示月日，不顯示年份', 'u-birthday') +
        '<div class="form-actions"><button type="submit" class="btn btn-primary btn-block">儲存</button></div></form>', '編輯我的資料');
    },
    editFamily: function () { openFamily(false); },
    phoneConsent: function () {
      var m = S.me.member;
      if (!m) return;
      var gated = !m.phoneConsent && !m.emailConsent; // 第一次同意要先讀完說明；之後調整不用重讀
      var cb = function (name, on, label, sub, disabled) {
        return '<label class="check' + (gated ? ' is-gated' : '') + '"><input type="checkbox" name="' + name + '" class="consent-cb"' + (on ? ' checked' : '') +
          (gated || disabled ? ' disabled' : '') + (disabled ? ' data-locked="1"' : '') + '><span>' + label + '<small>' + sub + '</small></span></label>';
      };
      openSheet('<h2 class="sheet-title">通訊錄顯示我的聯絡方式<small>' + (gated ? '請先讀完以下說明' : '勾選要讓會友看到的項目') + '</small></h2>' +
        '<div class="terms" id="terms" tabindex="0" aria-label="個人電話資訊使用說明">' +
        '<p class="terms-head">個人電話資訊使用說明（' + esc(PHONE_TERMS_VERSION) + ' 版）</p><ol>' +
        PHONE_TERMS.map(function (t) { return '<li><b>' + esc(t[0]) + '</b>' + esc(t[1]) + '</li>'; }).join('') +
        '</ol><p class="terms-end">— 以上說明到此結束 —</p></div>' +
        (gated ? '<p class="hint" id="terms-hint">請將說明捲動到最後，才能勾選。</p>' : '<p class="hint" id="terms-hint">勾選即表示同意上述說明。</p>') +
        '<form class="form" data-form="phoneConsent" novalidate>' +
        cb('phone', !!m.phoneConsent, '顯示我的手機', esc(m.phone), false) +
        cb('email', !!m.emailConsent, '顯示我的 Email', m.email ? esc(m.email) : '你還沒有填 Email，可以先在「我的資料 → 編輯」補上', !m.email) +
        '<div class="form-actions"><button type="submit" class="btn btn-primary btn-block"' + (gated ? ' disabled' : '') + '>儲存</button></div></form>', '通訊錄顯示設定');
      if (gated) setTimeout(armTermsGate, 50);
    },
    deleteDoc: function (el) {
      var id = el.getAttribute('data-id');
      var d = S.docs.filter(function (x) { return x.id === id; })[0];
      confirmSheet({ title: '刪除這份文件？', body: '「' + esc(d ? d.title : '') + '」會從文件庫移除，雲端硬碟上的檔案不受影響。', ok: '刪除', danger: true }).then(function (fd) {
        if (!fd) return;
        return Api.call('deleteDoc', { id: id }).then(function (res) {
          S.docs = res.docs || S.docs.filter(function (x) { return x.id !== id; });
          go('docs', true);
          toast('文件已刪除');
        });
      }).catch(fail);
    },
    mtParse: function (el) {
      var form = el.closest('form'), ta = document.getElementById('mt-paste');
      var text = ta ? ta.value : '';
      if (!text.trim()) { toast('先把議程或紀錄的文字貼進來', 'error'); if (ta) ta.focus(); return; }
      var p = parseMinutes(text);
      if (!p.title && !p.date && !p.motions.length && !p.agenda) { toast('看不出會議資料，請確認貼的是議程或紀錄的內容', 'error'); return; }
      mtApplyParsed(form, p);
      render();
      toast('已帶入 ' + p.motions.length + ' 個議案' + (p.agenda ? '、' + p.agenda.length + ' 項程序' : '') + (p.extraMeetings ? '；文件裡還有 ' + p.extraMeetings + ' 場會議沒帶入，請分開新增' : '') + '，請檢查後儲存');
    },
    mtMoAdd: function (el) {
      var d = readMeetingForm(el.closest('form'));
      d.motions.push(blankMotion());
      render();
      var last = document.querySelector('[data-mo="' + (d.motions.length - 1) + '"] [data-k="subject"]');
      if (last) { last.focus(); last.scrollIntoView({ block: 'center' }); }
    },
    mtMoMove: function (el) {
      var d = readMeetingForm(el.closest('form'));
      var i = Number(el.getAttribute('data-i')), j = i + Number(el.getAttribute('data-d'));
      if (j < 0 || j >= d.motions.length) return;
      var x = d.motions[i]; d.motions[i] = d.motions[j]; d.motions[j] = x;
      render();
      var card = document.querySelector('[data-mo="' + j + '"]');
      if (card) card.scrollIntoView({ block: 'center' });
    },
    mtMoDel: function (el) {
      var d = readMeetingForm(el.closest('form'));
      var i = Number(el.getAttribute('data-i'));
      var mo = d.motions[i];
      var doIt = function () { d.motions.splice(i, 1); if (!d.motions.length) d.motions.push(blankMotion()); render(); };
      if (mo && (mo.subject || mo.explain || mo.method || mo.resolution)) {
        confirmSheet({ title: '刪除這個議案？', body: esc(excerpt(mo.subject, 60)), ok: '刪除', danger: true }).then(function (fd) { if (fd) doIt(); });
      } else doIt();
    },
    mtAgAdd: function (el) {
      var d = readMeetingForm(el.closest('form'));
      if (d.agenda.length >= 40) { toast('程序最多 40 項', 'error'); return; }
      // 新的一項插在「散會」前面（散會通常是最後一項）
      var at = d.agenda.length && /散會/.test(d.agenda[d.agenda.length - 1].t) ? d.agenda.length - 1 : d.agenda.length;
      d.agenda.splice(at, 0, { t: '', c: '', k: '' });
      d.__agOpen = true;
      render();
      var inp = document.querySelector('[data-ag="' + at + '"] [data-k="t"]');
      if (inp) { inp.focus(); inp.scrollIntoView({ block: 'center' }); }
    },
    mtAgMove: function (el) {
      var d = readMeetingForm(el.closest('form'));
      var i = Number(el.getAttribute('data-i')), j = i + Number(el.getAttribute('data-d'));
      if (j < 0 || j >= d.agenda.length) return;
      var x = d.agenda[i]; d.agenda[i] = d.agenda[j]; d.agenda[j] = x;
      d.__agOpen = true;
      render();
      var row = document.querySelector('[data-ag="' + j + '"]');
      if (row) row.scrollIntoView({ block: 'center' });
    },
    mtAgDel: function (el) {
      var d = readMeetingForm(el.closest('form'));
      var i = Number(el.getAttribute('data-i')), a = d.agenda[i];
      var NAMES = { affairs: '會務報告的表格', motions: '討論事項的議案', extra: '臨時動議的議案' };
      var doIt = function () { d.agenda.splice(i, 1); d.__agOpen = true; render(); };
      if (a && (a.c || NAMES[a.k])) {
        confirmSheet({ title: '刪除「' + (a.t || '這一項') + '」？', body: NAMES[a.k] ? NAMES[a.k] + '原本印在這一項下面；刪掉後有內容的話會改印在文件最後。' : '這一項填的內容會一起刪除。', ok: '刪除', danger: true }).then(function (fd) { if (fd) doIt(); });
      } else doIt();
    },
    mtAgReset: function (el) {
      var d = readMeetingForm(el.closest('form'));
      confirmSheet({ title: '還原成固定程序？', body: '會換回「' + esc(d.type) + '」的固定程序，你在各項填的內容會清掉。', ok: '還原', danger: true }).then(function (fd) {
        if (!fd) return;
        d.agenda = mtTemplate(d.type);
        d.__agOpen = true;
        render();
      });
    },
    mtAfAdd: function (el) {
      var d = readMeetingForm(el.closest('form'));
      if (d.affairs.length >= 30) { toast('會務報告最多 30 列', 'error'); return; }
      d.affairs.push(blankAffair());
      render();
      var inp = document.querySelector('[data-af="' + (d.affairs.length - 1) + '"] [data-k="d"]');
      if (inp) { inp.focus(); inp.scrollIntoView({ block: 'center' }); }
    },
    mtAfMove: function (el) {
      var d = readMeetingForm(el.closest('form'));
      var i = Number(el.getAttribute('data-i')), j = i + Number(el.getAttribute('data-d'));
      if (j < 0 || j >= d.affairs.length) return;
      var x = d.affairs[i]; d.affairs[i] = d.affairs[j]; d.affairs[j] = x;
      render();
      var row = document.querySelector('[data-af="' + j + '"]');
      if (row) row.scrollIntoView({ block: 'center' });
    },
    mtAfDel: function (el) {
      var d = readMeetingForm(el.closest('form'));
      d.affairs.splice(Number(el.getAttribute('data-i')), 1);
      render();
    },
    mtAfImport: function (el) {
      var d = readMeetingForm(el.closest('form'));
      // 會議那天起 60 天內、已發布的本會活動；已經在表格裡的不重複加
      var from = d.date ? Date.parse(d.date) : Date.now(), to = from + 60 * 86400000;
      var have = {};
      d.affairs.forEach(function (x) { have[String(x.c).replace(/\s+/g, '')] = true; });
      var add = S.events.filter(function (e) {
        var t = Date.parse(e.start);
        return e.status === '發布' && t >= from - 3600000 && t <= to && !have[String(e.title).replace(/\s+/g, '')];
      }).sort(function (a, b) { return Date.parse(a.start) - Date.parse(b.start); }).slice(0, 30 - d.affairs.length);
      if (!add.length) { toast(d.date ? '會議之後 60 天內沒有可以帶入的活動' : '近 60 天內沒有可以帶入的活動'); return; }
      add.forEach(function (e) {
        var t = tp(e.start);
        d.affairs.push({ d: t.m + '/' + t.d + '(' + WD[t.w] + ') ' + t.hm.trim(), c: e.title, p: e.location || '', h: CFG.ORG_NAME || '本會' });
      });
      render();
      toast('已帶入 ' + add.length + ' 個活動，請檢查後再儲存');
    },
    mtSaveExport: function (el) {
      mtSave(el.closest('form'), el, el.getAttribute('data-kind') === 'minutes' ? 'minutes' : 'agenda');
    },
    mtExport: function (el) {
      var id = el.getAttribute('data-id'), kind = el.getAttribute('data-kind') === 'minutes' ? 'minutes' : 'agenda';
      var m = mtFind(id);
      if (!m) return;
      var label = kind === 'minutes' ? '會議記錄' : '議程';
      var warn = kind === 'minutes' && !(m.motions || []).some(function (x) { return x.resolution; }) && (m.motions || []).length ?
        '<div class="banner is-muted export-warn">還沒有任何議案填「決議」，印出來的決議會是空白。要先補決議請按返回，再按「編輯」。</div>' : '';
      confirmSheet({
        title: '輸出' + label,
        body: '照本會的固定格式產生 Word 和 PDF，存到雲端硬碟「會議紀錄」資料夾。' + (kind === 'agenda' ? '議程的「決議」會留白。' : '會議記錄會印出出席名單和各案決議。') +
          (m.exports && m.exports[kind] ? '上次輸出的' + label + '會被這次的取代。' : ''),
        extra: warn + field('文件標題', '<input id="ex-title" name="title" maxlength="80" value="' + esc(mtDocTitle(m, kind)) + '">', '印在文件的第二行，也是檔名。', 'ex-title'),
        ok: '輸出 Word＋PDF'
      }).then(function (fd) {
        if (!fd) return;
        mtRunExport(id, kind, String(fd.get('title') || '').trim());
      });
    },
    mtFileClear: function (el) {
      var d = readMeetingForm(el.closest('form'));
      d.fileUrl = ''; d.fileName = '';
      render();
    },
    deleteMeeting: function (el) {
      var id = el.getAttribute('data-id');
      var m = mtFind(id);
      confirmSheet({ title: '刪除這場會議？', body: '「' + esc(m ? m.title : '') + '」和它的議案會從 App 移除，雲端硬碟上的檔案不受影響。', ok: '刪除', danger: true }).then(function (fd) {
        if (!fd) return;
        return Api.call('deleteMeeting', { id: id }).then(function () {
          invalidate('meetings:'); invalidate('meeting:');
          S.mtDraft = null;
          if (S.meetingsInfo.count) S.meetingsInfo.count--;
          if (S.meetingsInfo.latest && S.meetingsInfo.latest.id === id) S.meetingsInfo.latest = null;
          go('meetings', true);
          toast('會議已刪除');
        });
      }).catch(fail);
    },
    openRegister: function (el) {
      var ev = findEvent(el.getAttribute('data-id'));
      if (!ev) return;
      var me = S.me;
      var leaveOnly = el.getAttribute('data-leaveonly') === '1';
      var wasLeave = !!(ev.myReg && ev.myReg.status === '請假');
      var mode = leaveOnly || wasLeave ? 'leave' : 'attend';
      var count = ev.myReg && !wasLeave ? ev.myReg.count : 1;
      var who = me.member
        ? '<p class="sheet-text">' + esc(me.member.name) + '（' + esc(me.member.id) + '）</p>'
        : field('姓名', '<input id="r-name" name="name" required autocomplete="name">', '', 'r-name') +
          field('手機', '<input id="r-phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" required placeholder="0912345678">', '主辦單位聯絡你用，不會公開', 'r-phone');
      var canAttend = ev.regOpen, canLeave = ev.leaveOpen && !!me.member;
      var seg = canAttend && canLeave ? '<div class="seg seg-reply" role="radiogroup" aria-label="回覆">' +
        '<label><input type="radio" name="reply" value="出席"' + (mode === 'attend' ? ' checked' : '') + '><span>' + icon('check') + '出席</span></label>' +
        '<label><input type="radio" name="reply" value="請假"' + (mode === 'leave' ? ' checked' : '') + '><span>' + icon('leave') + '請假</span></label></div>'
        : '<input type="hidden" name="reply" value="' + (canAttend ? '出席' : '請假') + '">';
      if (!canAttend) mode = 'leave';
      var attendFields = '<div data-reply="出席"' + (mode !== 'attend' ? ' hidden' : '') + '>' +
        '<div class="field"><label for="r-count">人數（含本人）</label><div class="stepper">' +
        '<button type="button" class="iconbtn" data-act="step" data-d="-1" aria-label="減少">' + icon('minus') + '</button>' +
        '<input id="r-count" name="count" type="number" min="1" max="10" inputmode="numeric" value="' + count + '">' +
        '<button type="button" class="iconbtn" data-act="step" data-d="1" aria-label="增加">' + icon('plus') + '</button></div></div>' +
        field('備註', '<textarea id="r-note" name="note" rows="2" maxlength="200" placeholder="例如：吃素、攜伴姓名">' + esc(ev.myReg && !wasLeave ? ev.myReg.note : '') + '</textarea>', '', 'r-note') + '</div>';
      var leaveFields = '<div data-reply="請假"' + (mode !== 'leave' ? ' hidden' : '') + '>' +
        field('請假原因（選填）', '<textarea id="r-reason" name="reason" rows="2" maxlength="200" placeholder="例如：出差、家裡有事">' + esc(wasLeave ? ev.myReg.note : '') + '</textarea>', '會顯示給幹部，不會公開', 'r-reason') + '</div>';
      openSheet('<h2 class="sheet-title">' + (ev.myReg ? '修改回覆' : (ev.category === '理監事會' || ev.category === '籌備會') ? '回覆出席' : '報名') + '<small>' + esc(ev.title) + '</small></h2>' +
        '<form class="form" data-form="register" novalidate><input type="hidden" name="eventId" value="' + esc(ev.id) + '">' + who + seg + attendFields + leaveFields +
        '<div class="form-actions"><button type="submit" class="btn btn-primary btn-block">' + (mode === 'leave' ? '送出請假' : ev.myReg ? '更新報名' : '確認報名') + '</button></div></form>', '報名');
    },
    step: function (el) {
      var input = el.parentNode.querySelector('input');
      var v = Math.max(1, Math.min(10, (parseInt(input.value, 10) || 1) + Number(el.getAttribute('data-d'))));
      input.value = v;
    },
    cancelReg: function (el) {
      var id = el.getAttribute('data-id');
      var ev = findEvent(id);
      var leaving = !!(ev && ev.myReg && ev.myReg.status === '請假');
      confirmSheet(leaving
        ? { title: '取消請假？', body: '「' + esc(ev.title) + '」會回到未回覆狀態。', ok: '取消請假', cancel: '返回', danger: true }
        : { title: '取消報名？', body: '「' + esc(ev ? ev.title : '') + '」的報名會被取消，名額會釋出給其他人。', ok: '取消報名', cancel: '保留報名', danger: true })
        .then(function (fd) {
          if (!fd) return;
          return Api.call('cancelRegistration', { eventId: id }).then(function (ev2) {
            upsertEvent(ev2);
            render();
            toast(leaving ? '已取消請假' : '已取消報名');
          });
        }).catch(fail);
    },
    calendar: function (el) {
      var ev = findEvent(el.getAttribute('data-id'));
      if (!ev) return;
      var g = googleCalUrl(ev);
      openSheet('<h2 class="sheet-title">加入行事曆<small>' + esc(ev.title) + '</small></h2><div class="menu">' +
        '<button type="button" class="menu-item" data-act="openUrl" data-url="' + esc(g) + '">' + icon('calendar') + '<div><b>Google 日曆</b><span>Android 手機、或有安裝 Google 日曆</span></div>' + icon('next', 'chev') + '</button>' +
        (ev.icsUrl ? '<button type="button" class="menu-item" data-act="openUrl" data-url="' + esc(ev.icsUrl) + '">' + icon('calplus') + '<div><b>iPhone 行事曆</b><span>下載行事曆檔後按「加入」</span></div>' + icon('next', 'chev') + '</button>' : '') +
        '</div>' + (S.me.member ? '<p class="hint" style="margin-top:12px">不想每場都加一次？<button type="button" class="linkbtn" data-act="subscribeCal">訂閱活動行事曆</button>，所有活動自動同步。</p>' : ''), '加入行事曆');
    },
    openUrl: function (el) {
      closeSheet();
      Api.openExternal(el.getAttribute('data-url'));
    },
    checkinQr: function (el) {
      var id = el.getAttribute('data-id');
      var ev = findEvent(id);
      busy(el, Promise.all([needQr(), Api.call('checkinQr', { eventId: id, renew: el.getAttribute('data-renew') === '1' })])).then(function (res) {
        var q = res[1];
        if (ev) { ev.checkin = { code: q.code, url: q.url }; }
        openSheet(qrSheet(ev, q), '報到 QR code');
      }).catch(fail);
    },
    toggleAttend: function (el) {
      var eventId = el.getAttribute('data-event'), regId = el.getAttribute('data-reg');
      var on = el.checked;
      el.disabled = true;
      Api.call('setAttendance', { eventId: eventId, regId: regId, attended: on }).then(function (ev) {
        upsertEvent(ev);
        render();
      }).catch(function (e) { el.checked = !on; el.disabled = false; fail(e); });
    },
    proxyReg: function (el) {
      var id = el.getAttribute('data-id');
      var d = S.cache['event:' + id];
      if (!d || d.__error) return;
      busy(el, proxyCandidates(d)).then(function (cands) {
        S.proxyEvent = id;
        openSheet('<h2 class="sheet-title">代為報名<small>' + esc(d.title) + '</small></h2>' +
          (d.audienceLevel === 0 ? '<button type="button" class="btn btn-ghost btn-block" data-act="proxyGuest" data-event="' + esc(id) + '">' + icon('userplus') + '幫非會員報名（公開活動）</button>' : '') +
          '<div class="search">' + icon('search') + '<input type="search" data-filter="proxy" placeholder="搜尋姓名、職稱、公司" aria-label="搜尋會員"></div>' +
          '<div id="proxy-list" class="menu">' + proxyRows(cands, '') + '</div>' +
          (d.audienceLevel > 0 ? '<p class="hint" style="margin-top:10px">只列出看得到這場活動（' + esc(audienceLabel(d.audience)) + '）的會員。</p>' : ''), '代為報名');
      }).catch(fail);
    },
    proxyPick: function (el) {
      var evId = el.getAttribute('data-event'), memberId = el.getAttribute('data-id');
      var d = S.cache['event:' + evId];
      busy(el, proxyCandidates(d)).then(function () { openProxyForm(evId, { memberId: memberId }); }).catch(fail);
    },
    proxyEdit: function (el) {
      var evId = el.getAttribute('data-event');
      busy(el, proxyCandidates(S.cache['event:' + evId])).then(function () {
        openProxyForm(evId, { regId: el.getAttribute('data-reg') });
      }).catch(fail);
    },
    proxyGuest: function (el) {
      openProxyForm(el.getAttribute('data-event'), { guestNew: true });
    },
    proxyCancel: function (el) {
      var evId = el.getAttribute('data-event'), regId = el.getAttribute('data-reg'), name = el.getAttribute('data-name');
      var leave = el.getAttribute('data-leave') === '1';
      confirmSheet({ title: leave ? '取消' + name + '的請假？' : '取消' + name + '的報名？',
        body: leave ? '會回到「未回覆」。' : '名額會釋出給其他人。', ok: leave ? '取消請假' : '取消報名', cancel: '返回', danger: true })
        .then(function (fd) {
          if (!fd) return;
          return Api.call('proxyRegister', { eventId: evId, regId: regId, reply: '取消' }).then(function (res) {
            upsertEvent(res.event);
            closeSheet();
            render();
            toast('已取消' + name + '的' + (leave ? '請假' : '報名'));
          });
        }).catch(fail);
    },
    walkin: function (el) {
      var id = el.getAttribute('data-id');
      var d = S.cache['event:' + id];
      var listP = S.cache.directory && !S.cache.directory.__error ? Promise.resolve(S.cache.directory)
        : Api.call('directory').then(function (l) { S.cache.directory = l; return l; });
      busy(el, listP).then(function (list) {
        var have = {};
        ((d && d.registrations) || []).forEach(function (r) { if (r.memberId) have[r.memberId] = 1; });
        ((d && d.leaves) || []).forEach(function (r) { if (r.memberId) have[r.memberId] = 1; });
        var cands = list.filter(function (m) { return !have[m.id]; });
        openSheet('<h2 class="sheet-title">現場加入<small>選擇到場但沒報名的會員</small></h2>' +
          '<div class="search">' + icon('search') + '<input type="search" data-filter="walkin" placeholder="搜尋姓名" aria-label="搜尋會員"></div>' +
          '<div id="walkin-list" class="menu">' + walkinRows(cands, '') + '</div>', '現場加入');
        S.walkinCands = cands;
        S.walkinEvent = id;
      }).catch(fail);
    },
    walkinPick: function (el) {
      var memberId = el.getAttribute('data-id');
      busy(el, Api.call('setAttendance', { eventId: S.walkinEvent, memberId: memberId })).then(function (ev) {
        upsertEvent(ev);
        closeSheet();
        render();
        toast('已標記出席');
      }).catch(fail);
    },
    doCheckin: function (el) {
      var eventId = el.getAttribute('data-event'), code = el.getAttribute('data-code');
      busy(el, Api.call('checkin', { eventId: eventId, code: code })).then(function (res) {
        upsertEvent(res.event);
        S.checkinDone[eventId] = { at: res.event.myReg && res.event.myReg.attended, already: res.already };
        render();
        // 更新「我的」出席次數
        Api.call('init').then(function (d) { S.me = d.me; S.events = d.events || S.events; if (route().name === 'me') render(); }).catch(function () {});
      }).catch(function (e) {
        S.checkinDone[eventId] = { error: e.message };
        render();
      });
    },
    share: function (el) {
      var ev = findEvent(el.getAttribute('data-id'));
      if (!ev) return;
      if (Api.canShare()) {
        Api.share(shareFlex(ev)).then(function (res) { if (res) toast('已分享'); }, function () {
          copyText(Api.liffUrl('event/' + ev.id));
        });
      } else {
        copyText(ev.title + '\n' + fmtWhen(ev.start, ev.end) + (ev.location ? '\n' + ev.location : '') + '\n' + Api.liffUrl('event/' + ev.id));
      }
    },
    copyText: function (el) { copyText(el.getAttribute('data-text') || ''); },
    copyRegs: function (el) {
      var d = S.cache['event:' + el.getAttribute('data-id')];
      if (!d || !d.registrations) return;
      var lines = [d.title + '　報名名單（共 ' + d.regCount + ' 人）'];
      d.registrations.forEach(function (r, i) {
        lines.push((i + 1) + '. ' + r.name + (r.count > 1 ? ' ×' + r.count : '') + '　' + r.phone + (r.note ? '　' + r.note : '') + (r.guest ? '　(非會員)' : ''));
      });
      copyText(lines.join('\n'));
    },
    cancelEvent: function (el) {
      var id = el.getAttribute('data-id');
      var ev = findEvent(id);
      var extra = field('取消原因（選填）', '<input id="c-reason" name="reason" maxlength="200" placeholder="例如：颱風停班停課">', '', 'c-reason') +
        (canPush() && ev.regPeople ? '<label class="check"><input type="checkbox" name="notify" checked><span>通知 ' + ev.regPeople + ' 位報名者<small>用掉 ' + ev.regPeople + ' 則訊息額度</small></span></label>' : '');
      confirmSheet({ title: '取消這場活動？', body: '「' + esc(ev.title) + '」會標示為已取消，無法再報名。', ok: '取消活動', cancel: '返回', danger: true, extra: extra })
        .then(function (fd) {
          if (!fd) return;
          return Api.call('cancelEvent', { id: id, notify: fd.get('notify') === 'on', reason: fd.get('reason') || '' }).then(function (res) {
            upsertEvent(res.event);
            render();
            saveToast('活動已取消', res.push);
          });
        }).catch(fail);
    },
    deleteNews: function (el) {
      var id = el.getAttribute('data-id');
      confirmSheet({ title: '刪除這則消息？', body: '刪除後無法復原。', ok: '刪除', danger: true }).then(function (fd) {
        if (!fd) return;
        return Api.call('deleteNews', { id: id }).then(function () {
          S.news = S.news.filter(function (n) { return n.id !== id; });
          go('news', true);
          toast('消息已刪除');
        });
      }).catch(fail);
    },
    pushFor: function (el) {
      var type = el.getAttribute('data-type'), id = el.getAttribute('data-id');
      S.push = pushDefaults();
      if (type === 'event' || type === 'unreplied') {
        var ev = findEvent(id);
        Object.assign(S.push, { mode: type === 'unreplied' ? 'eventUnreplied' : 'event', eventId: id, linkType: 'event', linkId: id,
          title: ev ? (type === 'unreplied' ? '請回覆：' + ev.title : ev.title + ' 通知') : '',
          text: ev && type === 'unreplied' ? fmtWhen(ev.start, ev.end) + (ev.location ? ' ' + ev.location : '') + '\n請到會員專區回覆出席或請假，謝謝。' : '' });
      } else if (type === 'dues') {
        var dd = S.cache['dues:' + id];
        Object.assign(S.push, { mode: 'duesUnpaid', duesYear: id, linkType: 'home', title: (Number(id) - 1911) + ' 年度會費繳交提醒',
          text: '提醒您 ' + id + ' 年度會費尚未繳交' + (dd && dd.note ? '。\n' + dd.note : '，繳費方式請洽財務長。') + '\n已繳交者請忽略，謝謝！' });
      } else if (type === 'poll') {
        var pl = S.cache['poll:' + id] || S.polls.filter(function (x) { return x.id === id; })[0];
        Object.assign(S.push, { mode: 'pollUnvoted', pollId: id, linkType: 'poll', linkId: id,
          title: pl ? '請填寫：' + pl.title : '', text: (pl && pl.deadline ? '請在 ' + fmtDT(pl.deadline) + ' 前' : '請') + '到會員專區填寫，謝謝。' });
      } else {
        var n = S.news.filter(function (x) { return x.id === id; })[0];
        Object.assign(S.push, { mode: 'all', linkType: 'news', linkId: id, title: n ? n.title : '', text: n ? excerpt(n.content, 120) : '' });
      }
      go('admin/push');
    },
    copySpouses: function () {
      var d = S.cache.spouses;
      if (!d || !d.list) return;
      var now = d.list.filter(function (x) { return x.month === d.month; });
      copyText(d.month + ' 月會嫂(姑爺)生日：' + now.map(function (x) { return (x.name || '○○○') + '(' + x.memberName + ')'; }).join('、') + '，共 ' + now.length + ' 位');
    },
    spouseMember: function (el) {
      var id = el.getAttribute('data-id');
      var list = Array.isArray(S.cache.members) ? S.cache.members : null;
      var open = function (l) {
        var m = l.filter(function (x) { return x.id === id; })[0];
        if (m) openSheet(memberSheet(m), '編輯會員');
      };
      if (list) { open(list); return; }
      busy(el, Api.call('members')).then(function (l) { S.cache.members = l; open(l); }).catch(fail);
    },
    editMember: function (el) {
      var list = S.cache.members;
      var m = list && list.filter ? list.filter(function (x) { return x.id === el.getAttribute('data-id'); })[0] : null;
      if (m) openSheet(memberSheet(m), '編輯會員');
    },
    unbind: function (el) {
      var id = el.getAttribute('data-id');
      closeSheet();
      setTimeout(function () {
        confirmSheet({ title: '解除 LINE 綁定？', body: '解除後，對方需要重新用姓名與手機綁定。', ok: '解除綁定', danger: true }).then(function (fd) {
          if (!fd) return;
          return Api.call('unbindMember', { id: id }).then(function (m) {
            replaceMember(m);
            toast('已解除綁定');
          });
        }).catch(fail);
      }, 240);
    },
    hardReload: function (el) {
      try { localStorage.setItem('jci.updTry', JSON.stringify({ from: APP_VERSION, to: S.serverVersion, at: Date.now() })); } catch (e) { /* 無痕模式 */ }
      if (el) { el.disabled = true; el.textContent = '更新中…'; }
      refreshAssets().then(reloadFresh);
    },
    updDismiss: function () { S.updDismissed = true; render(); },
    attTab: function (el) { S.attTab = el.getAttribute('data-v'); render(); },
    exportAtt: function (el) {
      busy(el, Api.call('exportAttendance', { year: Number(el.getAttribute('data-year')) })).then(function (res) {
        if (res.demo) { toast('示範模式：正式版會在試算表建立「' + res.name + '」工作表'); return; }
        toast('已匯出到試算表「' + res.name + '」');
        Api.openExternal(res.url);
      }).catch(fail);
    },
    subscribeCal: function (el) {
      busy(el, Api.call('calendarFeed')).then(function (f) {
        closeSheet();
        setTimeout(function () { openSheet(calSubSheet(f), '訂閱活動行事曆'); }, $layer.hidden ? 0 : 240);
      }).catch(fail);
    },
    resetCal: function () {
      closeSheet();
      setTimeout(function () {
        confirmSheet({ title: '重設訂閱網址？', body: '舊的網址會立刻失效，已經訂閱的行事曆要用新網址重新訂閱。', ok: '重設', danger: true }).then(function (fd) {
          if (!fd) return;
          return Api.call('calendarFeed', { reset: true }).then(function (f) {
            openSheet(calSubSheet(f), '訂閱活動行事曆');
            toast('已換新網址');
          });
        }).catch(fail);
      }, 240);
    },
    openScheme: function (el) {
      var url = el.getAttribute('data-url');
      closeSheet();
      if (S.demo) { toast('示範模式：正式版會開啟 iPhone 行事曆的訂閱畫面'); return; }
      window.location.href = url;
    },
    poster: function () {
      var url = new URL('poster.html?type=join', location.href).toString();
      Api.openExternal(url);
    },
    duesYear: function (el) { S.duesYear = Number(el.getAttribute('data-v')); render(); },
    duesFilter: function (el) { S.duesFilter = el.getAttribute('data-v'); render(); },
    duesEdit: function (el) {
      var year = Number(el.getAttribute('data-year'));
      var d = S.cache['dues:' + year];
      var m = d && d.members ? d.members.filter(function (x) { return x.id === el.getAttribute('data-id'); })[0] : null;
      if (m) openSheet(duesSheet(m, year), '登錄會費');
    },
    receiptOpen: function (el) {
      closeSheet();
      go('receipt/' + el.getAttribute('data-year') + '/' + el.getAttribute('data-id'));
    },
    duesUnpay: function (el) {
      var id = el.getAttribute('data-id'), year = Number(el.getAttribute('data-year'));
      closeSheet();
      setTimeout(function () {
        confirmSheet({ title: '改回未繳？', body: '這筆 ' + (year - 1911) + ' 年度的繳費紀錄會刪除，收據也會失效。已經傳到對方 LINE 的收據收不回來，請另外告知本人。', ok: '改回未繳', danger: true }).then(function (fd) {
          if (!fd) return;
          return Api.call('setDues', { year: year, memberId: id, paid: false }).then(function (res) {
            S.cache['dues:' + year] = res;
            render();
            toast('已改回未繳');
          });
        }).catch(fail);
      }, 240);
    },
    copyUnpaid: function (el) {
      var d = S.cache['dues:' + el.getAttribute('data-year')];
      if (!d || !d.members) return;
      var list = d.members.filter(function (m) { return m.required && !m.paid; }).sort(byLevelThenName);
      copyText(d.year + ' 年度會費未繳（' + list.length + ' 位）\n' + list.map(function (m) { return m.name + (m.amount ? '　' + money(m.amount) : ''); }).join('\n'));
    },
    evView: function (el) {
      S.evView = el.getAttribute('data-v') === 'month' ? 'month' : 'list';
      pref('jci.evView', S.evView);
      render();
    },
    calMonth: function (el) {
      var d = Number(el.getAttribute('data-d'));
      var key = S.calMonth || monthKey(tp(new Date().toISOString()));
      S.calMonth = d === 0 ? 0 : key + d;
      S.calDay = 0;
      render();
    },
    calDay: function (el) {
      S.calDay = Number(el.getAttribute('data-v'));
      render();
      var h = document.querySelector('.cal-sel-head');
      if (h && h.getBoundingClientRect().top > window.innerHeight - 140) h.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    dirTab: function (el) {
      S.dirTab = el.getAttribute('data-v') === 'shops' ? 'shops' : 'people';
      if (el.hasAttribute('data-q')) { S.dirQuery = el.getAttribute('data-q'); S.dirIndustry = ''; }
      render();
    },
    netTest: function (el) {
      busy(el, Promise.all([Api.call('init'), Api.call('directory').catch(function () { return null; })])).then(function (r) {
        applyInit(r[0]);
        render();
        toast('已重新測試');
      }).catch(fail);
    },
    honorSort: function () { S.honorDesc = !S.honorDesc; render(); },
    honorAdd: function (el) {
      var kind = el.getAttribute('data-kind');
      busy(el, loadDirectory()).then(function (list) { openHonorForm(kind, null, list); }).catch(fail);
    },
    honorEdit: function (el) {
      var kind = el.getAttribute('data-kind'), key = el.getAttribute('data-key');
      var d = S.cache.officers;
      var item = d && d.honors ? (d.honors[kind] || []).filter(function (x) { return x.key === key; })[0] : null;
      if (item) busy(el, loadDirectory()).then(function (list) { openHonorForm(kind, item, list); }).catch(fail);
    },
    honorDelete: function (el) {
      var key = el.getAttribute('data-key'), name = el.getAttribute('data-name'), kind = el.getAttribute('data-kind');
      confirmSheet({ title: '刪除這筆紀錄？', body: esc(name) + ' 會從試算表「' + (HONOR_TABS[kind] || '') + '」工作表刪除。', ok: '刪除', cancel: '返回', danger: true })
        .then(function (fd) {
          if (!fd) return;
          return Api.call('deleteHonor', { kind: kind, key: key }).then(function (d) {
            S.cache.officers = d;
            closeSheet();
            render();
            toast('已刪除');
          });
        }).catch(fail);
    },
    pickOfficers: function (el) {
      var form = el.closest('form');
      form.querySelectorAll('input[name="roles"]').forEach(function (cb) { if (isOfficerRole(cb.value)) cb.checked = true; });
      readPushForm(form);
      refreshPushPreview();
    },
    hoClear: function (el) {
      var form = el.closest('form');
      var base = roleInfo('會員') ? '會員' : '';
      var baseTitle = '會友';
      form.querySelectorAll('input[name="archive"]:checked').forEach(function (cb) {
        var t = form.querySelector('input[name="title:' + cb.value + '"]');
        if (t && !t.disabled) t.value = baseTitle;
        var r = form.querySelector('select[name="role:' + cb.value + '"]');
        if (base && r && !r.disabled && isOfficerRole(r.value)) r.value = base;
      });
      hoSummary(form);
      toast('已改回會員，請設定新年度幹部的角色與職稱');
    },
    pollStatus: function (el) {
      var id = el.getAttribute('data-id'), open = el.getAttribute('data-open') === '1';
      var go2 = function () {
        return busy(el, Api.call('setPollStatus', { id: id, open: open })).then(function (p) {
          S.cache['poll:' + id] = p;
          upsertPoll(p);
          render();
          toast(open ? '調查已重新開放' : '調查已結束');
        });
      };
      if (open) { go2().catch(fail); return; }
      confirmSheet({ title: '提前結束這份調查？', body: '結束後大家就不能再填寫或修改，之後可以重新開放。', ok: '結束調查' })
        .then(function (fd) { if (fd) return go2(); }).catch(fail);
    },
    deletePoll: function (el) {
      var id = el.getAttribute('data-id');
      confirmSheet({ title: '刪除這份調查？', body: '調查與所有回覆都會刪除，無法復原。', ok: '刪除', danger: true }).then(function (fd) {
        if (!fd) return;
        return Api.call('deletePoll', { id: id }).then(function () {
          S.polls = S.polls.filter(function (x) { return x.id !== id; });
          delete S.cache['poll:' + id];
          go('polls', true);
          toast('調查已刪除');
        });
      }).catch(fail);
    },
    copyPoll: function (el) {
      var p = S.cache['poll:' + el.getAttribute('data-id')];
      if (!p || !p.options) return;
      var lines = [p.title + '（' + p.voters + ' 人回覆）'];
      p.options.forEach(function (o) { lines.push(o.text + '：' + o.count + ' 票' + (o.names && o.names.length ? '（' + o.names.join('、') + '）' : '')); });
      if (p.unvoted && p.unvoted.length) lines.push('尚未填寫：' + p.unvoted.map(function (u) { return u.name; }).join('、'));
      copyText(lines.join('\n'));
    },
    cancelScheduled: function (el) {
      var id = el.getAttribute('data-id');
      confirmSheet({ title: '取消這則預約？', body: '取消後不會發送，需要的話可以重新預約。', ok: '取消預約', cancel: '保留', danger: true }).then(function (fd) {
        if (!fd) return;
        return Api.call('cancelScheduledPush', { id: id }).then(function (res) {
          S.cache.scheduled = res;
          render();
          toast('已取消預約');
        });
      }).catch(fail);
    },
    editShop: function () {
      var m = S.me.member;
      if (!m) return;
      var s = m.shop || {};
      openSheet('<h2 class="sheet-title">' + (m.shop ? '編輯我的商家' : '登錄我的商家') + '<small>會友在通訊錄的「會友商家」看得到</small></h2>' +
        '<form class="form" data-form="shop" novalidate>' +
        field('商家名稱', '<input id="s-name" name="name" maxlength="40" required value="' + esc(s.name || '') + '" placeholder="例如：蓁好烘焙坊">', '', 's-name') +
        field('介紹', '<textarea id="s-intro" name="intro" rows="3" maxlength="500" placeholder="賣什麼、有什麼特色">' + esc(s.intro || '') + '</textarea>', '', 's-intro') +
        field('會友優惠（選填）', '<input id="s-offer" name="offer" maxlength="100" value="' + esc(s.offer || '') + '" placeholder="例如：出示會員證 9 折">', '', 's-offer') +
        field('地址（選填）', '<input id="s-addr" name="address" maxlength="100" value="' + esc(s.address || '') + '" autocomplete="street-address">', '會顯示「地圖」按鈕', 's-addr') +
        field('營業時間（選填）', '<input id="s-hours" name="hours" maxlength="60" value="' + esc(s.hours || '') + '" placeholder="例如：週二至週日 10:00–20:00">', '', 's-hours') +
        field('網站或粉絲專頁（選填）', '<input id="s-url" name="url" type="url" inputmode="url" maxlength="300" value="' + esc(s.url || '') + '" placeholder="https://…">', '', 's-url') +
        '<p class="hint">電話會依你在「我的資料」的同意設定顯示。</p>' +
        '<div class="form-actions"><button type="submit" class="btn btn-primary btn-block">儲存</button></div>' +
        (m.shop ? '<button type="button" class="btn btn-ghost is-danger btn-block" data-act="removeShop">移除我的商家</button>' : '') + '</form>', '我的商家');
    },
    removeShop: function () {
      closeSheet();
      setTimeout(function () {
        confirmSheet({ title: '移除我的商家？', body: '會友商家列表就不會再顯示你的店。', ok: '移除', danger: true }).then(function (fd) {
          if (!fd) return;
          return Api.call('updateShop', { name: '' }).then(function (me) {
            S.me = me;
            delete S.cache.directory;
            render();
            toast('已移除');
          });
        }).catch(fail);
      }, 240);
    },
    reqLink: function (el) {
      var q = findRequest(el.getAttribute('data-id'));
      if (!q) return;
      var membersP = S.cache.members && !S.cache.members.__error ? Promise.resolve(S.cache.members) : Api.call('members').then(function (l) { S.cache.members = l; return l; });
      busy(el, membersP).then(function (list) {
        var cands = list.filter(function (m) { return !m.bound && m.status !== '停用' && m.level <= S.me.level; });
        cands.sort(function (a, b) { return score(b, q) - score(a, q); });
        openSheet('<h2 class="sheet-title">綁到既有會員<small>' + esc(q.name) + '　' + esc(q.phone) + '</small></h2>' +
          (cands.length ? '<form class="form" data-form="reqLink" novalidate><input type="hidden" name="id" value="' + esc(q.id) + '">' +
            field('選擇會員（只列出尚未綁定的）', '<select id="q-mem" name="memberId">' + cands.map(function (m) {
              return '<option value="' + esc(m.id) + '">' + esc(m.name + '　' + m.id + '　' + m.phone) + '</option>';
            }).join('') + '</select>', '姓名或手機相符的會員排在最前面', 'q-mem') +
            (S.pushReady ? '<label class="check"><input type="checkbox" name="notify" checked><span>用 LINE 通知申請人<small>用掉 1 則訊息額度</small></span></label>' : '') +
            '<div class="form-actions"><button type="submit" class="btn btn-primary btn-block">綁定</button></div></form>'
            : empty('沒有尚未綁定的會員', '可以改用「新增為會員」。')), '綁到既有會員');
      }).catch(fail);
    },
    reqCreate: function (el) {
      var q = findRequest(el.getAttribute('data-id'));
      if (!q) return;
      var roles = S.roles.filter(function (r) { return r.level > 0 && r.level <= S.me.level; }).slice().reverse();
      openSheet('<h2 class="sheet-title">新增為會員<small>' + esc(q.name) + '　' + esc(q.phone) + '</small></h2>' +
        '<form class="form" data-form="reqCreate" novalidate><input type="hidden" name="id" value="' + esc(q.id) + '">' +
        field('角色', '<select id="q-role" name="role">' + roles.map(function (r) {
          return '<option' + (r.role === '預備會員' ? ' selected' : '') + '>' + esc(r.role) + '</option>';
        }).join('') + '</select>', '', 'q-role') +
        field('職稱', titleSelect('q-title', '見習會友'), '決定會費收費標準', 'q-title') +
        (S.pushReady ? '<label class="check"><input type="checkbox" name="notify" checked><span>用 LINE 通知申請人<small>用掉 1 則訊息額度</small></span></label>' : '') +
        '<div class="form-actions"><button type="submit" class="btn btn-primary btn-block">新增並綁定</button></div></form>', '新增為會員');
    },
    reqReject: function (el) {
      var id = el.getAttribute('data-id');
      var q = findRequest(id);
      confirmSheet({ title: '拒絕這筆申請？', body: '「' + esc(q ? q.name : '') + '」的申請會被標記為已拒絕，不會通知對方。', ok: '拒絕', danger: true }).then(function (fd) {
        if (!fd) return;
        return Api.call('handleRequest', { id: id, decision: 'reject' }).then(afterRequest);
      }).catch(fail);
    }
  };

  function score(m, q) {
    return (m.name === q.name ? 2 : 0) + (m.phone === q.phone ? 2 : 0) + (m.name.charAt(0) === q.name.charAt(0) ? 0.5 : 0);
  }
  function findRequest(id) {
    var d = S.cache.requests;
    return d && d.pending ? d.pending.filter(function (q) { return q.id === id; })[0] : null;
  }
  function afterRequest(res) {
    S.cache.requests = res.requests;
    delete S.cache.members;
    S.pendingCount = res.requests.pending.length;
    closeSheet();
    render();
    toast(res.decision === 'reject' ? '已拒絕' : '已完成綁定' + (res.notifyError ? '，但通知失敗：' + res.notifyError : ''));
  }
  function replaceMember(m) {
    var list = S.cache.members;
    if (list && list.map) S.cache.members = list.map(function (x) { return x.id === m.id ? m : x; });
    render();
  }

  /* ═════════════ 表單 ═════════════ */

  var FORMS = {
    __confirm: function (form) {
      var fd = new FormData(form);
      var r = sheetResolve;
      sheetResolve = null;
      closeSheet();
      if (r) r(fd);
    },
    bind: function (form, btn) {
      var fd = new FormData(form);
      var name = String(fd.get('name') || '').trim(), phone = String(fd.get('phone') || '').trim();
      if (!name || !phone) { toast('請輸入姓名與手機', 'error'); return; }
      busy(btn, Api.call('bind', { name: name, phone: phone })).then(function (res) {
        if (res.status === 'bound') {
          S.bindResult = null;
          return reloadAll().then(function () { go('home', true); if (!askFamily()) toast('綁定完成，歡迎回來'); });
        }
        S.bindResult = { name: name, phone: phone };
        render();
        var nf = document.querySelector('.notfound');
        if (nf) nf.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }).catch(fail);
    },
    bindRequest: function (form, btn) {
      var fd = new FormData(form);
      busy(btn, Api.call('bind', { name: fd.get('name'), phone: fd.get('phone'), note: fd.get('note'), request: true })).then(function (res) {
        S.bindResult = null;
        if (res.me) S.me = res.me;
        render();
        toast('申請已送出');
      }).catch(fail);
    },
    honor: function (form, btn) {
      var fd = new FormData(form);
      var data = { kind: fd.get('kind'), term: String(fd.get('term') || '').trim(), termNo: String(fd.get('termNo') || '').trim(),
        title: String(fd.get('title') || '').trim(), note: String(fd.get('note') || '').trim() };
      if (fd.get('key')) data.key = fd.get('key');
      var mid = String(fd.get('memberId') || ''), who;
      if (!/\d/.test(data.term)) { toast('請填年度，例如 2025', 'error'); form.term.focus(); return; }
      if (!mid) { toast('請從會員名單選人', 'error'); form.memberId.focus(); return; }
      if (mid === '__other') {
        data.name = String(fd.get('name') || '').trim();
        if (!data.name) { toast('請輸入姓名', 'error'); form.querySelector('[name="name"]').focus(); return; }
        who = data.name;
      } else {
        data.memberId = mid;
        who = (form.memberId.selectedOptions[0] ? form.memberId.selectedOptions[0].textContent : '').split('　')[0];
      }
      busy(btn, Api.call('saveHonor', data)).then(function (d) {
        S.cache.officers = d;
        closeSheet();
        render();
        toast(data.key ? '已更新' : '已新增 ' + data.term + ' ' + who);
      }).catch(fail);
    },
    proxy: function (form, btn) {
      var fd = new FormData(form);
      var leave = fd.get('reply') === '請假';
      var data = { eventId: fd.get('eventId'), reply: leave ? '請假' : '出席', count: Number(fd.get('count')) || 1,
        note: String((leave ? fd.get('reason') : fd.get('note')) || '').trim(), notify: fd.get('notify') === 'on' };
      var who = String(fd.get('who') || '');
      if (fd.get('regId')) data.regId = fd.get('regId');
      else if (fd.get('memberId')) data.memberId = fd.get('memberId');
      else {
        data.guest = { name: String(fd.get('gname') || '').trim(), phone: String(fd.get('gphone') || '').trim() };
        if (!data.guest.name || !data.guest.phone) { toast('請填寫姓名與手機', 'error'); return; }
        who = data.guest.name;
      }
      busy(btn, Api.call('proxyRegister', data)).then(function (res) {
        upsertEvent(res.event);
        closeSheet();
        render();
        var msg = '已幫' + who + (leave ? '請假' : '報名');
        if (data.notify) msg += res.notified ? '，並用 LINE 通知' : res.notifyError ? '（LINE 通知沒送出）' : '（對方沒有綁定 LINE，沒有通知）';
        toast(msg);
      }).catch(fail);
    },
    register: function (form, btn) {
      var fd = new FormData(form);
      var leave = fd.get('reply') === '請假';
      var data = { eventId: fd.get('eventId'), count: Number(fd.get('count')) || 1, note: leave ? (fd.get('reason') || '') : (fd.get('note') || '') };
      if (leave) data.reply = '請假';
      if (!S.me.member && !leave) {
        data.name = String(fd.get('name') || '').trim();
        data.phone = String(fd.get('phone') || '').trim();
        if (!data.name || !data.phone) { toast('請填寫姓名與手機', 'error'); return; }
      }
      var wasReg = !!(findEvent(data.eventId) || {}).myReg;
      busy(btn, Api.call('register', data)).then(function (ev) {
        upsertEvent(ev);
        closeSheet();
        render();
        toast(leave ? '已回覆請假' : wasReg ? '報名已更新' : '報名完成');
      }).catch(fail);
    },
    event: function (form, btn) {
      var fd = new FormData(form);
      var e = {
        id: fd.get('id') || '', title: String(fd.get('title') || '').trim(), category: fd.get('category'),
        start: fromInput(fd.get('start')), end: fromInput(fd.get('end')), location: fd.get('location'), mapUrl: fd.get('mapUrl'),
        audience: fd.get('audience'), capacity: fd.get('capacity'), deadline: fromInput(fd.get('deadline')), fee: fd.get('fee'),
        description: fd.get('description'), imageUrl: fd.get('imageUrl'), albumUrl: fd.get('albumUrl'), status: fd.get('status')
      };
      if (!e.title) { toast('請填寫活動名稱', 'error'); form.title.focus(); return; }
      if (!e.start) { toast('請選擇開始時間', 'error'); form.start.focus(); return; }
      busy(btn, Api.call('saveEvent', { event: e, notify: fd.get('notify') === 'on' })).then(function (res) {
        upsertEvent(res.event);
        go('event/' + res.event.id, true);
        saveToast(res.event.status === '草稿' ? '草稿已儲存' : e.id ? '活動已更新' : '活動已建立', res.push);
      }).catch(fail);
    },
    news: function (form, btn) {
      var fd = new FormData(form);
      var n = {
        id: fd.get('id') || '', title: String(fd.get('title') || '').trim(), category: fd.get('category'), content: fd.get('content'),
        audience: fd.get('audience'), imageUrl: fd.get('imageUrl'), pinned: fd.get('pinned') === 'on', status: fd.get('status')
      };
      if (!n.title) { toast('請填寫標題', 'error'); return; }
      if (!String(n.content || '').trim()) { toast('請填寫內容', 'error'); return; }
      busy(btn, Api.call('saveNews', { news: n, notify: fd.get('notify') === 'on' })).then(function (res) {
        upsertNews(res.news);
        go('news/' + res.news.id, true);
        saveToast(res.news.status === '草稿' ? '草稿已儲存' : n.id ? '消息已更新' : '消息已發布', res.push);
      }).catch(fail);
    },
    push: function (form, btn) {
      readPushForm(form);
      var p = S.push;
      if (p.mode === 'roles' && !p.roles.length) { toast('請至少選一個角色', 'error'); return; }
      if ((p.mode === 'event' || p.mode === 'eventUnreplied') && !p.eventId) { toast('請選擇活動', 'error'); return; }
      if (p.mode === 'pollUnvoted' && !p.pollId) { toast('請選擇調查', 'error'); return; }
      if (!p.title.trim()) { toast('請填寫標題', 'error'); form.title.focus(); return; }
      if (!p.text.trim()) { toast('請填寫內容', 'error'); form.text.focus(); return; }
      if ((p.linkType === 'event' || p.linkType === 'news' || p.linkType === 'poll') && !p.linkId) { toast('請選擇按鈕要連到哪裡', 'error'); return; }
      if (p.linkType === 'url' && !/^https:\/\//.test(p.linkUrl)) { toast('網址需以 https:// 開頭', 'error'); return; }
      var pv = p.preview || {};
      var n = pv.recipients;
      var who = pv.label || '';
      if (p.when === 'later') {
        var at = fromInput(p.sendAt);
        if (!at) { toast('請選擇發送時間', 'error'); return; }
        if (Date.parse(at) < Date.now() + 2 * 60000) { toast('預約時間請設定在至少 2 分鐘之後', 'error'); return; }
        confirmSheet({
          title: '預約發送？',
          body: '將在 <b>' + esc(fmtDT(at)) + '</b> 發送給' + esc(who || '指定對象') + '。<br>實際收件人以發送當下的名單為準，送出前都可以取消。',
          ok: '預約'
        }).then(function (fd) {
          if (!fd) return;
          var link = { type: p.linkType, id: p.linkId, url: p.linkUrl };
          return busy(btn, Api.call('schedulePush', { audience: pushAudience(), title: p.title, text: p.text, link: link, sendAt: at })).then(function (res) {
            toast('已預約 ' + fmtDT(at) + ' 發送');
            S.push = pushDefaults();
            S.cache.scheduled = res.list;
            render();
          });
        }).catch(fail);
        return;
      }
      confirmSheet({
        title: '確定發送？',
        body: esc(who) + (n !== null && n !== undefined ? '，預計 <b>' + n + '</b> 人' : '') + '。<br>LINE 訊息送出後無法收回。',
        ok: '發送'
      }).then(function (fd) {
        if (!fd) return;
        var link = { type: p.linkType, id: p.linkId, url: p.linkUrl };
        return busy(btn, Api.call('push', { audience: pushAudience(), title: p.title, text: p.text, link: link })).then(function (res) {
          toast('已發送給 ' + res.sent + ' 人');
          S.push = pushDefaults();
          delete S.cache.pushLog;
          render();
        });
      }).catch(fail);
    },
    member: function (form, btn) {
      var fd = new FormData(form);
      var data = { id: fd.get('id'), role: fd.get('role'), title: formTitle(form), status: fd.get('disabled') === 'on' ? '停用' : '啟用' };
      if (fd.has('duesClass')) data.duesClass = fd.get('duesClass') || '';
      // 配偶資料有改才送：會員可能剛在自己的手機更新過，別用畫面上的舊資料蓋掉
      var old = (Array.isArray(S.cache.members) ? S.cache.members : []).filter(function (x) { return x.id === data.id; })[0];
      var sp = readSpouse(form);
      if (sp && !sameSpouse(sp, old || {})) data.spouse = sp;
      if (data.id === (S.me.member && S.me.member.id) && (roleLevel(data.role) < S.me.level || data.status === '停用')) {
        toast('為避免把自己鎖在外面，請到試算表修改自己的角色或狀態', 'error');
        return;
      }
      busy(btn, Api.call('updateMember', data)).then(function (m) {
        invalidate('dues:');
        delete S.cache.spouses;
        closeSheet();
        replaceMember(m);
        toast('已儲存');
        if (S.me.member && m.id === S.me.member.id) reloadAll();
      }).catch(fail);
    },
    phoneConsent: function (form, btn) {
      var ph = form.querySelector('input[name=phone]'), em = form.querySelector('input[name=email]');
      if (ph.disabled && !ph.getAttribute('data-locked')) { toast('請先把說明捲動到最後', 'error'); return; }
      var data = { phone: ph.checked, email: em.checked, version: PHONE_TERMS_VERSION };
      busy(btn, Api.call('phoneConsent', data)).then(function (me) {
        S.me = me;
        delete S.cache.directory;
        closeSheet();
        render();
        var shown = [data.phone ? '電話' : '', data.email ? 'Email' : ''].filter(Boolean);
        toast(shown.length ? '已儲存，通訊錄會顯示你的' + shown.join('、') : '已儲存，通訊錄不顯示你的電話與 Email');
      }).catch(fail);
    },
    dues: function (form, btn) {
      var fd = new FormData(form);
      var year = Number(fd.get('year'));
      var data = { year: year, memberId: fd.get('memberId'), paid: true, amount: fd.get('amount'), paidAt: fd.get('paidAt'), method: fd.get('method'), note: fd.get('note'), receipt: !!fd.get('receipt') };
      if (data.receipt && !(Number(data.amount) > 0)) { toast('要傳送收據，請先填金額', 'error'); form.elements.amount.focus(); return; }
      busy(btn, Api.call('setDues', data)).then(function (res) {
        var rc = res.receipt;
        delete res.receipt;
        S.cache['dues:' + year] = res;
        closeSheet();
        render();
        if (rc && rc.status !== 'sent') toast('已登錄。' + rc.message, 'error');
        else toast(rc ? '已登錄，電子收據已傳給本人' : '已登錄');
        if (S.me.member && data.memberId === S.me.member.id) Api.call('init').then(function (d) { S.me = d.me; }).catch(function () {});
      }).catch(fail);
    },
    joinRequest: function (form, btn) {
      var fd = new FormData(form);
      var name = String(fd.get('name') || '').trim(), phone = String(fd.get('phone') || '').trim();
      if (!name || !phone) { toast('請填寫姓名與手機', 'error'); return; }
      busy(btn, Api.call('bind', { name: name, phone: phone, note: '［認識我們頁面］' + (fd.get('note') || ''), request: true })).then(function (res) {
        if (res.status === 'bound') {
          return reloadAll().then(function () { go('home', true); if (!askFamily()) toast('你已經是會員，已完成綁定'); });
        }
        if (res.me) S.me = res.me;
        render();
        toast('已送出，我們會盡快和你聯絡');
      }).catch(fail);
    },
    updateMe: function (form, btn) {
      var fd = new FormData(form);
      var industry = fd.get('industrySel') === '__other' ? String(fd.get('industryOther') || '').trim() : (fd.get('industrySel') || '');
      var data = { company: fd.get('company'), industry: industry, email: fd.get('email'), birthday: fd.get('birthday') };
      busy(btn, Api.call('updateMe', data)).then(function (me) {
        S.me = me;
        delete S.cache.members;
        delete S.cache.directory;
        closeSheet();
        render();
        toast('資料已更新');
      }).catch(fail);
    },
    updateSpouse: function (form, btn) {
      var sp = readSpouse(form);
      if (!sp) { toast('請先選婚姻狀況', 'error'); return; }
      if (sp.married && !sp.name) { toast('請填配偶姓名', 'error'); form.elements.spouseName.focus(); return; }
      busy(btn, Api.call('updateSpouse', sp)).then(function (me) {
        S.me = me;
        delete S.cache.spouses; delete S.cache.members;
        closeSheet();
        render();
        toast('資料已更新');
      }).catch(fail);
    },
    doc: function (form, btn) {
      var fd = new FormData(form);
      var d = { id: fd.get('id') || '', title: String(fd.get('title') || '').trim(), category: fd.get('category'), url: String(fd.get('url') || '').trim(),
        description: fd.get('description'), audience: fd.get('audience'), status: fd.get('status') };
      if (!d.title) { toast('請填寫標題', 'error'); form.title.focus(); return; }
      if (!/^https:\/\//.test(d.url)) { toast('連結需以 https:// 開頭', 'error'); form.url.focus(); return; }
      busy(btn, Api.call('saveDoc', { doc: d })).then(function (res) {
        S.docs = res.docs || S.docs;
        go('docs', true);
        toast(d.id ? '文件已更新' : '文件已新增');
      }).catch(fail);
    },
    meeting: function (form, btn) { mtSave(form, btn, ''); },
    handover: function (form, btn) {
      var h = readHandover(form);
      if (!h.term) { toast('請填寫卸任年度', 'error'); form.term.focus(); return; }
      if (!h.archive.length && !h.changes.length) { toast('沒有要存檔或變更的資料', 'error'); return; }
      confirmSheet({
        title: '完成年度交接？',
        body: (h.archive.length ? '把 <b>' + h.archive.length + '</b> 位卸任幹部存進「' + esc(h.term) + '」年度的歷屆幹部。<br>' : '') +
          (h.changes.length ? '更新 <b>' + h.changes.length + '</b> 位會員的角色或職稱。' : '沒有會員的角色或職稱要變更。'),
        ok: '完成交接'
      }).then(function (fd) {
        if (!fd) return;
        return busy(btn, Api.call('handover', h)).then(function (res) {
          S.cache.members = res.members;
          delete S.cache.officers;
          delete S.cache.directory;
          toast('交接完成：存檔 ' + res.archived + ' 位、更新 ' + res.changed + ' 位' + (res.honors ? '，' + res.honors + ' 位加入歷屆會長／主席' : ''));
          go(res.honors ? 'officers/president' : 'me', true);
        });
      }).catch(fail);
    },
    vote: function (form, btn) {
      var fd = new FormData(form);
      var choices = fd.getAll('choice').map(Number);
      if (!choices.length) { toast('請至少選一個選項', 'error'); return; }
      var again = !!(S.cache['poll:' + fd.get('pollId')] || {}).myChoices;
      busy(btn, Api.call('vote', { pollId: fd.get('pollId'), choices: choices })).then(function (p) {
        S.cache['poll:' + p.id] = p;
        upsertPoll(p);
        render();
        toast(again ? '已更新你的選擇' : '已送出，謝謝你的回覆');
      }).catch(fail);
    },
    poll: function (form, btn) {
      var fd = new FormData(form);
      var x = {
        id: fd.get('id') || '', title: String(fd.get('title') || '').trim(), description: fd.get('description') || '',
        options: String(fd.get('options') || '').split(/\n/).map(function (o) { return o.trim(); }).filter(Boolean),
        multi: fd.get('multi') === 'on', audience: fd.get('audience') || '', deadline: fromInput(fd.get('deadline'))
      };
      if (!x.title) { toast('請填寫標題', 'error'); form.title.focus(); return; }
      if (x.options.length < 2) { toast('請至少填兩個選項（一行一個）', 'error'); form.options.focus(); return; }
      if (!x.id && x.deadline && Date.parse(x.deadline) <= Date.now()) { toast('截止時間要在現在之後', 'error'); return; }
      busy(btn, Api.call('savePoll', { poll: x, notify: fd.get('notify') === 'on' })).then(function (res) {
        S.cache['poll:' + res.poll.id] = res.poll;
        upsertPoll(res.poll);
        go('poll/' + res.poll.id, true);
        saveToast(x.id ? '調查已更新' : '調查已建立', res.push);
      }).catch(fail);
    },
    shop: function (form, btn) {
      var fd = new FormData(form);
      var d = { name: String(fd.get('name') || '').trim(), intro: fd.get('intro'), offer: fd.get('offer'), address: fd.get('address'), hours: fd.get('hours'), url: String(fd.get('url') || '').trim() };
      if (!d.name) { toast('請填寫商家名稱', 'error'); form.querySelector('[name="name"]').focus(); return; }
      busy(btn, Api.call('updateShop', d)).then(function (me) {
        S.me = me;
        delete S.cache.directory;
        closeSheet();
        render();
        toast('商家資料已儲存');
      }).catch(fail);
    },
    reqLink: function (form, btn) {
      var fd = new FormData(form);
      busy(btn, Api.call('handleRequest', { id: fd.get('id'), decision: 'link', memberId: fd.get('memberId'), notify: fd.get('notify') === 'on' }))
        .then(afterRequest).catch(fail);
    },
    reqCreate: function (form, btn) {
      var fd = new FormData(form);
      busy(btn, Api.call('handleRequest', { id: fd.get('id'), decision: 'create', role: fd.get('role'), title: formTitle(form), notify: fd.get('notify') === 'on' }))
        .then(afterRequest).catch(fail);
    }
  };

  /* ═════════════ 事件委派 ═════════════ */

  document.addEventListener('click', function (e) {
    var t = e.target;
    var ext = t.closest('a[data-ext]');
    if (ext) {
      e.preventDefault();
      Api.openExternal(ext.getAttribute('href'));
      return;
    }
    var tab = t.closest('[data-tab]');
    if (tab) {
      e.preventDefault();
      navDepth = 0;
      go(tab.getAttribute('data-tab'), true);
      return;
    }
    var nav = t.closest('a[data-nav]');
    if (nav) {
      e.preventDefault();
      go(nav.getAttribute('href').replace(/^#\//, ''));
      return;
    }
    var g = t.closest('[data-go]');
    if (g) {
      e.preventDefault();
      if (!$layer.hidden) closeSheet();
      go(g.getAttribute('data-go'), g.hasAttribute('data-replace')); // 分頁切換用 replace，返回鍵不會一頁頁退回
      return;
    }
    var a = t.closest('[data-act]');
    if (a && ACTS[a.getAttribute('data-act')]) {
      e.preventDefault();
      ACTS[a.getAttribute('data-act')](a, e);
    }
  });

  document.addEventListener('submit', function (e) {
    var form = e.target.closest('form[data-form]');
    if (!form) return;
    e.preventDefault();
    var fn = FORMS[form.getAttribute('data-form')];
    if (fn) fn(form, form.querySelector('[type=submit]'));
  });

  document.addEventListener('input', function (e) {
    var t = e.target;
    var f = t.getAttribute && t.getAttribute('data-filter');
    if (f === 'dir') {
      S.dirQuery = t.value;
      var box = document.getElementById('dir-list');
      if (box && Array.isArray(S.cache.directory)) box.innerHTML = directoryList(S.cache.directory);
      return;
    }
    if (f === 'walkin') {
      var wl = document.getElementById('walkin-list');
      if (wl && S.walkinCands) wl.innerHTML = walkinRows(S.walkinCands, t.value);
      return;
    }
    if (f === 'proxy') {
      var pl = document.getElementById('proxy-list');
      if (pl && S.proxyCands) pl.innerHTML = proxyRows(S.proxyCands, t.value);
      return;
    }
    if (f === 'mt') {
      S.mtQuery = t.value;
      var ml = document.getElementById('mt-list'), md = S.cache[mtKey()];
      if (ml && md && !md.__error) ml.innerHTML = mtBody(md, route());
      return;
    }
    if (f === 'audit') {
      S.auditQuery = t.value;
      var al = document.getElementById('audit-list');
      if (al && Array.isArray(S.cache.audit)) al.innerHTML = auditRows(S.cache.audit);
      return;
    }
    if (f === 'dues') {
      S.duesQuery = t.value;
      var dl = document.getElementById('dues-list'), dd = S.cache['dues:' + (S.duesYear || '')];
      if (!dd) Object.keys(S.cache).forEach(function (k) { if (k.indexOf('dues:') === 0) dd = S.cache[k]; });
      if (dl && dd && dd.members) dl.innerHTML = duesRows(dd);
      return;
    }
    if (f === 'ho') {
      var hq = t.value.trim().toLowerCase();
      document.querySelectorAll('.ho-row').forEach(function (row) {
        row.hidden = !!hq && row.getAttribute('data-name').toLowerCase().indexOf(hq) < 0;
      });
      return;
    }
    var hf = t.closest && t.closest('form[data-form="handover"]');
    if (hf) { hoSummary(hf); return; }
    if (f === 'sp') {
      S.spQuery = t.value;
      var spb = document.getElementById('sp-list');
      if (spb && S.cache.spouses && S.cache.spouses.list) spb.innerHTML = spouseList(S.cache.spouses);
      return;
    }
    if (f === 'mem') {
      S.memQuery = t.value;
      var mb = document.getElementById('mem-list');
      if (mb && Array.isArray(S.cache.members)) mb.innerHTML = memberRows(S.cache.members);
      return;
    }
    var pf = t.closest && t.closest('form[data-form="push"]');
    if (pf) {
      readPushForm(pf);
      var lp = document.getElementById('lp');
      if (lp) lp.innerHTML = linePreview(S.push);
      var c = document.getElementById('p-count');
      if (c) c.textContent = S.push.text.length;
      if (t.name === 'mode' || t.name === 'roles' || t.name === 'eventId' || t.name === 'eventId2' || t.name === 'pollId' || t.name === 'duesYear') refreshPushPreview();
    }
  });
  document.addEventListener('change', function (e) {
    if (e.target.hasAttribute && e.target.hasAttribute('data-mt-file')) { mtUpload(e.target); return; }
    if (/^(type|term|seq)$/.test(e.target.name || '') && e.target.closest('form[data-form="meeting"]')) { mtMetaChanged(e.target); return; }
    if (e.target.hasAttribute && e.target.hasAttribute('data-marital')) {
      var fam = e.target.closest('.spouse'), yes = e.target.value === '已婚', del = fam.querySelector('[data-spouse-del]');
      fam.querySelector('[data-spouse]').hidden = !yes;
      if (del) del.hidden = yes;
      return;
    }
    if (e.target.hasAttribute && e.target.hasAttribute('data-title')) {
      var to = e.target.form.elements.titleOther;
      to.hidden = e.target.value !== '__other';
      if (!to.hidden && !to.value) to.value = (e.target.querySelector('option[selected]') || {}).value || '';
      if (!to.hidden) to.focus();
    }
    var mform = e.target.closest && e.target.closest('form[data-form="member"], form[data-form="reqCreate"]');
    if (mform) {
      // 改角色時，職稱還是空的或是原角色的職稱，就跟著換成新角色的
      if (e.target.name === 'role' && mform.elements.title.tagName === 'SELECT') {
        var ts = mform.elements.title, prev = e.target.getAttribute('data-prev') || (e.target.querySelector('option[selected]') || {}).value || '';
        var tOf = function (r) { return ROLE_TO_TITLE[r] || r; }, want = tOf(e.target.value);
        if ((!ts.value || ts.value === tOf(prev)) && Array.prototype.some.call(ts.options, function (o) { return o.value === want; })) ts.value = want;
        e.target.setAttribute('data-prev', e.target.value);
      }
      if (mform.getAttribute('data-form') === 'member') refreshMemberDues(mform);
      return;
    }
    if (e.target.id === 'u-industry') {
      var ot = document.getElementById('u-industry-other');
      if (ot) { ot.hidden = e.target.value !== '__other'; if (!ot.hidden) ot.focus(); }
      return;
    }
    if (e.target.id === 'h-member') {
      var hform = e.target.closest('form'), v = e.target.value;
      var box = hform.querySelector('[data-other]');
      if (box) { box.hidden = v !== '__other'; if (!box.hidden) box.querySelector('input').focus(); }
      var m = (S.honorMembers || []).filter(function (x) { return x.id === v; })[0] || null;
      var auto = document.getElementById('h-auto');
      if (auto) auto.textContent = v ? honorAutoText(m) : '從會員名單選，會自動帶入會員編號與公司';
      return;
    }
    var hf = e.target.closest && e.target.closest('form[data-form="handover"]');
    if (hf) { hoSummary(hf); return; }
    if (e.target.id === 'agree-box') {
      var sb = e.target.closest('form').querySelector('button[type=submit]');
      if (sb) sb.disabled = !e.target.checked;
      return;
    }
    if (e.target.name === 'reply' && e.target.closest('form[data-form="register"], form[data-form="proxy"]')) {
      var rf = e.target.closest('form');
      rf.querySelectorAll('[data-reply]').forEach(function (el) { el.hidden = el.getAttribute('data-reply') !== e.target.value; });
      var sb = rf.querySelector('button[type=submit]');
      var isProxy = rf.getAttribute('data-form') === 'proxy';
      if (sb) sb.textContent = e.target.value === '請假' ? '送出請假' : isProxy ? (rf.regId.value ? '更新報名' : '代為報名') : '確認報名';
      return;
    }
    var pf = e.target.closest && e.target.closest('form[data-form="push"]');
    if (pf && (e.target.type === 'radio' || e.target.type === 'checkbox' || e.target.tagName === 'SELECT')) {
      readPushForm(pf);
      var lp = document.getElementById('lp');
      if (lp) lp.innerHTML = linePreview(S.push);
      refreshPushPreview();
    }
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !$layer.hidden) closeSheet(null);
  });
  window.addEventListener('hashchange', render);

  /* ═════════════ 啟動 ═════════════ */

  function bootScreen() {
    return '<div class="boot">' + logo('brand-logo big') + '<p>' + esc(CFG.ORG_NAME || '') + '</p><span class="spinner" aria-label="載入中"></span></div>';
  }
  function fatal(e) {
    var msg = e && e.message ? e.message : String(e);
    var hint = '';
    if (e && (e.code === 'NOT_CONFIGURED' || e.code === 'NO_SHEET' || e.code === 'NO_SPREADSHEET')) hint = '後端尚未設定完成，請通知秘書處。';
    $app.innerHTML = '<div class="boot">' + logo('brand-logo big') + '<p class="empty-title">無法開啟會員專區</p><p>' + esc(msg) + '</p>' +
      (hint ? '<p class="muted">' + hint + '</p>' : '') + '<button type="button" class="btn btn-primary" onclick="location.reload()">重新載入</button></div>';
  }

  function start() {
    window.__appStarted = true;
    $app.innerHTML = bootScreen();
    if (healStaleFiles()) return; // 拿到暫存的舊檔：重新下載後會自動重整
    Api.onRetry = function (action, n) { if (n === 1) toast('使用的人比較多，正在重試…'); };
    Api.init().then(function (info) {
      S.demo = info.demo;
      document.body.classList.toggle('is-demo', S.demo);
      if (info.deepLink) {
        var q = new URLSearchParams(location.search);
        q.delete('to');
        var qs = q.toString();
        history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + '#/' + info.deepLink);
      }
      // 先用這支手機上次的資料畫出畫面，背景再更新（開啟時不用等伺服器）
      var cached = loadInitCache();
      if (cached) {
        applyInit(cached);
        S.stale = true;
        S.ready = true;
        document.body.classList.add('is-ready');
        render();
      }
      return Promise.all([Api.call('init'), Api.friendship()]);
    }).then(function (r) {
      var wasStale = S.stale;
      applyInit(r[0], wasStale);
      saveInitCache(r[0]);
      S.friend = r[1];
      S.stale = false;
      S.ready = true;
      document.body.classList.add('is-ready');
      render();
    }).catch(function (e) {
      if (S.ready && S.stale) {
        S.stale = false;
        render();
        toast((e && e.message ? e.message : '連不上伺服器') + '（目前顯示的是上次的資料）', 'error');
        return;
      }
      fatal(e);
    });
  }

  start();
})();
