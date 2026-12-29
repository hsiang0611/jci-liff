/**
 * mock.js — 示範模式的假後端
 *
 * 行為與 Apps Script 後端一致（可見等級、報名名額、推播對象計算、權限檢查），
 * 只是資料存在記憶體，重新整理就會還原。正式上線時不會用到這個檔案。
 */
window.Mock = (function () {
  'use strict';

  var DAY = 86400000;
  var ROC = new Date().getFullYear() - 1911;
  var P = function (d, e, n, r, p, m, f, x, g) {
    return { directory: d, eventManage: e, newsManage: n, viewRegs: r, push: p, memberManage: m, duesManage: f, regProxy: x || 0, meetingManage: g || 0 };
  };
  var ROLES = [
    { role: '會長', level: 90, desc: '可管理會員、活動、消息、會費並發送推播', perms: P(1, 1, 1, 1, 1, 1, 1, 0, 1) },
    { role: '秘書長', level: 90, desc: '會務總管：可管理會員、活動、消息、會費、代為報名並發送推播', perms: P(1, 1, 1, 1, 1, 1, 1, 1, 1) },
    { role: '管理員', level: 90, desc: '秘書處、系統管理者（不算幹部）', perms: P(1, 1, 1, 1, 1, 1, 1, 1, 1) },
    { role: '財務長', level: 80, desc: '登錄會費；可發布活動與消息、看報名名單', perms: P(1, 1, 1, 1, 0, 0, 1) },
    { role: '副會長', level: 80, desc: '可發布活動與消息、看報名名單', perms: P(1, 1, 1, 1, 0, 0, 0) },
    { role: '理事', level: 75, desc: '可發布活動與消息、看報名名單', perms: P(1, 1, 1, 1, 0, 0, 0) },
    { role: '監事', level: 75, desc: '可發布活動與消息、看報名名單', perms: P(1, 1, 1, 1, 0, 0, 0) },
    { role: '法制顧問', level: 70, desc: '可發布活動與消息、看報名名單', perms: P(1, 1, 1, 1, 0, 0, 0) },
    { role: '幹部', level: 70, desc: '主委等其他幹部', perms: P(1, 1, 1, 1, 0, 0, 0) },
    { role: '會員', level: 50, desc: '正式會員', perms: P(1, 0, 0, 0, 0, 0, 0) },
    { role: '特友', level: 40, desc: '特友會', perms: P(1, 0, 0, 0, 0, 0, 0) },
    { role: '預備會員', level: 20, desc: '新朋友、輔導入會中', perms: P(0, 0, 0, 0, 0, 0, 0) },
    { role: '訪客', level: 0, desc: '未綁定的 LINE 使用者', perms: P(0, 0, 0, 0, 0, 0, 0) }
  ];
  ROLES.forEach(function (r) { for (var k in r.perms) r.perms[k] = !!r.perms[k]; });
  var BY = {};
  ROLES.forEach(function (r) { BY[r.role] = r; });
  // 算不算幹部：等級在「幹部」以上，管理員除外（與後端 loadRoles_ 相同）
  ROLES.forEach(function (r) { r.officer = r.role !== '管理員' && r.level > 0 && r.level >= BY['幹部'].level; });
  /** 幹部名單用的職稱（與後端 officerTitle_ 相同） */
  var GENERAL_TITLES = ['前會長', '會友', '新會友', '見習會友', '青商二代', 'OB會友'];
  function officerTitle(m) {
    var t = m.title || '', tr = BY[t];
    if (t && GENERAL_TITLES.indexOf(t) < 0 && (!tr || tr.officer)) return t;
    return BY[m.role] && BY[m.role].officer ? m.role : '';
  }
  function levelLabel(lv) {
    var names = ROLES.filter(function (r) { return r.level === lv; }).map(function (r) { return r.role; });
    return names.join('、') + (ROLES.some(function (r) { return r.level > lv; }) ? '以上' : '');
  }

  var IDENTITY = {
    '會長': { uid: 'U-demo-01', name: 'Chien-Hung' },
    '秘書長': { uid: 'U-demo-02', name: '怡君' },
    '財務長': { uid: 'U-demo-12', name: '書豪' },
    '理事': { uid: 'U-demo-04', name: '宜蓁 Ivy' },
    '會員': { uid: 'U-demo-05', name: '志豪' },
    '特友': { uid: 'U-demo-07', name: '國明' },
    '預備會員': { uid: 'U-demo-08', name: 'Tina' },
    '訪客': { uid: 'U-demo-guest', name: 'LINE 使用者' }
  };

  // 與「類別」工作表相同：類型、名稱、顏色、計入例會出席
  var CATS = [
    ['活動', '例會', '#0567B1', true], ['活動', '理監事會', '#4B4FA8'], ['活動', '籌備會', '#6E7B8B'], ['活動', '友會交接', '#8E5BB5'],
    ['活動', '訓練', '#1B8A5A'], ['活動', '公益服務', '#E8590C'], ['活動', '聯誼', '#C2407A'], ['活動', '國際交流', '#0E8C8C'], ['活動', '其他', '#8A94A3'],
    ['消息', '會務公告', '#0567B1'], ['消息', '活動花絮', '#E8590C'], ['消息', '會員動態', '#1B8A5A'], ['消息', '國際青商', '#0E8C8C'], ['消息', '其他', '#8A94A3'],
    ['文件', '章程規章'], ['文件', '會議紀錄'], ['文件', '行事曆'], ['文件', '表單'], ['文件', '簡報資料'], ['文件', '其他']
  ];
  function catNames(t) { return CATS.filter(function (c) { return c[0] === t; }).map(function (c) { return c[1]; }); }
  function catColors(t) { var o = {}; CATS.forEach(function (c) { if (c[0] === t && c[2]) o[c[1]] = c[2]; }); return o; }
  function pickCat(t, v) { var n = catNames(t); return n.indexOf(v) >= 0 ? v : '其他'; }
  var EVENT_CATS = catNames('活動'), NEWS_CATS = catNames('消息'), DOC_CATS = catNames('文件');
  var MEETING_CATS = CATS.filter(function (c) { return c[3]; }).map(function (c) { return c[1]; });
  var REQUIREMENTS = [
    { role: '預備會員', name: '例會出席', categories: ['例會'], need: 3, desc: '出席例會 3 次' },
    { role: '預備會員', name: '公益服務', categories: ['公益服務'], need: 1, desc: '參加公益服務 1 次' },
    { role: '預備會員', name: '訓練課程', categories: ['訓練'], need: 1, desc: '參加訓練 1 次' }
  ];
  var TITLE_ORDER = ['會長', '直前會長', '秘書長', '副秘書長', '財務長', '副財務長', '副會長', '常務理事', '理事', '常務監事', '監事會召集人', '監事', '法制顧問', '法律顧問', '執行長', '主任委員', '主委', '副主委', '委員', '顧問', '特友會長'];
  var INDUSTRIES = ['營造工程', '製造業', '餐飲', '零售批發', '金融保險', '不動產', '醫療保健', '教育', '資訊科技', '設計行銷', '運輸物流', '農林漁牧', '法律會計', '服務業', '其他'];

  var db, current = '會長', friend = {};

  var CN = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'];
  function monthOf(days) { return CN[new Date(Date.now() + days * DAY).getMonth() + 1]; }
  function at(days, h, m) {
    var d = new Date();
    d.setHours(h, m || 0, 0, 0);
    return new Date(d.getTime() + days * DAY).toISOString();
  }
  /** 會務報告用的「11/6(五) 16:00」 */
  function afDate(days, h, mi) {
    var d = new Date(at(days, h, mi));
    return (d.getMonth() + 1) + '/' + d.getDate() + '(' + '日一二三四五六'.charAt(d.getDay()) + ') ' + (h < 10 ? '0' : '') + h + ':' + (mi < 10 ? '0' : '') + mi;
  }
  function err(code, msg) {
    var e = new Error(msg);
    e.code = code;
    return e;
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function uid4() { return Math.random().toString(16).slice(2, 6).toUpperCase(); }
  function normPhone(v) {
    var s = String(v || '').replace(/\D/g, '');
    if (s.indexOf('886') === 0 && s.length === 12) s = '0' + s.slice(3);
    if (s.length === 9 && s[0] === '9') s = '0' + s;
    return s;
  }
  function normName(v) { return String(v || '').replace(/[\s　]+/g, ''); }

  function seed() {
    var thisMonth = new Date().getMonth() + 1;
    var m = function (id, name, phone, role, title, company, year, uid, industry, bday) {
      return { id: id, name: name, phone: phone, role: role, title: title, company: company, industry: industry || '', email: '',
        birthday: bday || '', joinYear: year, status: '啟用', lineUid: uid || '', lineName: '', boundAt: uid ? at(-60, 10) : '',
        phoneConsent: (uid && id !== 'M001' && id !== 'M008') ? at(-50, 10) : '',
        emailConsent: (uid && ['M002', 'M004', 'M006'].indexOf(id) >= 0) ? at(-40, 10) : '', calKey: '' };
    };
    var md = function (d) { return '1990-' + (thisMonth < 10 ? '0' : '') + thisMonth + '-' + (d < 10 ? '0' : '') + d; };
    db = {
      members: [
        m('M001', '王建宏', '0912000001', '會長', '會長', '建宏營造有限公司', '2016', 'U-demo-01', '營造工程', '1988-03-12'),
        m('M002', '陳怡君', '0912000002', '秘書長', '秘書長', '怡君會計師事務所', '2019', 'U-demo-02', '法律會計', md(new Date().getDate())),
        m('M012', '周書豪', '0912000012', '財務長', '財務長', '書豪記帳士事務所', '2019', 'U-demo-12', '法律會計', '1989-08-18'),
        m('M003', '李承翰', '0912000003', '副會長', '副會長', '承翰汽車美容', '2018', 'U-demo-03', '服務業', '1990-07-08'),
        m('M004', '蔡宜蓁', '0912000004', '理事', '理事', '蓁好烘焙坊', '2020', 'U-demo-04', '餐飲', md(21)),
        m('M013', '楊淑芬', '0912000013', '監事', '常務監事', '淑芬中醫診所', '2017', '', '醫療保健', ''),
        m('M014', '何承恩', '0912000014', '法制顧問', '法制顧問', '承恩法律事務所', '2015', '', '法律會計', '1986-02-14'),
        m('M005', '林志豪', '0912000005', '會員', '會友', '志豪水電行', '2022', 'U-demo-05', '營造工程', '1993-11-20'),
        m('M006', '吳佩珊', '0912000006', '幹部', '公關主委', '珊珊花藝', '2023', 'U-demo-06', '零售批發', md(5)),
        m('M007', '黃國明', '0912000007', '特友', '特友會長', '國明茶行', '2008', 'U-demo-07', '零售批發', '1975-05-30'),
        m('M008', '張雅婷', '0912000008', '預備會員', '見習會友', '雅婷設計工作室', '2026', 'U-demo-08', '設計行銷', ''),
        m('M009', '鄭凱文', '0912000009', '會員', '', '凱文咖啡', '2024', '', '餐飲', '1995-01-05'),
        m('M010', '劉家瑋', '0912000010', '會員', '青商二代', '家瑋保險經紀', '2021', '', '金融保險', ''),
        m('M011', '許文彥', '0912000011', '特友', 'OB主席', '文彥土地代書', '2009', 'U-demo-11', '不動產', '1979-09-09')
      ],
      officers: [
        ['2025', '黃國明', '特友', '會長'], ['2025', '王建宏', '副會長', '副會長'], ['2025', '陳怡君', '秘書長', '秘書長'], ['2025', '李承翰', '財務長', '財務長'], ['2025', '許文彥', '特友', '監事'],
        ['2024', '許文彥', '特友', '會長'], ['2024', '黃國明', '特友', '直前會長'], ['2024', '王建宏', '秘書長', '秘書長'], ['2024', '蔡宜蓁', '幹部', '公關主委']
      ].map(function (r) { return { term: r[0], name: r[1], role: r[2], title: r[3], memberId: '' }; }),
      // 歷屆會長、歷屆主席（示範：秘書處在試算表補的資料；會員的會員編號、公司是下拉選取後自動帶入的）
      presidents: [
        ['民國76年', '1', '李正雄', '', '正雄營造', '創會會長'], ['2008', '22', '黃國明', 'M007', '國明茶行', ''], ['2009', '23', '許文彥', 'M011', '文彥土地代書', ''],
        ['2016', '30', '陳志明', '', '', ''], ['2017', '31', '林建宏', '', '', ''], ['2018', '32', '張家豪', '', '', ''], ['2019', '33', '吳俊傑', '', '', ''],
        ['2020', '34', '劉冠宇', '', '', '疫情線上交接'], ['2021', '35', '蘇柏翰', '', '', ''], ['2022', '36', '鄭宇翔', '', '', ''], ['2023', '37', '楊明哲', '', '', ''],
        ['2024', '38', '陳柏宇', '', '', ''], ['2025', '39', '林冠廷', '', '', '']
      ].map(function (r) { return { term: r[0], termNo: r[1], name: r[2], memberId: r[3], company: r[4], note: r[5] }; }),
      chairs: [
        ['2020', '趙信義', '', '', ''], ['2021', '錢文華', '', '', ''], ['2022', '孫立德', '', '', ''],
        ['2023', '許文彥', 'M011', '文彥土地代書', ''], ['2024', '黃國明', 'M007', '國明茶行', ''], ['2025', '李承翰', 'M003', '承翰汽車美容', '']
      ].map(function (r) { return { term: r[0], termNo: '', name: r[1], title: '', memberId: r[2], company: r[3], note: r[4] }; }),
      scheduled: [
        { id: 'S1', sendAt: at(4, 9), audienceLabel: '會員以上', audience: { mode: 'minRole', role: '會員' }, title: '例會提醒：後天晚上 7 點', text: '請記得穿會服，18:30 開始報到用餐。',
          status: '待發送', sentAt: '', result: '', createdBy: '陳怡君', createdAt: at(-1, 15) },
        { id: 'S0', sendAt: at(-3, 9), audienceLabel: '全體已綁定會員', audience: { mode: 'all' }, title: '颱風假：本週例會延期', text: '', status: '已發送', sentAt: at(-3, 9, 4), result: '已發送 9 人', createdBy: '王建宏', createdAt: at(-4, 22) }
      ],
      polls: [
        { id: 'P1', title: '十二月聯誼晚會日期', description: '請勾選可以出席的日期（可複選），票數最多的日期會在下次理監事會確認。', options: ['12/5（六）晚上', '12/12（六）晚上', '12/19（六）晚上'],
          multi: true, audience: '會員', deadline: at(6, 23, 59), status: '開放', createdBy: '吳佩珊', createdAt: at(-2, 10) },
        { id: 'P2', title: '尾牙地點', description: '預算每桌 12,000 元以內。', options: ['港區海鮮餐廳', '大肚山景觀餐廳', '會館外燴'],
          multi: false, audience: '會員', deadline: at(12, 23, 59), status: '開放', createdBy: '陳怡君', createdAt: at(-1, 20) },
        { id: 'P0', title: '會服顏色', description: '', options: ['深藍', '白色', '淺灰'], multi: false, audience: '會員', deadline: at(-20, 23, 59), status: '開放', createdBy: '吳佩珊', createdAt: at(-35, 10) }
      ],
      votes: [],
      events: [
        ev('E1', monthOf(5) + '月份月例會', '例會', at(5, 19), at(5, 21, 30), '龍井區公所 3 樓禮堂', '會員', at(3, 23, 59), 0, '會員免費，眷屬每位 300 元',
          '本月例會邀請台中港務分公司分享港區產業發展。\n\n18:30 報到用餐\n19:00 例會開始\n20:00 專題演講\n21:30 散會\n\n請穿著會服。'),
        ev('E2', '麗水漁港淨灘公益服務', '公益服務', at(11, 8), at(11, 11, 30), '麗水漁港南側沙灘', '訪客', at(9, 18), 60, '免費',
          '歡迎會友攜家帶眷，也歡迎朋友一起來！手套、夾子、垃圾袋由本會準備，請自備水壺與防曬。\n集合地點：漁港停車場。'),
        ev('E3', '第 11 次理監事會議', '理監事會', at(2, 19, 30), at(2, 21), '會館會議室', '幹部', '', 0, '',
          '議程：年度會員大會籌備、預算追加、新會員入會審查。'),
        ev('E4', '創業經驗分享：從夜市攤到連鎖店', '訓練', at(18, 14), at(18, 17), '龍井區農會 2 樓教室', '預備會員', at(16, 12), 40, '每位 200 元',
          '邀請連鎖餐飲創辦人分享展店心法，現場有 Q&A。'),
        ev('E5', '年度會員大會暨會長交接', '例會', at(46, 17, 30), at(46, 21), '台中港區飯店宴會廳', '預備會員', at(35, 23, 59), 220, '每位 1,200 元',
          '一年一度的大會，歡迎眷屬一同參加。'),
        ev('E6', monthOf(-16) + '月份月例會', '例會', at(-16, 19), at(-16, 21, 30), '龍井區公所 3 樓禮堂', '會員', '', 0, '', '', '', 'https://photos.app.goo.gl/demo-meeting'),
        ev('E7', '中秋聯誼烤肉', '聯誼', at(-30, 17), at(-30, 21), '竹坑南寮登山步道入口廣場', '訪客', '', 0, '', '', '', 'https://photos.app.goo.gl/demo-bbq'),
        ev('E9', '今天：會務幹部交流茶會', '聯誼', at(0, new Date().getHours(), 0), at(0, Math.min(23, new Date().getHours() + 2), 0), '會館', '會員', '', 0, '免費', '示範掃碼報到用：活動進行中，可以在活動頁開啟報到 QR。'),
        ev('E8', '國際青商週：日本姊妹會來訪接待', '國際交流', at(60, 10), at(60, 16), '待定', '會員', '', 0, '', '草稿，行程確認中。', '草稿'),
        ev('E10', '九月份淨灘', '公益服務', at(-45, 8), at(-45, 11), '麗水漁港南側沙灘', '訪客', '', 0, '免費', ''),
        ev('E11', '大甲青商會長交接典禮', '友會交接', at(9, 17), at(9, 21), '大甲區體育館', '會員', at(6, 23, 59), 0, '友會邀請，請著正式會服', '本會組團前往祝賀，可共乘。'),
        ev('E12', '年度會員大會籌備會', '籌備會', at(3, 20), at(3, 21, 30), '會館會議室', '幹部', '', 0, '', '分工：場地、節目、報到、攝影。')
      ],
      regs: [],
      docs: [
        { id: 'D1', title: '龍井國際青年商會章程', category: '章程規章', url: 'https://drive.google.com/file/d/demo-charter', description: '2025 年會員大會修訂版', audience: '會員', status: '發布', createdBy: '陳怡君', updatedAt: at(-40, 10) },
        { id: 'D2', title: '會員權利義務須知', category: '章程規章', url: 'https://drive.google.com/file/d/demo-rights', description: '', audience: '預備會員', status: '發布', createdBy: '陳怡君', updatedAt: at(-40, 10) },
        { id: 'D3', title: '第 10 次理監事會議紀錄', category: '會議紀錄', url: 'https://drive.google.com/file/d/demo-minutes-10', description: '含預算追加決議', audience: '幹部', status: '發布', createdBy: '陳怡君', updatedAt: at(-12, 10) },
        { id: 'D4', title: '2026 年度行事曆', category: '行事曆', url: 'https://drive.google.com/file/d/demo-calendar', description: '例會、理監事會、公益服務日期', audience: '訪客', status: '發布', createdBy: '陳怡君', updatedAt: at(-200, 10) },
        { id: 'D5', title: '會服訂購單', category: '表單', url: 'https://forms.gle/demo-uniform', description: '11/30 截止', audience: '會員', status: '發布', createdBy: '吳佩珊', updatedAt: at(-3, 10) },
        { id: 'D6', title: '入會申請書', category: '表單', url: 'https://drive.google.com/file/d/demo-join', description: '請列印填寫後交給秘書處', audience: '訪客', status: '發布', createdBy: '陳怡君', updatedAt: at(-100, 10) }
      ],
      // 會議紀錄（示範：一場已開完的理事會、一場待開的理事會議程、一場去年的會員大會）
      meetings: [
        { id: 'MT1', year: ROC, term: 30, seq: 11, type: '理事會', title: '第三十屆第十一次理事會', date: at(-6, 20), location: '會館會議室', chair: '會長 王建宏', host: '秘書長 陳怡君', recorder: '秘書處',
          present: '王建宏、陳怡君、周書豪、蔡宜蓁、李承翰、吳佩珊、林志豪、張雅婷、黃國明', observers: '許文彥、陳冠宇', expected: '11', actual: '9', note: '',
          fileUrl: 'https://drive.google.com/file/d/demo-minutes-11/view', fileName: '第30屆第11次理事會會議紀錄.pdf', audience: '會員', status: '發布', createdBy: '陳怡君', updatedAt: at(-5, 10) },
        { id: 'MT2', year: ROC, term: 30, seq: 12, type: '理事會', title: '第三十屆第十二次理事會', date: at(20, 20), location: '會館會議室', chair: '會長 王建宏', host: '秘書長 陳怡君', recorder: '秘書處',
          present: '', observers: '', expected: '11', actual: '', note: '', fileUrl: '', fileName: '', audience: '會員', status: '發布', createdBy: '陳怡君', updatedAt: at(-1, 15),
          affairs: [{ d: afDate(23, 17, 0), c: '兄弟會會長交接\n暨理監事宣誓就職典禮', p: '示範宴會館\n(示範市示範區示範路二段 88 號)', h: '示範國際青年商會' },
            { d: afDate(27, 18, 30), c: '青商家庭歲末聯歡', p: '會館一樓', h: '龍井國際青年商會' }] },
        { id: 'MT3', year: ROC - 1, term: 29, seq: 2, type: '會員大會', title: '第二十九屆第二次會員大會', date: at(-330, 18, 30), location: '龍井區公所 3 樓禮堂', chair: '會長 黃國明', host: '秘書長 王建宏', recorder: '秘書處',
          present: '', observers: '', expected: '38', actual: '31', note: '', fileUrl: 'https://drive.google.com/file/d/demo-ga-29/view', fileName: '', audience: '會員', status: '發布', createdBy: '王建宏', updatedAt: at(-320, 10) },
        { id: 'MT4', year: ROC, term: 30, seq: 1, type: '籌備會', title: '第三十一屆第一次會長交接典禮籌備會', date: at(-12, 20), location: '會館會議室', chair: '交接籌備會總幹事 蔡宜蓁', host: '秘書長 陳怡君', recorder: '秘書處',
          present: '', observers: '', expected: '', actual: '', note: '', fileUrl: '', fileName: '', audience: '幹部', status: '草稿', createdBy: '陳怡君', updatedAt: at(-12, 22) },
        { id: 'MT5', year: ROC, term: 30, seq: 10, type: '理事會', title: '第三十屆第十次理事會', date: at(-36, 20), location: '會館會議室', chair: '會長 王建宏', host: '秘書長 陳怡君', recorder: '秘書處',
          present: '', observers: '', expected: '11', actual: '10', note: '', fileUrl: '', fileName: '', audience: '會員', status: '發布', createdBy: '陳怡君', updatedAt: at(-35, 10) },
        { id: 'MT6', year: ROC - 1, term: 29, seq: 11, type: '理事會', title: '第二十九屆第十一次理事會', date: at(-370, 20), location: '會館會議室', chair: '會長 黃國明', host: '秘書長 王建宏', recorder: '秘書處',
          present: '', observers: '', expected: '11', actual: '9', note: '', fileUrl: '', fileName: '', audience: '會員', status: '發布', createdBy: '王建宏', updatedAt: at(-369, 10) },
        { id: 'MT7', year: ROC, term: 30, seq: 2, type: '監事會', title: '第三十屆第二次監事會', date: at(-40, 19, 30), location: '會館會議室', chair: '監事會召集人 許文彥', host: '', recorder: '秘書處',
          present: '許文彥、楊淑芬、陳冠宇', observers: '財務長 周書豪', expected: '3', actual: '3', note: '', fileUrl: '', fileName: '', audience: '會員', status: '發布', createdBy: '陳怡君', updatedAt: at(-39, 10) }
      ],
      motions: [
        { id: 'MO1', meetingId: 'MT1', no: '一', subject: '提請通過參加鳳山兄弟會交接典禮時間、地點、經費討論案', proposer: '理事 蔡宜蓁', seconder: '副會長 李承翰',
          explain: '依鳳山兄弟會來函辦理', method: '1. 時間：' + (ROC) + ' 年 11 月 6 日(五)17:00\n2. 地點：和樂宴會館-鳳山店\n3. 經費：由兄弟友好委員會項下匯撥車資新台幣 $18,000 元\n4. 集合時間：12:00，本會會館', resolution: '照說明及辦法通過' },
        { id: 'MO2', meetingId: 'MT1', no: '二', subject: '提請通過舉辦「共識營」活動討論案', proposer: '理事 吳佩珊', seconder: '副會長 李承翰',
          explain: '為凝聚會務團隊向心力及找尋共同核心價值，特別舉辦此課程', method: '1. 日期：12 月 27 日(日)\n2. 時間：08:00–17:00\n3. 經費：由新任會長財開', resolution: '照說明及辦法討論後通過' },
        { id: 'MO3', meetingId: 'MT1', no: '三', subject: '提請通過優秀社會青年申請入會見習資格審核案', proposer: '理事 林志豪', seconder: '副會長 李承翰',
          explain: '依本會章程辦理', method: '1. 繳交見習會費 $3,000 元始得成為本會見習會友\n2. 見習滿三個月並參加三次例會得申請加入本會成為正式會員', resolution: '通過，共 3 位',
          table: '姓名｜任職公司｜出生年次｜地址｜推薦人\n申請人甲｜示範人壽｜84｜台中市龍井區示範路 95 巷 11 號｜林志豪\n申請人乙｜示範餐飲｜81｜台中市沙鹿區示範五路 28 號｜蔡宜蓁\n申請人丙｜示範茶飲｜78｜台中市清水區示範路 603 巷 12 號｜蔡宜蓁' },
        { id: 'MO4', meetingId: 'MT1', no: '四', subject: '提請通過「青商家庭中秋聯歡晚會」活動經費收支審核案', proposer: '財務長 周書豪', seconder: '副會長 李承翰',
          explain: '1. 依第九次理事會會議紀錄案由（二）決議辦理\n2. 收支明細及贊助名單詳如附件四、附件五', method: '結餘款 $43,333 元撥入「青商夫人姑爺聯誼」活動使用', resolution: '照辦法通過' },
        { id: 'MO5', meetingId: 'MT1', no: '臨時一', subject: '年終聚餐日期與地點', proposer: '會長 王建宏', seconder: '',
          explain: '', method: '', resolution: '12/20 中午於會館外燴，每人 500 元' },
        { id: 'MO6', meetingId: 'MT2', no: '一', subject: '提請通過第三十屆第十一次理事會會議紀錄', proposer: '理事 蔡宜蓁', seconder: '副會長 李承翰', explain: '如附件一', method: '', resolution: '' },
        { id: 'MO7', meetingId: 'MT2', no: '二', subject: '提請通過 12 月份財務收支審核案', proposer: '財務長 周書豪', seconder: '副會長 李承翰', explain: '如附件二', method: '', resolution: '' },
        { id: 'MO8', meetingId: 'MT2', no: '三', subject: '提請通過次年度會員大會時間、地點討論案', proposer: '秘書長 陳怡君', seconder: '副會長 李承翰', explain: '依章程於每年 1 月召開', method: '1. 時間：1 月第三週（六）18:30\n2. 地點：龍井區公所 3 樓禮堂\n3. 經費：餐費由年度預算支應', resolution: '' },
        { id: 'MO9', meetingId: 'MT3', no: '一', subject: '提請通過上年度決算與本年度預算案', proposer: '財務長 李承翰', seconder: '監事 許文彥', explain: '決算、預算表如附件', method: '', resolution: '無異議通過' },
        { id: 'MO10', meetingId: 'MT3', no: '二', subject: '提請通過章程第 12 條會費修正案', proposer: '秘書長 王建宏', seconder: '理事 蔡宜蓁', explain: '基本會員年費調整為 14,000 元', method: '自次年度起適用', resolution: '出席 31 人，贊成 28 人，通過' },
        { id: 'MO11', meetingId: 'MT4', no: '一', subject: '會長交接典禮各組工作內容請討論案', proposer: '', seconder: '', explain: '1. 接待組：負責接待友會會友、長官及來賓\n2. 攝影組：負責所有活動之照相攝影\n3. 佈置組：場地佈置、花籃擺設', method: '', resolution: '照說明後通過' },
        { id: 'MO12', meetingId: 'MT5', no: '一', subject: '提請通過「青商家庭中秋聯歡晚會」活動時間、地點、經費討論案', proposer: '理事 張雅婷', seconder: '副會長 李承翰', explain: '依年度計畫辦理', method: '1. 時間：9 月第二週（六）18:00\n2. 地點：會館\n3. 經費：由中秋晚會預算項下支應', resolution: '照說明及辦法通過' },
        { id: 'MO13', meetingId: 'MT5', no: '二', subject: '提請通過 9 月份財務收支審核案', proposer: '財務長 周書豪', seconder: '副會長 李承翰', explain: '如附件', method: '', resolution: '照說明通過' },
        { id: 'MO14', meetingId: 'MT6', no: '一', subject: '提請通過第三十屆理監事提名名單', proposer: '理事 王建宏', seconder: '副會長 蔡宜蓁', explain: '依章程由提名委員會提出', method: '提交會員大會選舉', resolution: '照辦法通過' },
        { id: 'MO15', meetingId: 'MT7', no: '一', subject: '上半年度財務查核報告', proposer: '監事會召集人 許文彥', seconder: '', explain: '查核 1–6 月收支憑證', method: '', resolution: '帳目核對無誤，請財務長於理事會報告' }
      ],
      news: [
        nw('N1', '2027 年度會費繳交通知', '會務公告', '2027 年度會費每位 6,000 元，請於 12 月 31 日前繳交。\n\n轉帳：土地銀行龍井分行\n戶名：龍井國際青年商會\n\n也可在例會現場交給財務長。', '會員', true, -2),
        nw('N2', '第 11 屆理監事選舉公告', '會務公告', '登記期間至 11 月 15 日止，請向秘書處索取登記表。', '會員', false, -5),
        nw('N3', '十月淨灘成果：清出 180 公斤垃圾', '活動花絮', '感謝 32 位會友與眷屬參加，共清出 180 公斤垃圾，其中寶特瓶 46 公斤。下一場淨灘已開放報名！', '訪客', false, -9),
        nw('N4', '恭喜蔡宜蓁理事獲選青商總會傑出青年企業家', '會員動態', '蔡宜蓁理事經營蓁好烘焙坊八年，堅持使用在地小麥，獲選本屆傑出青年企業家。', '訪客', false, -14),
        nw('N5', '理監事會議程與預算表', '會務公告', '附件已寄到理監事信箱，請會前詳閱。', '幹部', false, -1),
        nw('N6', 'JCI 世界大會開放報名', '國際青商', '今年世界大會報名已開放，有興趣的會友請洽國際事務主委。', '訪客', false, -20)
      ],
      requests: [
        { id: 'Q1', name: '許志明', phone: '0937555123', lineUid: 'U-demo-req', lineName: 'Jimmy', note: '去年參加過淨灘，想入會', status: '待審核', createdAt: at(-1, 21, 12) }
      ],
      pushlog: [
        { time: at(-2, 9, 5), sender: '陳怡君', audience: '會員以上', title: '2027 年度會費繳交通知', content: '', recipients: 9, result: 'OK' },
        { time: at(-6, 18, 0), sender: '系統排程', audience: '「十月份月例會」報名者', title: '明日活動提醒', content: '', recipients: 21, result: 'OK' },
        { time: at(-10, 12, 30), sender: '王建宏', audience: '所有加入官方帳號的好友', title: '淨灘活動招募', content: '', recipients: 34, result: 'OK' }
      ],
      quota: { limit: 200, used: 64 }
    };
    // 示範報名資料
    var names = ['李承翰', '吳佩珊', '黃國明', '鄭凱文', '劉家瑋', '許文彥', '王建宏', '陳怡君'];
    names.forEach(function (n, i) {
      var mem = db.members.filter(function (x) { return x.name === n; })[0];
      addReg('E1', mem, i % 3 === 0 ? 2 : 1, i === 1 ? '吃素' : '');
      if (i < 6) addReg('E2', mem, i % 2 === 0 ? 3 : 1, '');
      if (i < 5) addReg('E6', mem, 1, '', at(-16, 18, 40 + i));
      if (i < 4) addReg('E9', mem, 1, '', i < 2 ? at(0, new Date().getHours(), 5 + i) : '');
    });
    // 理監事會：兩位請假
    addReg('E3', db.members[0], 1, '');
    addReg('E3', db.members[1], 1, '');
    db.regs.push({ id: 'R-leave1', eventId: 'E3', memberId: 'M003', name: '李承翰', phone: '0912000003', lineUid: 'U-demo-03', count: 1, note: '出差台北', status: '請假', attended: '', checkinBy: '', registeredBy: '陳怡君', createdAt: at(-1, 9) });
    // 林志豪上個月例會請假
    db.regs.push({ id: 'R-leave2', eventId: 'E6', memberId: 'M005', name: '林志豪', phone: '0912000005', lineUid: 'U-demo-05', count: 1, note: '家裡有事', status: '請假', attended: '', checkinBy: '', createdAt: at(-17, 9) });
    for (var g = 0; g < 9; g++) {
      db.regs.push({ id: 'R-g' + g, eventId: 'E2', memberId: '', name: '來賓' + (g + 1), phone: '09330000' + (10 + g), lineUid: 'U-guest-' + g, count: 2, note: '', status: '報名', createdAt: at(-3, 10 + g) });
    }
    // Email（只有同意的人會顯示在通訊錄）
    [['M002', 'yijun@example.com'], ['M004', 'ivy.bakery@example.com'], ['M005', 'zhihao.water@example.com'], ['M006', 'shanshan@example.com']].forEach(function (x) {
      db.members.filter(function (mm) { return mm.id === x[0]; })[0].email = x[1];
    });
    // 會費：今年部分已繳
    var cy = new Date().getFullYear();
    // 會費收取標準（116 年度明細）：一種身分一列，項目 → 金額
    var I = function (cls, a, note) { return { year: 116, cls: cls, items: a, note: note || '' }; };
    db.duesItems = ['會費', '會館基金', '長發基金', '喜慶基金', '理監事自律公約金', '新會員入會費', '見習費', '理監事基金', '中區全國年會', '製作名片', 'OB聯誼基金', '其他'];
    db.duesStd = [
      I('會長', { '會費': 14000, '長發基金': 500, '喜慶基金': 2000, '理監事自律公約金': 3000, '理監事基金': 26000, '中區全國年會': 2200, '製作名片': 400, '其他': 1000 }),
      I('副會長', { '會費': 14000, '長發基金': 500, '喜慶基金': 2000, '理監事自律公約金': 3000, '理監事基金': 8000, '中區全國年會': 2200, '製作名片': 400 }),
      I('常務監事', { '會費': 14000, '長發基金': 500, '喜慶基金': 2000, '理監事自律公約金': 3000, '理監事基金': 8000, '中區全國年會': 2200, '製作名片': 400 }),
      I('常務監事OB會兄', { '會費': 11000, '長發基金': 500, '喜慶基金': 2000, '理監事自律公約金': 3000, '理監事基金': 8000, '中區全國年會': 2200, '製作名片': 400, 'OB聯誼基金': 3000 }),
      I('理事', { '會費': 14000, '長發基金': 500, '喜慶基金': 2000, '理監事自律公約金': 3000, '理監事基金': 3000, '中區全國年會': 2200, '製作名片': 400 }),
      I('理事OB會兄', { '會費': 11000, '長發基金': 500, '喜慶基金': 2000, '理監事自律公約金': 3000, '理監事基金': 3000, '中區全國年會': 2200, '製作名片': 400, 'OB聯誼基金': 3000 }),
      I('監事', { '會費': 14000, '長發基金': 500, '喜慶基金': 2000, '理監事自律公約金': 3000, '理監事基金': 3000, '中區全國年會': 2200, '製作名片': 400 }),
      I('會友', { '會費': 14000, '長發基金': 500, '喜慶基金': 2000 }),
      I('前會長', { '會費': 14000, '長發基金': 500, '喜慶基金': 2000, '其他': 1000 }),
      I('輔導會長', { '會費': 14000, '長發基金': 500, '喜慶基金': 2000, '理監事自律公約金': 3000, '理監事基金': 3000, '中區全國年會': 2200, '製作名片': 400, '其他': 1000 }),
      I('新會友', { '會費': 14000, '會館基金': 5000, '長發基金': 500, '喜慶基金': 2000, '新會員入會費': 2000 }),
      I('青商二代', { '會費': 14000, '長發基金': 500, '喜慶基金': 1000 }),
      I('見習會友', { '見習費': 3000 }, '青商二代免收'),
      I('OB主席', { '會費': 7000, '喜慶基金': 2000, 'OB聯誼基金': 13000 }),
      I('OB會友', { '會費': 7000, '喜慶基金': 2000, 'OB聯誼基金': 3000 }),
      Object.assign(I('法制顧問', {}), { total: 26100 })
    ];
    db.duesDesc = '轉帳：土地銀行龍井分行 012-345-678901，戶名：龍井國際青年商會。轉帳後請告知財務長末五碼。';
    // 職稱 → 收費標準（試算表「職稱」工作表）
    db.titles = db.duesStd.map(function (r) { return { title: r.cls, cls: r.cls }; }).concat([{ title: '秘書長', cls: '理事' }, { title: '財務長', cls: '理事' }, 
      { title: '公關主委', cls: '會友' }, { title: '特友會長', cls: 'OB會友' }]);
    // 已婚會員的另一半
    var mm2 = (thisMonth < 10 ? '0' : '') + thisMonth, nx = thisMonth % 12 + 1, mm3 = (nx < 10 ? '0' : '') + nx;
    db.spouses = { M001: { name: '示範會嫂甲', birthday: '1990-' + mm2 + '-08' }, M003: { name: '示範會嫂乙', birthday: '1991-' + mm2 + '-22' }, M013: { name: '示範姑爺丙', birthday: '1986-' + mm3 + '-15' },
      M007: { name: '示範會嫂丁', birthday: '1978-04-09' }, M006: { name: '', birthday: '' } };
    db.dues = [
      { year: cy, memberId: 'M001', name: '王建宏', amount: 49100, paidAt: at(-260, 10), method: '轉帳', note: '', recordedBy: '周書豪' },
      { year: cy, memberId: 'M002', name: '陳怡君', amount: 16500, paidAt: at(-255, 10), method: '轉帳', note: '', recordedBy: '周書豪' },
      { year: cy, memberId: 'M003', name: '李承翰', amount: 30100, paidAt: at(-250, 10), method: '現金', note: '例會現場', recordedBy: '周書豪' },
      { year: cy, memberId: 'M006', name: '吳佩珊', amount: 16500, paidAt: at(-200, 10), method: '轉帳', note: '', recordedBy: '周書豪' },
      { year: cy, memberId: 'M007', name: '黃國明', amount: 12000, paidAt: at(-240, 10), method: '現金', note: '', recordedBy: '周書豪' }
    ];
    db.audit = [
      { time: at(-3, 21, 40), actor: '陳怡君', action: '修改會員', target: '吳佩珊（M006）', detail: '職稱 （空白） → 公關主委' },
      { time: at(-2, 10, 5), actor: '王建宏', action: '綁定審核', target: '許文彥', detail: '綁到既有會員 M011' },
      { time: at(-1, 15, 12), actor: '陳怡君', action: '預約推播', target: '例會提醒：後天晚上 7 點', detail: '會員以上' }
    ];
    // 張雅婷（預備會員）入會進度：例會 1 次、公益服務 1 次
    addReg('E10', db.members[7], 1, '', at(-45, 7, 50));
    addReg('E6', db.members[7], 1, '', at(-16, 18, 52));
    // 會友商家
    shop('M004', '蓁好烘焙坊', '堅持使用台灣在地小麥，歐式麵包與彌月禮盒，會議點心可預訂。', '台中市龍井區沙田路四段 123 號', '週二至週日 08:00–19:00', '會友出示會員證 9 折', 'https://www.facebook.com/demo-bakery');
    shop('M007', '國明茶行', '三代經營高山茶與東方美人茶，企業禮盒客製。', '台中市龍井區中央路一段 88 號', '每日 09:00–21:00', '禮盒 95 折，滿千免運', '');
    shop('M009', '凱文咖啡', '自家烘焙單品咖啡，二樓可包場開小型會議。', '台中市龍井區新興路 56 號', '週三公休 10:00–18:00', '會友飲品第二杯半價', 'https://www.instagram.com/demo-coffee');
    shop('M005', '志豪水電行', '住家與店面水電配線、漏水檢修、太陽能熱水器。', '台中市龍井區龍門路 12 號', '週一至週六 08:00–18:00', '會友免收出車費', '');
    // 調查回覆
    [['M001', 'P1', [0, 1]], ['M002', 'P1', [1]], ['M004', 'P1', [1, 2]], ['M006', 'P1', [0, 1, 2]], ['M007', 'P1', [2]],
      ['M002', 'P2', [0]], ['M003', 'P2', [1]], ['M006', 'P2', [0]], ['M001', 'P0', [0]], ['M002', 'P0', [0]], ['M005', 'P0', [2]]].forEach(function (v) {
      var mem = db.members.filter(function (x) { return x.id === v[0]; })[0];
      var p = db.polls.filter(function (x) { return x.id === v[1]; })[0];
      db.votes.push({ pollId: v[1], memberId: mem.id, name: mem.name, choices: v[2].map(function (i) { return p.options[i]; }), votedAt: at(-1, 12) });
    });
    friend = {};
    Object.keys(IDENTITY).forEach(function (k) { friend[k] = k !== '訪客'; });
  }
  function audit(c, action, target, detail) {
    db.audit.push({ time: new Date().toISOString(), actor: c.member ? c.member.name : c.lineName, action: action, target: target, detail: detail || '' });
  }
  var ROLE_TO_CLS = { '會長': '會長', '副會長': '副會長', '理事': '理事', '監事': '監事', '會員': '會友', '預備會員': '見習會友', '特友': 'OB會友' };
  function duesRules(year) {
    var roc = year - 1911;
    var pick = db.duesStd.filter(function (r) { return r.year === roc; });
    var label = roc + ' 年度', borrowed = false;
    if (!pick.length) { pick = db.duesStd.filter(function (r) { return !r.year; }); label = ''; }
    if (!pick.length && db.duesStd.length) {
      var ys = []; db.duesStd.forEach(function (r) { if (r.year && ys.indexOf(r.year) < 0) ys.push(r.year); }); ys.sort(function (a, b) { return a - b; });
      var from = ys.filter(function (y) { return y <= roc; }).pop() || ys[0];
      pick = db.duesStd.filter(function (r) { return r.year === from; }); borrowed = true; label = '沿用 ' + from + ' 年度標準';
    }
    var by = {};
    pick.forEach(function (r) {
      var items = Object.keys(r.items).map(function (k) { return { name: k, amount: r.items[k] }; });
      if (!by[r.cls]) by[r.cls] = { cls: r.cls, items: items, total: items.reduce(function (a, x) { return a + x.amount; }, 0) || r.total || 0, note: r.note };
    });
    return { byClass: by, list: Object.keys(by).map(function (k) { return by[k]; }), label: label, borrowed: borrowed, any: db.duesStd.length > 0 };
  }
  var HOW = { set: '會員資料設定', title: '依職稱', join: '今年新入會', role: '沒填職稱，依角色推定', default: '預設會友' };
  function duesClassOf(m, rules, year) {
    var by = rules.byClass;
    if (m.duesClass) return m.duesClass === '免收' ? null : { cls: m.duesClass, how: 'set', rule: by[m.duesClass] || null };
    if (!rules.any) return null;
    var map = {}; db.titles.forEach(function (t) { map[t.title] = t.cls; });
    var jy = Number(m.joinYear) || 0; if (jy && jy < 1911) jy += 1911;
    var isNew = jy === year && by['新會友'] && (!m.role || m.role === '會員');
    var names = m.title ? [[m.title, 'title'], [m.role, 'role']] : [[m.role, 'role']];
    for (var i = 0; i < names.length; i++) {
      var to = by[map[names[i][0]]] ? map[names[i][0]] : by[names[i][0]] ? names[i][0] : '';
      if (to) return to === '會友' && isNew ? { cls: '新會友', how: 'join', rule: by['新會友'] } : { cls: to, how: names[i][1], rule: by[to] };
    }
    if (isNew) return { cls: '新會友', how: 'join', rule: by['新會友'] };
    var mapped = ROLE_TO_CLS[m.role];
    if (mapped && by[mapped]) return { cls: mapped, how: 'role', rule: by[mapped] };
    if (m.role && by[m.role]) return { cls: m.role, how: 'role', rule: by[m.role] };
    if (mapped || !m.role) return null;
    if (by['會友']) return { cls: '會友', how: 'default', rule: by['會友'] };
    return null;
  }
  function planYear() { return new Date().getFullYear() + (new Date().getMonth() + 1 >= 10 ? 1 : 0); }
  function spouseOut(m) {
    var s = db.spouses[m.id]; if (!s) return null;
    var p = s.birthday.split('-');
    return { name: s.name, birthday: s.birthday, month: Number(p[1]) || 0, day: Number(p[2]) || 0 };
  }
  function maritalOf(m) { return db.spouses[m.id] ? '已婚' : (m.marital || ''); }
  function saveSpouse(m, x) {
    if (!x) return;
    m.marital = x.marital === undefined ? (x.married ? '已婚' : '') : x.marital;
    if (m.marital !== '已婚') { delete db.spouses[m.id]; return; }
    if (x.birthday && Number(x.birthday.slice(0, 4)) > new Date().getFullYear() - 15) throw err('INVALID', '配偶生日的年份請填出生年');
    var old = db.spouses[m.id] || { birthday: '' };
    db.spouses[m.id] = { name: String(x.name || '').trim(), birthday: x.birthday === undefined ? old.birthday : x.birthday };
  }
  function duesRec(year, id) { return db.dues.filter(function (r) { return r.year === year && r.memberId === id; })[0] || null; }
  function paidOut(r) { return r ? { amount: r.amount, paidAt: r.paidAt, method: r.method, note: r.note, recordedBy: r.recordedBy, receipt: receiptOut(r) } : null; }
  function receiptOut(r) {
    if (!r || r.amount === null) return null;
    var m = membersById(r.memberId), c = m && duesClassOf(m, duesRules(r.year), r.year), s = r.snap || { cls: c ? c.cls : '', items: c && c.rule ? c.rule.items : [], total: c && c.rule ? c.rule.total : 0 };
    if (!r.no) r.no = (r.year - 1911) + '-' + ('00' + (db.receiptSeq = (db.receiptSeq || 0) + 1)).slice(-3);
    return { no: r.no, year: r.year, roc: r.year - 1911, name: r.name, cls: s.cls, items: s.items, total: s.total, amount: r.amount, paidAt: r.paidAt, method: r.method, by: r.recordedBy, sentAt: r.sentAt || '' };
  }
  function memberDues(m) {
    var cy = new Date().getFullYear(), years = [cy], out = [];
    if (new Date().getMonth() + 1 >= 10) years.push(cy + 1);
    years.forEach(function (y) {
      var rules = duesRules(y), c = duesClassOf(m, rules, y), rec = duesRec(y, m.id);
      if (!c && !rec) return;
      var rule = c ? c.rule : null;
      out.push({ year: y, roc: y - 1911, required: !!(rule && rule.total), amount: rule ? rule.total : null, cls: c ? c.cls : '', how: c ? c.how : '', howLabel: c ? HOW[c.how] : '',
        unknownClass: !!(c && !rule), items: rule ? rule.items : [], note: rule ? rule.note : '', standardLabel: rules.label, borrowed: rules.borrowed, desc: db.duesDesc, paid: paidOut(rec) });
    });
    return out;
  }
  function duesList(c, year) {
    var rules = duesRules(year);
    var members = db.members.filter(function (m) {
      if (duesRec(year, m.id)) return true;
      if (m.status === '停用') return false;
      var x = duesClassOf(m, rules, year); return !!(x && x.rule && x.rule.total);
    }).map(function (m) {
      var x = duesClassOf(m, rules, year), rule = x ? x.rule : null;
      return { id: m.id, name: m.name, role: m.role, title: m.title, level: (BY[m.role] || {}).level || 0, bound: !!m.lineUid, active: m.status !== '停用',
        cls: x ? x.cls : '', how: x ? x.how : '', howLabel: x ? HOW[x.how] : '', unknownClass: !!(x && !rule),
        required: !!(rule && rule.total) && m.status !== '停用', amount: rule ? rule.total : null, items: rule ? rule.items : [], paid: paidOut(duesRec(year, m.id)) };
    });
    var req = members.filter(function (m) { return m.required; });
    var collected = members.reduce(function (s, m) { return s + (m.paid && m.paid.amount ? m.paid.amount : 0); }, 0);
    var expected = req.reduce(function (s, m) { return s + (m.amount || 0); }, 0);
    var cy = new Date().getFullYear();
    var itemNames = [];
    rules.list.forEach(function (r) { r.items.forEach(function (x) { if (itemNames.indexOf(x.name) < 0) itemNames.push(x.name); }); });
    return { year: year, roc: year - 1911, years: [cy - 1, cy, cy + 1], standards: rules.list, itemNames: itemNames, standardLabel: rules.label, borrowed: rules.borrowed, hasStandards: rules.any,
      classes: db.duesStd.map(function (r) { return r.cls; }), note: db.duesDesc, members: members,
      totals: { required: req.length, paid: req.filter(function (m) { return m.paid; }).length, unpaid: req.filter(function (m) { return !m.paid; }).length, collected: collected, expected: expected } };
  }
  function shop(id, name, intro, address, hours, offer, url) {
    var mem = db.members.filter(function (x) { return x.id === id; })[0];
    Object.assign(mem, { shopName: name, shopIntro: intro, shopAddress: address, shopHours: hours, shopOffer: offer, shopUrl: url });
  }
  function shopOut(m) {
    if (!m.shopName) return null;
    return { name: m.shopName, intro: m.shopIntro || '', address: m.shopAddress || '', hours: m.shopHours || '', offer: m.shopOffer || '', url: m.shopUrl || '' };
  }

  function ev(id, title, cat, start, end, loc, aud, dl, cap, fee, desc, status, albumUrl) {
    return { id: id, title: title, category: cat, start: start, end: end, location: loc, mapUrl: loc === '待定' ? '' : 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent('台中市龍井區 ' + loc),
      description: desc, imageUrl: '', albumUrl: albumUrl || '', audience: aud, deadline: dl, capacity: cap, fee: fee, status: status || '發布', checkinCode: '', createdBy: '陳怡君' };
  }
  function nw(id, title, cat, content, aud, pinned, days) {
    return { id: id, title: title, category: cat, content: content, imageUrl: '', audience: aud, pinned: pinned, status: '發布', publishedAt: at(days, 9, 30), createdBy: '陳怡君' };
  }
  function addReg(eventId, mem, count, note, attended) {
    db.regs.push({ id: 'R' + uid4(), eventId: eventId, memberId: mem.id, name: mem.name, phone: mem.phone, lineUid: mem.lineUid || 'U-x-' + mem.id, count: count, note: note, status: '報名',
      attended: attended || '', checkinBy: attended ? '掃碼報到' : '', createdAt: at(-4, 12) });
  }

  /* ───────── 情境（等同後端 contextForUid_） ───────── */
  function ctx() {
    var who = IDENTITY[current];
    var found = db.members.filter(function (m) { return m.lineUid === who.uid; })[0] || null;
    var disabled = !!(found && found.status === '停用');
    var member = found && !disabled ? found : null;
    var roleName = member ? member.role : '訪客';
    var role = BY[roleName] || BY['訪客'];
    return { uid: who.uid, lineName: who.name, member: member, disabled: disabled, roleName: roleName, level: role.level, perms: role.perms };
  }
  function audLevel(a) { var r = BY[a]; return r ? r.level : 0; }
  function meOut(c) {
    var pend = db.requests.filter(function (r) { return r.lineUid === c.uid && r.status === '待審核'; })[0];
    return {
      uid: c.uid, lineName: c.lineName, picture: '', bound: !!c.member, disabled: c.disabled,
      role: c.roleName, level: c.level, perms: clone(c.perms),
      member: c.member ? { id: c.member.id, name: c.member.name, phone: c.member.phone, title: c.member.title, company: c.member.company, industry: c.member.industry,
        email: c.member.email, birthday: c.member.birthday, joinYear: c.member.joinYear, phoneConsent: c.member.phoneConsent || '', emailConsent: c.member.emailConsent || '', marital: maritalOf(c.member), spouse: spouseOut(c.member), shop: shopOut(c.member) } : null,
      dues: c.member ? memberDues(c.member) : [], receipts: c.member ? db.dues.filter(function (r) { return r.memberId === c.member.id; }).map(receiptOut).filter(Boolean) : [],
      attendance: c.member ? memberAttendance(c.member.id, attendanceIndex(new Date().getFullYear())) : null,
      progress: c.member ? progressFor(c.member) : null,
      pendingRequest: !c.member && pend ? { id: pend.id, name: pend.name, createdAt: pend.createdAt } : null
    };
  }

  /* ───────── 活動 ───────── */
  function activeRegs(eventId) {
    return db.regs.filter(function (r) { return r.eventId === eventId && r.status !== '取消'; });
  }
  function attending(r) { return r.status !== '請假'; }
  function eventEnd(e) { return e.end ? Date.parse(e.end) : Date.parse(e.start) + 3 * 3600000; }
  function checkinWindow(e) {
    if (e.status !== '發布') return { open: false, from: '', to: '' };
    var from = Date.parse(e.start) - 120 * 60000, to = eventEnd(e) + 180 * 60000, now = Date.now();
    return { open: now >= from && now <= to, from: new Date(from).toISOString(), to: new Date(to).toISOString() };
  }
  function leaveClosedReason(e, c) {
    if (e.status === '取消') return '活動已取消';
    if (e.status !== '發布') return '活動尚未發布';
    if (eventEnd(e) < Date.now()) return '活動已結束';
    if (c.disabled) return '帳號已停用，請洽秘書處';
    if (!c.member) return '請先綁定會員身分';
    return '';
  }
  function membersAtLevel(min) {
    return db.members.filter(function (m) { var r = BY[m.role]; return m.status !== '停用' && r && r.level > 0 && r.level >= min; });
  }
  function attendanceIndex(year) {
    var now = Date.now(), meetings = {}, others = {};
    db.events.forEach(function (e) {
      var s = new Date(e.start);
      if (e.status !== '發布' || s.getFullYear() !== year || s.getTime() > now) return;
      (MEETING_CATS.indexOf(e.category) >= 0 ? meetings : others)[e.id] = true;
    });
    var byMember = {};
    db.regs.forEach(function (r) {
      if (!r.attended || !attending(r) || !r.memberId) return;
      var bucket = meetings[r.eventId] ? 'meeting' : others[r.eventId] ? 'other' : null;
      if (!bucket) return;
      (byMember[r.memberId] = byMember[r.memberId] || { meeting: {}, other: {} })[bucket][r.eventId] = true;
    });
    return { year: year, meetingTotal: Object.keys(meetings).length, otherTotal: Object.keys(others).length, byMember: byMember };
  }
  function progressFor(m) {
    var reqs = REQUIREMENTS.filter(function (q) { return q.role === m.role; });
    if (!reqs.length) return null;
    var cnt = { _all: 0 }, seen = {};
    db.regs.forEach(function (r) {
      if (r.memberId !== m.id || !r.attended || !attending(r) || seen[r.eventId]) return;
      var e = db.events.filter(function (x) { return x.id === r.eventId && x.status === '發布'; })[0];
      if (!e) return;
      seen[r.eventId] = 1; cnt[e.category] = (cnt[e.category] || 0) + 1; cnt._all++;
    });
    var items = reqs.map(function (q) {
      var done = q.categories.length ? q.categories.reduce(function (s, c) { return s + (cnt[c] || 0); }, 0) : cnt._all;
      return { name: q.name, categories: q.categories, need: q.need, done: done, ok: done >= q.need, desc: q.desc };
    });
    var okCount = items.filter(function (i) { return i.ok; }).length;
    return { role: m.role, items: items, okCount: okCount, complete: okCount === items.length };
  }
  function titleRank(t) {
    var keys = TITLE_ORDER.slice().sort(function (a, b) { return b.length - a.length; });
    for (var i = 0; i < keys.length; i++) if (String(t || '').indexOf(keys[i]) >= 0) return TITLE_ORDER.indexOf(keys[i]);
    return TITLE_ORDER.length;
  }
  /* ── 歷屆會長、歷屆主席（與後端 honorsOut_ 相同） ── */
  var HONOR_EXCLUDE = /^(直前|前任?|名譽|榮譽|歷屆)|副主席/;
  function honorKind(title, current) {
    var t = String(title || '').replace(/\s+/g, '');
    if (!t || HONOR_EXCLUDE.test(t) || (current && /^創會/.test(t))) return '';
    if (/^(第[0-9一二三四五六七八九十百]+屆|創會)?會長$/.test(t)) return 'president';
    if (t.indexOf('主席') >= 0) return 'chair';
    return '';
  }
  function honorYear(term) { var m = String(term || '').match(/\d+/); if (!m) return 0; var y = Number(m[0]); return y > 0 && y < 1911 ? y + 1911 : y; }
  function honorKey(r) { return [r.term, r.name].join('|'); }
  function firstNum(v) { var m = String(v || '').match(/\d+/); return m ? Number(m[0]) : 0; }
  var HONOR_LISTS = { president: 'presidents', chair: 'chairs' };
  function memberByName(name) {
    var k = normName(name), hit = null;
    db.members.forEach(function (m) { if (normName(m.name) === k && (!hit || (hit.status === '停用' && m.status !== '停用'))) hit = m; });
    return hit;
  }
  function honorsOut() {
    var out = { president: [], chair: [] };
    Object.keys(HONOR_LISTS).forEach(function (k) {
      var seen = {};
      db[HONOR_LISTS[k]].forEach(function (r) {
        if (!normName(r.name) || !honorYear(r.term)) return;
        var dup = honorYear(r.term) + '|' + normName(r.name);
        if (seen[dup]) return;
        seen[dup] = true;
        out[k].push({ key: honorKey(r), term: r.term, year: honorYear(r.term), termNo: r.termNo || '', name: r.name,
          title: k === 'chair' ? (r.title || '主席') : '會長', memberId: r.memberId || '', company: r.company || '', note: r.note || '', current: false });
      });
    });
    var thisYear = new Date().getFullYear();
    db.members.forEach(function (m) {
      if (m.status === '停用') return;
      var title = officerTitle(m), k = honorKind(title, true);
      if (!k) return;
      var mine = out[k].filter(function (x) { return x.year >= thisYear && ((x.memberId && x.memberId === m.id) || normName(x.name) === normName(m.name)); });
      if (mine.length) { mine.forEach(function (x) { x.current = true; }); return; }
      out[k].push({ key: '', term: '', year: 0, termNo: '', name: m.name, title: title, memberId: m.id, company: m.company || '', note: '', current: true });
    });
    Object.keys(out).forEach(function (k) {
      out[k].sort(function (a, b) {
        var ya = a.year || (a.current ? 99999 : 0), yb = b.year || (b.current ? 99999 : 0);
        return (ya - yb) || (firstNum(a.termNo) - firstNum(b.termNo)) || a.name.localeCompare(b.name);
      });
    });
    return out;
  }
  function honorExists(kind, term, name, except) {
    var y = honorYear(term), n = normName(name);
    return db[HONOR_LISTS[kind]].some(function (r) { return r !== except && honorYear(r.term) === y && normName(r.name) === n; });
  }
  function sortOfficers(list) {
    list.forEach(function (x, i) { x._i = i; });
    list.sort(function (a, b) { return (titleRank(a.title) - titleRank(b.title)) || ((BY[b.role] || {}).level - (BY[a.role] || {}).level) || (a._i - b._i); });
    list.forEach(function (x) { delete x._i; });
    return list;
  }
  /* ───────── 調查 ───────── */
  function pollLevel(p) { return Math.max(1, audLevel(p.audience)); }
  function pollVisible(p, c) { return !!c.member && c.level > 0 && pollLevel(p) <= c.level; }
  function pollOpen(p) { return p.status === '開放' && (!p.deadline || Date.parse(p.deadline) > Date.now()); }
  function pollOut(p, c, detail) {
    var votes = db.votes.filter(function (v) { return v.pollId === p.id; });
    var counts = p.options.map(function () { return 0; }), names = p.options.map(function () { return []; }), mine = null, voters = 0;
    votes.forEach(function (v) {
      var isMine = c.member && v.memberId === c.member.id, any = false;
      if (isMine) mine = [];
      p.options.forEach(function (o, i) {
        if (v.choices.indexOf(o) < 0) return;
        any = true; counts[i]++; names[i].push(v.name); if (isMine) mine.push(i);
      });
      if (any) voters++;
    });
    var o = { id: p.id, title: p.title, description: p.description, multi: p.multi, audience: p.audience, audienceLevel: pollLevel(p), deadline: p.deadline,
      status: p.status, open: pollOpen(p), voters: voters, myChoices: mine && mine.length ? mine : null,
      options: p.options.map(function (t, i) { var x = { text: t, count: counts[i] }; if (detail) x.names = names[i]; return x; }), createdBy: p.createdBy, createdAt: p.createdAt };
    if (detail && (c.perms.newsManage || c.perms.viewRegs)) {
      o.unvoted = membersAtLevel(o.audienceLevel).filter(function (m) { return !votes.some(function (v) { return v.memberId === m.id; }); })
        .map(function (m) { return { id: m.id, name: m.name, role: m.role, bound: !!m.lineUid }; });
    }
    return o;
  }
  function findPoll(id, c) {
    var p = db.polls.filter(function (x) { return x.id === id; })[0];
    if (!p || !pollVisible(p, c)) throw err('NOT_FOUND', '找不到這份調查，或你沒有權限查看');
    return p;
  }
  function visiblePolls(c) {
    var cutoff = Date.now() - 45 * DAY;
    return db.polls.filter(function (p) { return pollVisible(p, c) && (pollOpen(p) || Date.parse(p.deadline || p.createdAt) >= cutoff); })
      .map(function (p) { return pollOut(p, c, false); })
      .sort(function (a, b) {
        if (a.open !== b.open) return a.open ? -1 : 1;
        return a.open ? (a.deadline || '9999').localeCompare(b.deadline || '9999') : (b.deadline || '').localeCompare(a.deadline || '');
      });
  }
  /** 示範模式模擬每 5 分鐘的排程：到時間的預約直接當作已發送 */
  function runSchedule() {
    db.scheduled.forEach(function (x) {
      if (x.status !== '待發送' || Date.parse(x.sendAt) > Date.now()) return;
      try {
        var r = doPush({ member: { name: x.createdBy + '（預約）' } }, x.audience, x.title, x.text);
        Object.assign(x, { status: '已發送', sentAt: new Date().toISOString(), result: '已發送 ' + r.sent + ' 人' });
      } catch (e) { Object.assign(x, { status: '失敗', sentAt: new Date().toISOString(), result: '失敗：' + e.message }); }
    });
  }
  function scheduledList() {
    runSchedule();
    var pend = db.scheduled.filter(function (x) { return x.status === '待發送'; }).sort(function (a, b) { return a.sendAt.localeCompare(b.sendAt); });
    var done = db.scheduled.filter(function (x) { return x.status !== '待發送'; }).sort(function (a, b) { return (b.sentAt || b.createdAt).localeCompare(a.sentAt || a.createdAt); }).slice(0, 10);
    return { pending: pend, done: done, triggerReady: pend.length > 0 };
  }
  function memberAttendance(id, idx) {
    var b = idx.byMember[id] || { meeting: {}, other: {} };
    return { year: idx.year, meetingAttended: Object.keys(b.meeting).length, meetingTotal: idx.meetingTotal, otherAttended: Object.keys(b.other).length, otherTotal: idx.otherTotal };
  }
  function icsText(e) {
    var esc = function (s) { return String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n'); };
    var z = function (iso) { return new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''); };
    return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//demo//會員專區//ZH', 'BEGIN:VEVENT', 'UID:' + e.id + '@demo', 'DTSTAMP:' + z(new Date().toISOString()),
      'DTSTART:' + z(e.start), 'DTEND:' + z(e.end || new Date(Date.parse(e.start) + 7200000).toISOString()), 'SUMMARY:' + esc(e.title),
      'LOCATION:' + esc(e.location), 'DESCRIPTION:' + esc(e.description), 'END:VEVENT', 'END:VCALENDAR'].join('\r\n') + '\r\n';
  }
  function evVisible(e, c) {
    if (e.status === '草稿' && !c.perms.eventManage) return false;
    return audLevel(e.audience) <= c.level;
  }
  function closedReason(e, c, others, mineAttending) {
    var mine = mineAttending;
    if (e.status === '取消') return '活動已取消';
    if (e.status !== '發布') return '活動尚未發布';
    var now = Date.now();
    if (e.start && Date.parse(e.start) <= now) return '活動已開始';
    if (e.deadline && Date.parse(e.deadline) < now) return '報名已截止';
    if (c.disabled) return '帳號已停用，請洽秘書處';
    if (!c.member && audLevel(e.audience) > 0) return '限會員報名';
    if (e.capacity > 0 && !mine && others >= e.capacity) return '名額已滿';
    return '';
  }
  /** 我的報名：同一個 LINE，或同一個會員編號（與後端 isMyReg_ 相同） */
  function isMine(r, c) { return (r.lineUid && r.lineUid === c.uid) || !!(c.member && r.memberId && r.memberId === c.member.id); }
  function evOut(e, c, withRegs) {
    var regs = activeRegs(e.id), attend = [], leave = [], mine = null, total = 0, others = 0, attended = 0;
    regs.forEach(function (r) {
      if (isMine(r, c)) mine = r;
      if (!attending(r)) { leave.push(r); return; }
      attend.push(r);
      total += r.count;
      if (r !== mine) others += r.count;
      if (r.attended) attended++;
    });
    var reason = closedReason(e, c, others, !!(mine && attending(mine)));
    var win = checkinWindow(e);
    var o = clone(e);
    delete o.checkinCode;
    o.audienceLevel = audLevel(e.audience);
    o.regCount = total;
    o.regPeople = attend.length;
    o.leaveCount = leave.length;
    o.attendedCount = attended;
    o.myReg = mine ? { id: mine.id, status: mine.status, count: mine.count, note: mine.note, attended: mine.attended || '', checkinBy: mine.checkinBy || '', registeredBy: mine.registeredBy || '' } : null;
    o.regOpen = !reason;
    o.regClosedReason = reason;
    o.leaveOpen = !leaveClosedReason(e, c);
    o.checkinOpen = win.open;
    o.checkinFrom = win.from;
    o.checkinTo = win.to;
    o.icsUrl = e.status === '發布' ? 'data:text/calendar;charset=utf-8,' + encodeURIComponent(icsText(e)) : '';
    if (withRegs && c.perms.viewRegs) {
      o.registrations = attend.map(function (r) {
        return { regId: r.id, name: r.name, phone: r.phone, count: r.count, note: r.note, memberId: r.memberId, guest: !r.memberId, attended: r.attended || '', checkinBy: r.checkinBy || '', createdAt: r.createdAt, proxyBy: r.registeredBy || '' };
      });
      o.leaves = leave.map(function (r) { return { regId: r.id, name: r.name, memberId: r.memberId, note: r.note, createdAt: r.createdAt, proxyBy: r.registeredBy || '' }; });
      o.unreplied = null;
      if (o.audienceLevel > 0) {
        var replied = {};
        regs.forEach(function (r) { if (r.memberId) replied[r.memberId] = true; if (r.lineUid) replied['u:' + r.lineUid] = true; });
        o.unreplied = membersAtLevel(o.audienceLevel).filter(function (m) { return !replied[m.id] && !(m.lineUid && replied['u:' + m.lineUid]); })
          .map(function (m) { return { id: m.id, name: m.name, role: m.role, bound: !!m.lineUid }; });
      }
      if (e.checkinCode) o.checkin = { code: e.checkinCode, url: location.origin + location.pathname + '#/checkin/' + e.id + '/' + e.checkinCode };
    }
    return o;
  }
  function findEvent(id, c) {
    var e = db.events.filter(function (x) { return x.id === id; })[0];
    if (!e || !evVisible(e, c)) throw err('NOT_FOUND', '找不到這個活動，或你沒有權限查看');
    return e;
  }
  function visibleEvents(c) {
    var cutoff = Date.now() - 120 * DAY;
    return db.events.filter(function (e) { return evVisible(e, c) && Date.parse(e.start) >= cutoff; })
      .map(function (e) { return evOut(e, c, false); })
      .sort(function (a, b) { return a.start.localeCompare(b.start); });
  }
  function newsVisible(n, c) {
    if (n.status !== '發布' && !c.perms.newsManage) return false;
    return audLevel(n.audience) <= c.level;
  }
  function newsOut(n) {
    var o = clone(n);
    o.audienceLevel = audLevel(n.audience);
    return o;
  }
  function docOut(x) { var o = clone(x); o.audienceLevel = audLevel(x.audience); return o; }
  function visibleDocs(c) {
    return db.docs.filter(function (x) { return (x.status === '發布' || c.perms.newsManage) && audLevel(x.audience) <= c.level; })
      .map(docOut).sort(function (a, b) { return DOC_CATS.indexOf(a.category) - DOC_CATS.indexOf(b.category); });
  }
  function meetingVisible(x, c) { return (x.status === '發布' || c.perms.meetingManage) && audLevel(x.audience) <= c.level; }
  function motionsOf(id) { return db.motions.filter(function (m) { return m.meetingId === id; }).map(clone); }
  function meetingOut(x, c, withMotions) {
    var o = clone(x);
    o.audienceLevel = audLevel(x.audience);
    if (withMotions !== false) o.motions = motionsOf(x.id);
    else { delete o.agenda; delete o.affairs; delete o.exports; }
    if (withMotions !== false) { o.agenda = o.agenda || []; o.affairs = o.affairs || []; o.exports = o.exports || {}; }
    return o;
  }
  function visibleMeetings(c) {
    return db.meetings.filter(function (x) { return meetingVisible(x, c); }).sort(function (a, b) { return (b.date || '').localeCompare(a.date || ''); });
  }
  function meetingsSummary(c) {
    var list = visibleMeetings(c);
    return { count: list.length, latest: list[0] ? meetingOut(list[0], c, false) : null };
  }
  function membersById(id) {
    return db.members.filter(function (x) { return x.id === id; })[0];
  }
  function monthBirthdays() {
    var now = new Date(), m = now.getMonth() + 1, d = now.getDate();
    return db.members.filter(function (x) { var r = BY[x.role]; return x.status !== '停用' && r && r.level > 0 && x.birthday; }).map(function (x) {
      var p = x.birthday.split('-');
      return Number(p[1]) === m ? { id: x.id, name: x.name, role: x.role, month: m, day: Number(p[2]), today: Number(p[2]) === d } : null;
    }).filter(Boolean).sort(function (a, b) { return a.day - b.day; });
  }
  function visibleNews(c) {
    return db.news.filter(function (n) { return newsVisible(n, c); }).map(newsOut).sort(function (a, b) {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return (b.publishedAt || '9999').localeCompare(a.publishedAt || '9999');
    });
  }

  /* ───────── 推播 ───────── */
  function resolveAudience(c, aud) {
    aud = aud || {};
    var mode = aud.mode || 'all';
    if (mode === 'friends') return { broadcast: true, uids: null, label: '所有加入官方帳號的好友', estimate: 86 };
    var set = {}, uids = [];
    function add(u) { if (u && !set[u]) { set[u] = 1; uids.push(u); } }
    if (mode === 'event' || mode === 'eventUnreplied') {
      var e = db.events.filter(function (x) { return x.id === aud.eventId; })[0];
      if (!e) throw err('NOT_FOUND', '找不到這個活動');
      var regs = activeRegs(e.id);
      if (mode === 'event') {
        regs.forEach(function (r) { if (attending(r)) add(r.lineUid); });
        return { uids: uids, label: '「' + e.title + '」報名者' };
      }
      var lvl = audLevel(e.audience);
      if (lvl <= 0) throw err('INVALID', '公開活動沒有「未回覆者」名單，請改選其他對象');
      var replied = {};
      regs.forEach(function (r) { if (r.memberId) replied[r.memberId] = true; if (r.lineUid) replied['u:' + r.lineUid] = true; });
      membersAtLevel(lvl).forEach(function (m) { if (!replied[m.id] && !replied['u:' + m.lineUid]) add(m.lineUid); });
      return { uids: uids, label: '「' + e.title + '」未回覆者' };
    }
    if (mode === 'duesUnpaid') {
      var yr = Number(aud.year) || new Date().getFullYear();
      var rl = duesRules(yr);
      db.members.forEach(function (m) { var x = duesClassOf(m, rl, yr); if (m.status !== '停用' && m.lineUid && x && x.rule && x.rule.total && !duesRec(yr, m.id)) add(m.lineUid); });
      return { uids: uids, label: yr + ' 年度會費未繳者' };
    }
    if (mode === 'pollUnvoted') {
      var p = db.polls.filter(function (x) { return x.id === aud.pollId; })[0];
      if (!p) throw err('NOT_FOUND', '找不到這份調查');
      membersAtLevel(pollLevel(p)).forEach(function (m) { if (!db.votes.some(function (v) { return v.pollId === p.id && v.memberId === m.id; })) add(m.lineUid); });
      return { uids: uids, label: '「' + p.title + '」未填寫者' };
    }
    var mem = db.members.filter(function (m) { return m.status !== '停用' && m.lineUid; });
    var label;
    if (mode === 'roles') {
      if (!aud.roles || !aud.roles.length) throw err('INVALID', '請至少選一個角色');
      mem.forEach(function (m) { if (aud.roles.indexOf(m.role) >= 0) add(m.lineUid); });
      label = aud.roles.join('、');
    } else if (mode === 'minRole') {
      var min = audLevel(aud.role);
      mem.forEach(function (m) { var r = BY[m.role]; if (r && r.level >= min && r.level > 0) add(m.lineUid); });
      label = min > 0 ? levelLabel(min) : '全體已綁定會員';
    } else {
      mem.forEach(function (m) { var r = BY[m.role]; if (r && r.level > 0) add(m.lineUid); });
      label = '全體已綁定會員';
    }
    return { uids: uids, label: label };
  }
  function quota() {
    return { limit: db.quota.limit, used: db.quota.used, remaining: Math.max(0, db.quota.limit - db.quota.used) };
  }
  function doPush(c, aud, title, content) {
    var t = resolveAudience(c, aud);
    var n = t.broadcast ? t.estimate : t.uids.length;
    if (!t.broadcast && !n) throw err('NO_RECIPIENT', '沒有符合的收件人（對方需要先在會員專區完成 LINE 綁定）');
    if (n > quota().remaining) throw err('QUOTA', '本月剩餘訊息 ' + quota().remaining + ' 則，不夠發給 ' + n + ' 人。請縮小對象或升級官方帳號方案');
    db.quota.used += n;
    db.pushlog.push({ time: new Date().toISOString(), sender: c.member ? c.member.name : c.lineName, audience: t.label, title: title, content: content || '', recipients: n, result: 'OK' });
    return { sent: n, label: t.label, broadcast: !!t.broadcast };
  }

  function guardMember(c, m) {
    var r = BY[m.role];
    if (r && r.level > c.level) throw err('FORBIDDEN', '不能修改角色等級比你高的會員');
  }
  function memberOut(m) {
    var r = BY[m.role], y = planYear(), dc = duesClassOf(m, duesRules(y), y);
    return { duesCls: dc ? dc.cls : '', duesTotal: dc && dc.rule ? dc.rule.total : 0, duesHow: dc ? dc.how : '', marital: maritalOf(m), spouse: spouseOut(m), id: m.id, name: m.name, phone: m.phone, role: m.role, level: r ? r.level : 0, roleKnown: !!r, title: m.title, company: m.company, email: m.email,
      joinYear: m.joinYear, duesClass: m.duesClass || '', status: m.status, bound: !!m.lineUid, lineName: m.lineName, boundAt: m.boundAt, note: '' };
  }
  function membersList() {
    return db.members.map(memberOut).sort(function (a, b) { return (b.level - a.level) || a.id.localeCompare(b.id); });
  }
  function requestsOut() {
    return {
      pending: db.requests.filter(function (r) { return r.status === '待審核'; }).map(clone),
      handled: db.requests.filter(function (r) { return r.status !== '待審核'; }).reverse().map(clone)
    };
  }

  /* ───────── 動作 ───────── */
  var A = {
    init: function (c) {
      var o = {
        version: window.APP_VERSION || '',
        me: meOut(c),
        roles: ROLES.map(function (r) { return { role: r.role, level: r.level, desc: r.desc, officer: r.officer }; }),
        events: visibleEvents(c), news: visibleNews(c),
        docs: visibleDocs(c),
        birthdays: c.perms.directory ? monthBirthdays() : [],
        polls: visiblePolls(c),
        meetings: meetingsSummary(c),
        duesClasses: c.perms.memberManage || c.perms.duesManage ? db.duesStd.map(function (r) { return r.cls; }) : [],
        duesMeta: c.perms.memberManage ? (function () { var y = planYear(), r = duesRules(y); return { titles: clone(db.titles), year: y, roc: y - 1911, label: r.label, borrowed: r.borrowed, any: r.any, standards: r.list }; })() : null,
        categories: { event: EVENT_CATS, news: NEWS_CATS, doc: DOC_CATS },
        catColors: { event: catColors('活動'), news: catColors('消息') },
        meetingCategories: MEETING_CATS,
        industries: INDUSTRIES,
        serverTime: new Date().toISOString(),
        pushReady: true
      };
      if (c.perms.memberManage) o.pendingCount = db.requests.filter(function (r) { return r.status === '待審核'; }).length;
      return o;
    },
    bind: function (c, d) {
      if (c.member) throw err('ALREADY_BOUND', '你已完成綁定');
      if (c.disabled) throw err('DISABLED', '這個 LINE 帳號對應的會員已停用，請洽秘書處');
      var name = normName(d.name), phone = normPhone(d.phone);
      if (!name) throw err('INVALID', '請輸入姓名');
      if (phone.length < 9) throw err('INVALID', '請輸入手機號碼');
      var match = db.members.filter(function (m) { return normName(m.name) === name && normPhone(m.phone) === phone; })[0];
      if (match) {
        if (match.status === '停用') throw err('DISABLED', '這位會員目前是停用狀態，請洽秘書處');
        if (match.lineUid && match.lineUid !== c.uid) throw err('BOUND_OTHER', '這位會員已綁定其他 LINE 帳號。如需更換手機或帳號，請洽秘書處解除綁定');
        match.lineUid = c.uid; match.lineName = c.lineName; match.boundAt = new Date().toISOString();
        return { status: 'bound' };
      }
      if (!d.request) return { status: 'notfound' };
      var ex = db.requests.filter(function (r) { return r.lineUid === c.uid && r.status === '待審核'; })[0];
      if (ex) { ex.name = d.name; ex.phone = phone; ex.note = d.note || ''; }
      else db.requests.push({ id: 'Q' + uid4(), name: d.name, phone: phone, lineUid: c.uid, lineName: c.lineName, note: d.note || '', status: '待審核', createdAt: new Date().toISOString() });
      return { status: 'pending', me: meOut(ctx()) };
    },
    event: function (c, d) { return evOut(findEvent(d.id, c), c, true); },
    updateMe: function (c, d) {
      if (!c.member) throw err('FORBIDDEN', '請先完成會員綁定');
      var email = String(d.email || '').trim();
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw err('INVALID', 'Email 格式不正確');
      var b = String(d.birthday || '').trim();
      if (b && (!/^\d{4}-\d{2}-\d{2}$/.test(b) || Date.parse(b) > Date.now())) throw err('INVALID', '生日日期不正確');
      saveSpouse(c.member, d.spouse);
      Object.assign(c.member, { company: String(d.company || '').trim().slice(0, 60), industry: String(d.industry || '').trim().slice(0, 30), email: email, birthday: b });
      return meOut(ctx());
    },
    updateSpouse: function (c, d) {
      if (!c.member) throw err('FORBIDDEN', '請先完成會員綁定');
      if (d.marital === undefined) throw err('INVALID', '請先選婚姻狀況');
      saveSpouse(c.member, d);
      return meOut(ctx());
    },
    phoneConsent: function (c, d) {
      if (!c.member) throw err('FORBIDDEN', '請先完成會員綁定');
      var now = new Date().toISOString();
      var phone = d.phone !== undefined ? !!d.phone : !!d.agree;
      c.member.phoneConsent = phone ? (c.member.phoneConsent || now) : '';
      if (d.email !== undefined) c.member.emailConsent = d.email ? (c.member.emailConsent || now) : '';
      return meOut(ctx());
    },
    register: function (c, d) {
      var e = findEvent(d.eventId, c);
      var regs = activeRegs(e.id), mine = null, others = 0;
      regs.forEach(function (r) { if (isMine(r, c)) mine = r; else if (attending(r)) others += r.count; });
      var now = new Date().toISOString(), note = String(d.note || '').slice(0, 200);
      if (d.reply === '請假') {
        var why = leaveClosedReason(e, c);
        if (why) throw err('REG_CLOSED', why);
        if (mine) Object.assign(mine, { status: '請假', note: note, attended: '', checkinBy: '', lineUid: c.uid, registeredBy: '' });
        else db.regs.push({ id: 'R' + uid4(), eventId: e.id, memberId: c.member.id, name: c.member.name, phone: c.member.phone, lineUid: c.uid, count: 1, note: note, status: '請假', attended: '', checkinBy: '', createdAt: now });
        return evOut(e, c, true);
      }
      var reason = closedReason(e, c, others, !!(mine && attending(mine)));
      if (reason) throw err('REG_CLOSED', reason);
      var count = Math.floor(Number(d.count) || 1);
      if (count < 1 || count > 10) throw err('INVALID', '報名人數請填 1 到 10 人');
      if (e.capacity > 0 && others + count > e.capacity) throw err('FULL', '名額不足，目前只剩 ' + Math.max(0, e.capacity - others) + ' 位');
      var name, phone, memberId = '';
      if (c.member) { name = c.member.name; phone = c.member.phone; memberId = c.member.id; }
      else {
        name = String(d.name || '').trim(); phone = normPhone(d.phone);
        if (!normName(name)) throw err('INVALID', '請填寫姓名');
        if (!/^09\d{8}$/.test(phone)) throw err('INVALID', '請填寫正確的手機號碼（09 開頭共 10 碼）');
      }
      if (mine) Object.assign(mine, { status: '報名', count: count, note: note, lineUid: c.uid, registeredBy: '' });
      else db.regs.push({ id: 'R' + uid4(), eventId: e.id, memberId: memberId, name: name, phone: phone, lineUid: c.uid, count: count, note: note, status: '報名', attended: '', checkinBy: '', createdAt: now });
      return evOut(e, c, true);
    },
    cancelRegistration: function (c, d) {
      var e = findEvent(d.eventId, c);
      if (Date.parse(e.start) <= Date.now()) throw err('REG_CLOSED', '活動已開始，無法取消');
      var mine = activeRegs(e.id).filter(function (r) { return isMine(r, c); })[0];
      if (!mine) throw err('NOT_FOUND', '你沒有回覆這個活動');
      mine.status = '取消';
      return evOut(e, c, true);
    },
    checkin: function (c, d) {
      var e = findEvent(d.eventId, c);
      var code = String(d.code || '').toUpperCase();
      if (!code || code !== String(e.checkinCode || '').toUpperCase()) throw err('INVALID', '報到碼不正確，請掃描現場的 QR code');
      if (!checkinWindow(e).open) throw err('CHECKIN_CLOSED', '目前不在報到時間（活動開始前 2 小時到結束後 3 小時）');
      var mine = activeRegs(e.id).filter(function (r) { return isMine(r, c); })[0];
      var now = new Date().toISOString(), already = false;
      if (mine) {
        if (mine.attended) already = true;
        else { mine.attended = now; mine.checkinBy = '掃碼報到'; if (!attending(mine)) { mine.status = '報名'; mine.count = 1; } }
      } else {
        if (!c.member) throw err('NOT_REGISTERED', '你沒有報名這場活動，請先到活動頁報名，或請工作人員協助');
        db.regs.push({ id: 'R' + uid4(), eventId: e.id, memberId: c.member.id, name: c.member.name, phone: c.member.phone, lineUid: c.uid, count: 1, note: '', status: '報名', attended: now, checkinBy: '掃碼報到', createdAt: now });
      }
      return { already: already, event: evOut(e, c, true) };
    },
    checkinQr: function (c, d) {
      var e = findEvent(d.eventId, c);
      if (!e.checkinCode || d.renew) {
        var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', code = '';
        for (var i = 0; i < 6; i++) code += chars.charAt(Math.floor(Math.random() * chars.length));
        e.checkinCode = code;
      }
      var win = checkinWindow(e);
      return { code: e.checkinCode, url: location.origin + location.pathname + '#/checkin/' + e.id + '/' + e.checkinCode, open: win.open, from: win.from, to: win.to };
    },
    proxyRegister: function (c, d) {
      var reply = d.reply || '出席';
      if (['出席', '請假', '取消'].indexOf(reply) < 0) throw err('INVALID', '回覆只能是出席、請假或取消');
      var e = findEvent(d.eventId, c);
      if (e.status === '取消') throw err('REG_CLOSED', '活動已取消');
      if (e.status !== '發布') throw err('REG_CLOSED', '活動尚未發布');
      var lvl = audLevel(e.audience), regs = activeRegs(e.id), now = new Date().toISOString();
      var started = Date.parse(e.start) <= Date.now(), ended = Date.parse(e.end || e.start) + (e.end ? 0 : 3 * 3600000) < Date.now();
      var m = null, row = null, guest = null;
      if (d.regId) {
        row = regs.filter(function (r) { return r.id === d.regId; })[0];
        if (!row) throw err('NOT_FOUND', '找不到這筆報名');
        if (row.memberId) m = membersById(row.memberId);
        if (!m) guest = { name: row.name, phone: row.phone };
      } else if (d.memberId) {
        m = membersById(d.memberId);
        if (!m) throw err('NOT_FOUND', '找不到這位會員');
      } else if (d.guest) {
        guest = { name: String(d.guest.name || '').trim().slice(0, 30), phone: normPhone(d.guest.phone) };
        if (!normName(guest.name)) throw err('INVALID', '請填寫姓名');
        if (!/^09\d{8}$/.test(guest.phone)) throw err('INVALID', '請填寫正確的手機號碼（09 開頭共 10 碼）');
        if (lvl > 0) throw err('INVALID', '非會員只能報名公開活動');
      } else throw err('INVALID', '請選擇要幫誰報名');
      if (m) {
        if (m.status === '停用') throw err('INVALID', m.name + ' 已停用');
        var ml = BY[m.role] ? BY[m.role].level : 0;
        if (lvl > ml) throw err('FORBIDDEN', m.name + '（' + m.role + '）看不到這場活動，可見對象是' + levelLabel(lvl));
        if (!row) row = regs.filter(function (r) { return r.memberId === m.id || (m.lineUid && r.lineUid === m.lineUid); })[0] || null;
      } else if (!row) row = regs.filter(function (r) { return !r.memberId && normPhone(r.phone) === guest.phone; })[0] || null;
      var who = m ? m.name : guest.name, by = c.member ? c.member.name : c.lineName, note = String(d.note || '').slice(0, 200), detail;
      if (reply === '取消') {
        if (!row) throw err('NOT_FOUND', who + ' 還沒有回覆這場活動');
        if (started) throw err('REG_CLOSED', '活動已開始，無法取消');
        if (row.attended) throw err('REG_CLOSED', who + ' 已經報到，不能取消');
        detail = '取消' + (attending(row) ? '報名' : '請假');
        Object.assign(row, { status: '取消', registeredBy: by });
      } else if (reply === '請假') {
        if (!m) throw err('INVALID', '非會員不用請假，要取消請選「取消報名」');
        if (ended) throw err('REG_CLOSED', '活動已結束');
        if (row) Object.assign(row, { status: '請假', count: 1, note: note, attended: '', checkinBy: '', registeredBy: by });
        else db.regs.push({ id: 'R' + uid4(), eventId: e.id, memberId: m.id, name: m.name, phone: m.phone, lineUid: m.lineUid, count: 1, note: note, status: '請假', attended: '', checkinBy: '', registeredBy: by, createdAt: now });
        detail = '請假' + (note ? '（' + note + '）' : '');
      } else {
        if (started) throw err('REG_CLOSED', '活動已開始，請改用報名名單的「現場加入」');
        var count = Math.floor(Number(d.count) || 1);
        if (count < 1 || count > 10) throw err('INVALID', '報名人數請填 1 到 10 人');
        var others = 0;
        regs.forEach(function (r) { if (r !== row && attending(r)) others += r.count; });
        if (e.capacity > 0 && others + count > e.capacity) throw err('FULL', '名額不足，目前只剩 ' + Math.max(0, e.capacity - others) + ' 位');
        if (row) Object.assign(row, { status: '報名', count: count, note: note, registeredBy: by }, attending(row) ? {} : { attended: '', checkinBy: '' });
        else db.regs.push({ id: 'R' + uid4(), eventId: e.id, memberId: m ? m.id : '', name: who, phone: m ? m.phone : guest.phone, lineUid: m ? m.lineUid : '', count: count, note: note, status: '報名', attended: '', checkinBy: '', registeredBy: by, createdAt: now });
        detail = '出席 ' + count + ' 人' + (note ? '（' + note + '）' : '');
      }
      audit(c, '代為報名', who, e.title + '：' + detail);
      var notified = false;
      if (d.notify && c.perms.push && m && m.lineUid) {
        notified = true;
        db.pushlog.push({ time: now, sender: by, audience: who, title: reply === '取消' ? '已幫你取消回覆' : reply === '請假' ? '已幫你請假' : '已幫你報名', content: e.title, recipients: 1, result: 'OK' });
      }
      return { event: evOut(e, c, true), notified: notified };
    },
    setAttendance: function (c, d) {
      var e = findEvent(d.eventId, c), regs = activeRegs(e.id), row = null, now = new Date().toISOString();
      if (d.regId) {
        row = regs.filter(function (r) { return r.id === d.regId; })[0];
        if (!row) throw err('NOT_FOUND', '找不到這筆報名');
      } else if (d.memberId) {
        var m = db.members.filter(function (x) { return x.id === d.memberId; })[0];
        if (!m) throw err('NOT_FOUND', '找不到這位會員');
        row = regs.filter(function (r) { return r.memberId === m.id || (m.lineUid && r.lineUid === m.lineUid); })[0];
        if (!row) {
          db.regs.push({ id: 'R' + uid4(), eventId: e.id, memberId: m.id, name: m.name, phone: m.phone, lineUid: m.lineUid, count: 1, note: '', status: '報名', attended: now, checkinBy: '現場加入', createdAt: now });
          return evOut(e, c, true);
        }
        d.attended = true;
      } else throw err('INVALID', '缺少報名編號或會員編號');
      if (d.attended) { row.attended = now; row.checkinBy = '幹部點名'; if (!attending(row)) { row.status = '報名'; row.count = 1; } }
      else { row.attended = ''; row.checkinBy = ''; }
      return evOut(e, c, true);
    },
    attendanceStats: function (c, d) {
      var year = Math.floor(Number(d.year)) || new Date().getFullYear();
      var idx = attendanceIndex(year);
      var members = membersAtLevel(1).map(function (m) {
        var a = memberAttendance(m.id, idx);
        return { id: m.id, name: m.name, role: m.role, level: BY[m.role].level, meetingAttended: a.meetingAttended, otherAttended: a.otherAttended };
      }).sort(function (a, b) { return (b.level - a.level) || (b.meetingAttended - a.meetingAttended) || (b.otherAttended - a.otherAttended); });
      var events = db.events.filter(function (e) {
        var s = new Date(e.start);
        return e.status === '發布' && s.getFullYear() === year && s.getTime() <= Date.now();
      }).map(function (e) {
        var regs = activeRegs(e.id).filter(attending);
        return { id: e.id, title: e.title, start: e.start, category: e.category, meeting: MEETING_CATS.indexOf(e.category) >= 0,
          attended: regs.filter(function (r) { return r.attended; }).length, registered: regs.length };
      }).sort(function (a, b) { return a.start.localeCompare(b.start); });
      var cy = new Date().getFullYear();
      return { year: year, meetingTotal: idx.meetingTotal, otherTotal: idx.otherTotal, members: members, events: events, years: [cy, cy - 1] };
    },
    exportAttendance: function (c, d) {
      var year = Math.floor(Number(d.year)) || new Date().getFullYear();
      audit(c, '匯出出席報表', year + ' 出席報表', '');
      return { name: year + ' 出席報表', url: 'https://docs.google.com/spreadsheets/d/demo#gid=1', demo: true };
    },
    auditLog: function () { return clone(db.audit).reverse(); },
    dues: function (c, d) { return duesList(c, Math.floor(Number(d.year)) || new Date().getFullYear()); },
    setDues: function (c, d) {
      var year = Math.floor(Number(d.year)) || new Date().getFullYear();
      if (year < 2000 || year > 2100) throw err('INVALID', '年度不正確');
      var m = membersById(d.memberId);
      if (!m) throw err('NOT_FOUND', '找不到這位會員');
      var rec = duesRec(year, m.id);
      if (!d.paid) {
        if (rec) { db.dues = db.dues.filter(function (r) { return r !== rec; }); audit(c, '取消會費紀錄', m.name + '（' + m.id + '）', (year - 1911) + ' 年度'); }
        return duesList(c, year);
      }
      var amt = String(d.amount === undefined || d.amount === null ? '' : d.amount).replace(/[^\d.]/g, '');
      var paidAt = d.paidAt ? new Date(d.paidAt + 'T12:00:00+08:00') : new Date();
      if (isNaN(paidAt.getTime())) throw err('INVALID', '繳費日期不正確');
      var row = { year: year, memberId: m.id, name: m.name, amount: amt === '' ? null : Number(amt), paidAt: paidAt.toISOString(), method: d.method || '', note: d.note || '', recordedBy: c.member.name };
      if (rec) Object.assign(rec, row); else db.dues.push(row);
      audit(c, '登錄會費', m.name + '（' + m.id + '）', (year - 1911) + ' 年度' + (row.amount !== null ? ' ' + row.amount + ' 元' : '') + (row.method ? '　' + row.method : ''));
      var saved = duesRec(year, m.id), rc = null;
      saved.snap = null;
      if (d.receipt === true) {
        if (!m.lineUid) rc = { status: 'unbound', message: m.name + ' 還沒綁定 LINE，收據沒有傳送' };
        else { saved.sentAt = new Date().toISOString(); rc = { status: 'sent', message: '' }; }
      }
      var res = duesList(c, year);
      if (rc) res.receipt = rc;
      return res;
    },
    calendarFeed: function (c, d) {
      if (!c.member) throw err('FORBIDDEN', '請先完成會員綁定');
      if (!c.member.calKey || d.reset) c.member.calKey = uid4() + uid4() + uid4() + uid4();
      var url = 'https://script.google.com/macros/s/DEMO/exec?cal=' + c.member.id + '.' + c.member.calKey;
      var webcal = url.replace(/^https:/, 'webcal:');
      return { url: url, webcal: webcal, google: 'https://calendar.google.com/calendar/render?cid=' + encodeURIComponent(webcal), reset: !!d.reset, demo: true };
    },
    saveDoc: function (c, d) {
      var x = d.doc || {};
      if (!String(x.title || '').trim()) throw err('INVALID', '請填寫文件標題');
      if (!/^https:\/\//.test(x.url || '')) throw err('INVALID', '請填寫 https:// 開頭的連結（例如 Google 雲端硬碟的分享連結）');
      var aud = BY[x.audience] ? x.audience : '會員';
      if (audLevel(aud) > c.level) aud = c.roleName;
      var rec = { title: x.title.trim(), category: pickCat('文件', x.category), url: x.url, description: x.description || '', audience: aud,
        status: x.status === '草稿' ? '草稿' : '發布', updatedAt: new Date().toISOString() };
      var row;
      if (x.id) {
        row = db.docs.filter(function (y) { return y.id === x.id; })[0];
        if (!row) throw err('NOT_FOUND', '找不到這份文件');
        Object.assign(row, rec);
      } else {
        row = Object.assign({ id: 'D' + uid4(), createdBy: c.member.name }, rec);
        db.docs.push(row);
      }
      return { doc: docOut(row), docs: visibleDocs(c) };
    },
    deleteDoc: function (c, d) {
      db.docs = db.docs.filter(function (x) { return x.id !== d.id; });
      return { id: d.id, deleted: true, docs: visibleDocs(c) };
    },
    meetings: function (c, d) {
      var all = visibleMeetings(c);
      var years = [];
      all.forEach(function (x) { if (x.year && years.indexOf(x.year) < 0) years.push(x.year); });
      years.sort(function (a, b) { return b - a; });
      var want = String(d.year || '');
      var year = (!want || want === 'all') ? 'all' : (years.indexOf(Number(want)) >= 0 ? Number(want) : 'all');
      return { years: years, year: year, total: all.length, canManage: !!c.perms.meetingManage, types: ['理事會', '理監事會', '監事會', '會員大會', '籌備會', '委員會', '其他'],
        meetings: all.filter(function (x) { return year === 'all' || x.year === year; }).map(function (x) { return meetingOut(x, c); }) };
    },
    meeting: function (c, d) {
      var x = db.meetings.filter(function (y) { return y.id === d.id; })[0];
      if (!x || !meetingVisible(x, c)) throw err('NOT_FOUND', '找不到這場會議，可能已被刪除或你沒有權限查看');
      return { meeting: meetingOut(x, c) };
    },
    saveMeeting: function (c, d) {
      var x = d.meeting || {};
      var title = String(x.title || '').trim();
      if (!title) throw err('INVALID', '請填寫會議名稱，例如「第三十屆第十一次理事會」');
      var year = Number(String(x.year || '').replace(/\D/g, '')) || 0;
      if (year > 1911) year -= 1911;
      if (!year && x.date) year = new Date(x.date).getFullYear() - 1911;
      if (!year) throw err('INVALID', '請填寫年度（民國年，例如 115）或會議時間');
      if (x.fileUrl && !/^https:\/\//.test(x.fileUrl)) throw err('INVALID', '檔案連結要以 https:// 開頭');
      var aud = BY[x.audience] ? x.audience : '會員';
      if (audLevel(aud) > c.level) aud = c.roleName;
      var motions = (x.motions || []).filter(function (m) { return String(m.subject || '').trim(); });
      if (motions.length > 60) throw err('INVALID', '一場會議最多 60 個議案');
      var rec = { year: year, term: Number(x.term) || '', seq: Number(x.seq) || '', type: x.type || '理事會', title: title, date: x.date || '', location: x.location || '',
        chair: x.chair || '', host: x.host || '', recorder: x.recorder || '', present: x.present || '', observers: x.observers || '', expected: x.expected || '', actual: x.actual || '',
        note: x.note || '', fileUrl: x.fileUrl || '', fileName: x.fileName || '', audience: aud, status: x.status === '草稿' ? '草稿' : '發布', updatedAt: new Date().toISOString() };
      if (Array.isArray(x.agenda)) rec.agenda = x.agenda.filter(function (a) { return String(a.t || '').trim(); }).slice(0, 40).map(function (a) { return { t: String(a.t).trim().replace(/[:：]\s*$/, ''), c: String(a.c || ''), k: a.k || '' }; });
      if (Array.isArray(x.affairs)) rec.affairs = x.affairs.filter(function (a) { return String((a.d || '') + (a.c || '') + (a.p || '') + (a.h || '')).trim(); }).slice(0, 30).map(function (a) { return { d: a.d || '', c: a.c || '', p: a.p || '', h: a.h || '' }; });
      var row;
      if (x.id) {
        row = db.meetings.filter(function (y) { return y.id === x.id; })[0];
        if (!row || !meetingVisible(row, c)) throw err('NOT_FOUND', '找不到這場會議');
        Object.assign(row, rec);
      } else {
        row = Object.assign({ id: 'MT' + uid4(), createdBy: c.member.name }, rec);
        db.meetings.push(row);
      }
      var oldIds = {};
      db.motions.filter(function (m) { return m.meetingId === row.id; }).forEach(function (m) { oldIds[m.id] = true; });
      db.motions = db.motions.filter(function (m) { return m.meetingId !== row.id; });
      motions.forEach(function (m, i) {
        db.motions.push({ id: m.id && oldIds[m.id] ? m.id : 'MO' + uid4(), meetingId: row.id, no: String(m.no || '').trim(), subject: String(m.subject).trim(), proposer: m.proposer || '', seconder: m.seconder || '',
          explain: m.explain || '', method: m.method || '', resolution: m.resolution || '', table: m.table || '', sort: i + 1 });
      });
      audit(c, x.id ? '修改會議紀錄' : '新增會議紀錄', title, motions.length + ' 個議案');
      return { meeting: meetingOut(row, c) };
    },
    deleteMeeting: function (c, d) {
      var row = db.meetings.filter(function (y) { return y.id === d.id; })[0];
      if (!row || !meetingVisible(row, c)) throw err('NOT_FOUND', '找不到這場會議');
      db.meetings = db.meetings.filter(function (y) { return y.id !== d.id; });
      db.motions = db.motions.filter(function (m) { return m.meetingId !== d.id; });
      return { id: d.id, deleted: true };
    },
    exportMeeting: function (c, d) {
      var row = db.meetings.filter(function (y) { return y.id === d.id; })[0];
      if (!row || !meetingVisible(row, c)) throw err('NOT_FOUND', '找不到這場會議');
      var kind = d.kind === 'minutes' ? 'minutes' : 'agenda';
      var t = String(row.title || '').replace(/\s+/g, '');
      var title = String(d.title || '').trim() || (/(議程|記錄|紀錄)$/.test(t) ? t : t + (/會議$/.test(t) ? '' : '會議') + (kind === 'minutes' ? '記錄' : '議程'));
      var url = 'https://drive.google.com/file/d/demo-export-' + uid4() + '/view';
      row.exports = row.exports || {};
      row.exports[kind] = { title: title, docx: url, pdf: url, at: new Date().toISOString(), by: c.member.name, demo: true };
      audit(c, '輸出會議文件', title, 'Word、PDF（示範）');
      return { kind: kind, title: title, docx: url, pdf: url, pdfError: '', shared: true, folderUrl: '', demo: true, meeting: meetingOut(row, c) };
    },
    uploadMeetingFile: function (c, d) {
      if (!/^(application\/pdf|image\/(jpeg|png)|application\/msword|application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document)$/.test(d.mime || '')) throw err('INVALID', '只能上傳 PDF、JPG、PNG 或 Word 檔');
      if (!d.base64) throw err('INVALID', '沒有收到檔案內容');
      return { url: 'https://drive.google.com/file/d/demo-upload-' + uid4() + '/view', name: d.name || '會議紀錄.pdf', shared: true, demo: true };
    },
    directory: function () {
      return db.members.filter(function (m) { return m.status !== '停用'; }).map(function (m) {
        var r = BY[m.role];
        return { id: m.id, name: m.name, role: m.role, level: r ? r.level : 0, title: m.title, company: m.company, industry: m.industry || '',
          phone: m.phoneConsent ? m.phone : '', phoneHidden: !m.phoneConsent, email: m.emailConsent ? m.email : '', emailHidden: !m.emailConsent && !!m.email,
          joinYear: m.joinYear, shop: shopOut(m) };
      }).sort(function (a, b) { return (b.level - a.level) || a.id.localeCompare(b.id); });
    },
    saveEvent: function (c, d) {
      var e = d.event || {};
      if (!String(e.title || '').trim()) throw err('INVALID', '請填寫活動標題');
      if (!e.start) throw err('INVALID', '請選擇開始時間');
      if (e.end && e.end < e.start) throw err('INVALID', '結束時間不能早於開始時間');
      if (e.deadline && e.deadline > e.start) throw err('INVALID', '報名截止不能晚於活動開始');
      var aud = BY[e.audience] ? e.audience : '訪客';
      if (audLevel(aud) > c.level) aud = c.roleName;
      var rec = {
        title: e.title.trim(), category: pickCat('活動', e.category), start: e.start, end: e.end || '',
        location: e.location || '', mapUrl: /^https:\/\//.test(e.mapUrl || '') ? e.mapUrl : '', description: e.description || '',
        imageUrl: /^https:\/\//.test(e.imageUrl || '') ? e.imageUrl : '', albumUrl: /^https:\/\//.test(e.albumUrl || '') ? e.albumUrl : '', audience: aud, deadline: e.deadline || '',
        capacity: Math.max(0, Math.floor(Number(e.capacity) || 0)), fee: e.fee || '', status: e.status === '草稿' ? '草稿' : '發布'
      };
      var row;
      if (e.id) {
        row = findEvent(e.id, c);
        if (row.status === '取消') rec.status = '取消';
        if (e.category && e.category === row.category) rec.category = row.category;
        Object.assign(row, rec);
      } else {
        row = Object.assign({ id: 'E' + uid4(), createdBy: c.member.name }, rec);
        db.events.push(row);
      }
      var out = { event: evOut(row, c, true), push: null };
      if (d.notify && row.status === '發布') {
        out.push = c.perms.push ? doPush(c, { mode: 'minRole', role: row.audience }, '新活動：' + row.title)
          : { skipped: true, message: '活動已儲存。你的角色沒有推播權限，所以沒有發送通知' };
      }
      return out;
    },
    cancelEvent: function (c, d) {
      var e = findEvent(d.id, c);
      e.status = '取消';
      audit(c, '取消活動', e.title, d.reason || '');
      var out = { event: evOut(e, c, true), push: null };
      if (d.notify) {
        if (!c.perms.push) out.push = { skipped: true, message: '活動已取消。你的角色沒有推播權限，所以沒有通知報名者' };
        else if (out.event.regPeople) out.push = doPush(c, { mode: 'event', eventId: e.id }, '活動取消：' + e.title, d.reason);
        else out.push = { skipped: true, message: '活動已取消。目前沒有報名者，不需要通知' };
      }
      return out;
    },
    saveNews: function (c, d) {
      var n = d.news || {};
      if (!String(n.title || '').trim()) throw err('INVALID', '請填寫標題');
      if (!String(n.content || '').trim()) throw err('INVALID', '請填寫內容');
      var aud = BY[n.audience] ? n.audience : '訪客';
      if (audLevel(aud) > c.level) aud = c.roleName;
      var rec = { title: n.title.trim(), category: pickCat('消息', n.category), content: n.content,
        imageUrl: /^https:\/\//.test(n.imageUrl || '') ? n.imageUrl : '', audience: aud, pinned: !!n.pinned, status: n.status === '草稿' ? '草稿' : '發布' };
      var row;
      if (n.id) {
        row = db.news.filter(function (x) { return x.id === n.id; })[0];
        if (!row) throw err('NOT_FOUND', '找不到這則消息');
        Object.assign(row, rec);
      } else {
        row = Object.assign({ id: 'N' + uid4(), createdBy: c.member.name, publishedAt: '' }, rec);
        db.news.push(row);
      }
      if (row.status === '發布' && !row.publishedAt) row.publishedAt = new Date().toISOString();
      var out = { news: newsOut(row), push: null };
      if (d.notify && row.status === '發布') {
        out.push = c.perms.push ? doPush(c, { mode: 'minRole', role: row.audience }, '消息：' + row.title)
          : { skipped: true, message: '消息已發布。你的角色沒有推播權限，所以沒有發送通知' };
      }
      return out;
    },
    deleteNews: function (c, d) {
      db.news = db.news.filter(function (x) { return x.id !== d.id; });
      return { id: d.id, deleted: true };
    },
    pushPreview: function (c, d) {
      var t = resolveAudience(c, d.audience);
      return { label: t.label, recipients: t.broadcast ? t.estimate : t.uids.length, broadcast: !!t.broadcast, quota: quota() };
    },
    push: function (c, d) {
      if (!String(d.title || '').trim()) throw err('INVALID', '請填寫通知標題');
      if (!String(d.text || '').trim()) throw err('INVALID', '請填寫通知內容');
      return doPush(c, d.audience, d.title, d.text);
    },
    schedulePush: function (c, d) {
      if (!String(d.title || '').trim()) throw err('INVALID', '請填寫通知標題');
      if (!String(d.text || '').trim()) throw err('INVALID', '請填寫通知內容');
      var t = Date.parse(d.sendAt || '');
      if (!t) throw err('INVALID', '請選擇預約發送時間');
      if (t < Date.now() + 2 * 60000) throw err('INVALID', '預約時間請設定在至少 2 分鐘之後；要馬上發送請選「立即發送」');
      if (t > Date.now() + 60 * DAY) throw err('INVALID', '預約時間不能超過 60 天後');
      var target = resolveAudience(c, d.audience);
      var row = { id: 'S' + uid4(), sendAt: new Date(t).toISOString(), audienceLabel: target.label, audience: clone(d.audience || {}), title: d.title.trim(), text: d.text,
        status: '待發送', sentAt: '', result: '', createdBy: c.member.name, createdAt: new Date().toISOString() };
      db.scheduled.push(row);
      return { scheduled: clone(row), list: scheduledList() };
    },
    scheduledPushes: function () { return scheduledList(); },
    cancelScheduledPush: function (c, d) {
      var x = db.scheduled.filter(function (y) { return y.id === d.id; })[0];
      if (!x) throw err('NOT_FOUND', '找不到這筆預約');
      if (x.status !== '待發送') throw err('INVALID', '這筆預約目前是「' + x.status + '」，無法取消');
      Object.assign(x, { status: '已取消', result: '由 ' + c.member.name + ' 取消' });
      return scheduledList();
    },
    prospects: function () {
      var roles = {};
      REQUIREMENTS.forEach(function (q) { (roles[q.role] = roles[q.role] || []).push({ name: q.name, categories: q.categories, need: q.need, desc: q.desc }); });
      return {
        requirements: Object.keys(roles).map(function (r) { return { role: r, items: roles[r] }; }),
        members: db.members.filter(function (m) { return m.status !== '停用' && roles[m.role]; }).map(function (m) {
          return { id: m.id, name: m.name, role: m.role, joinYear: m.joinYear, company: m.company, bound: !!m.lineUid, progress: progressFor(m) };
        })
      };
    },
    officers: function () {
      var current = db.members.filter(function (m) { return m.status !== '停用' && officerTitle(m); })
        .map(function (m) { return { memberId: m.id, name: m.name, role: m.role, title: officerTitle(m) }; });
      var terms = {};
      db.officers.forEach(function (r) { (terms[r.term] = terms[r.term] || []).push(clone(r)); });
      return { current: sortOfficers(current), terms: Object.keys(terms).sort(function (a, b) { return (honorYear(b) - honorYear(a)) || b.localeCompare(a); }).map(function (t) { return { term: t, list: sortOfficers(terms[t]) }; }), honors: honorsOut() };
    },
    saveHonor: function (c, d) {
      var kind = HONOR_LISTS[d.kind] ? d.kind : '';
      if (!kind) throw err('INVALID', '請選擇歷屆會長或歷屆主席');
      var list = db[HONOR_LISTS[kind]], label = kind === 'president' ? '會長' : '主席';
      var term = String(d.term || '').trim().slice(0, 20);
      if (!honorYear(term)) throw err('INVALID', '請填年度，例如 2025 或 民國114年');
      var title = '';
      if (kind === 'chair') {
        title = String(d.title || '').trim().slice(0, 40) || '主席';
        if (honorKind(title) !== 'chair') throw err('INVALID', '職稱要包含「主席」，例如：特友會主席');
      }
      var m = null, name;
      if (d.memberId) { m = membersById(d.memberId); if (!m) throw err('NOT_FOUND', '找不到這位會員'); name = m.name; }
      else {
        name = String(d.name || '').trim().slice(0, 30);
        if (!normName(name)) throw err('INVALID', '請選擇會員或填姓名');
        m = memberByName(name);
        if (m) name = m.name;
      }
      var row = null;
      if (d.key) {
        row = list.filter(function (r) { return honorKey(r) === d.key; })[0];
        if (!row) throw err('NOT_FOUND', '找不到這筆紀錄，可能已經被修改，請重新整理');
      }
      if (honorExists(kind, term, name, row)) throw err('INVALID', term + ' 已經有 ' + name + ' 的' + label + '紀錄');
      var rec = { term: term, termNo: String(d.termNo || '').trim().slice(0, 10), name: name, memberId: m ? m.id : '',
        company: m ? (m.company || '') : (row ? row.company : ''), note: String(d.note || '').trim().slice(0, 60) };
      if (kind === 'chair') rec.title = title === '主席' ? '' : title;
      if (row) Object.assign(row, rec); else list.push(rec);
      audit(c, (row ? '修改' : '新增') + '歷屆' + label, name, term);
      return A.officers(c);
    },
    deleteHonor: function (c, d) {
      var kind = HONOR_LISTS[d.kind] ? d.kind : '';
      if (!kind) throw err('INVALID', '請選擇歷屆會長或歷屆主席');
      var list = db[HONOR_LISTS[kind]];
      var row = list.filter(function (r) { return honorKey(r) === d.key; })[0];
      if (!row) throw err('NOT_FOUND', '找不到這筆紀錄，可能已經被刪除');
      list.splice(list.indexOf(row), 1);
      audit(c, '刪除歷屆' + (kind === 'president' ? '會長' : '主席'), row.name, row.term);
      return A.officers(c);
    },
    handover: function (c, d) {
      var term = String(d.term || '').trim().slice(0, 20);
      if (!term) throw err('INVALID', '請填寫卸任年度，例如 ' + new Date().getFullYear());
      var archive = d.archive || [], changes = d.changes || [];
      if (!archive.length && !changes.length) throw err('INVALID', '沒有要存檔或變更的資料');
      var patches = [];
      changes.forEach(function (x) {
        var m = membersById(x.id);
        if (!m) throw err('NOT_FOUND', '找不到會員 ' + x.id);
        var patch = {};
        if (x.role !== undefined && x.role !== m.role) {
          guardMember(c, m);
          if (!BY[x.role]) throw err('INVALID', '沒有「' + x.role + '」這個角色');
          if (BY[x.role].level > c.level) throw err('FORBIDDEN', '不能指派比自己高的角色（' + m.name + '）');
          if (m.id === c.member.id) throw err('FORBIDDEN', '交接時不能變更自己的角色，請交接後由新任管理員調整');
          patch.role = x.role;
        }
        if (x.title !== undefined && String(x.title).trim() !== (m.title || '')) { guardMember(c, m); patch.title = String(x.title).trim().slice(0, 40); }
        if (Object.keys(patch).length) patches.push([m, patch]);
      });
      var n = 0, honors = 0;
      archive.forEach(function (id) {
        var m = membersById(id);
        if (!m) return;
        db.officers = db.officers.filter(function (r) { return !(r.term === term && r.memberId === id); });
        db.officers.push({ term: term, memberId: id, name: m.name, role: m.role, title: officerTitle(m) || m.title });
        n++;
        var t = officerTitle(m), k = honorKind(t, true);   // 卸任的會長、主席加進歷屆名單
        if (k && !honorExists(k, term, m.name, null)) {
          var rec = { term: term, termNo: '', name: m.name, memberId: m.id, company: m.company || '', note: '' };
          if (k === 'chair') rec.title = t === '主席' ? '' : t;
          db[HONOR_LISTS[k]].push(rec);
          honors++;
        }
      });
      patches.forEach(function (p) { Object.assign(p[0], p[1]); });
      audit(c, '年度交接', term + ' 年度', '存檔 ' + n + ' 位、更新 ' + patches.length + ' 位' + (honors ? '、加入歷屆會長／主席 ' + honors + ' 位' : ''));
      return { term: term, archived: n, changed: patches.length, honors: honors, members: membersList() };
    },
    poll: function (c, d) { return pollOut(findPoll(d.id, c), c, true); },
    vote: function (c, d) {
      if (!c.member) throw err('FORBIDDEN', '請先完成會員綁定');
      var p = findPoll(d.pollId, c);
      if (!pollOpen(p)) throw err('CLOSED', '這份調查已經截止');
      var picked = [];
      (d.choices || []).forEach(function (i) { if (i >= 0 && i < p.options.length && picked.indexOf(p.options[i]) < 0) picked.push(p.options[i]); });
      if (!picked.length) throw err('INVALID', '請至少選一個選項');
      if (!p.multi && picked.length > 1) throw err('INVALID', '這份調查只能選一個');
      db.votes = db.votes.filter(function (v) { return !(v.pollId === p.id && v.memberId === c.member.id); });
      db.votes.push({ pollId: p.id, memberId: c.member.id, name: c.member.name, choices: picked, votedAt: new Date().toISOString() });
      return pollOut(p, c, true);
    },
    savePoll: function (c, d) {
      var x = d.poll || {};
      if (!String(x.title || '').trim()) throw err('INVALID', '請填寫調查標題');
      var opts = [];
      (x.options || []).forEach(function (o) { o = String(o || '').trim().slice(0, 60); if (o && opts.indexOf(o) < 0) opts.push(o); });
      if (opts.length < 2) throw err('INVALID', '請至少填兩個選項');
      if (opts.length > 20) throw err('INVALID', '選項最多 20 個');
      var aud = BY[x.audience] && BY[x.audience].level > 0 ? x.audience : '';
      if (aud && audLevel(aud) > c.level) aud = c.roleName;
      var rec = { title: x.title.trim().slice(0, 60), description: String(x.description || '').slice(0, 500), options: opts, multi: !!x.multi, audience: aud, deadline: x.deadline || '' };
      var row;
      if (x.id) { row = findPoll(x.id, c); Object.assign(row, rec); }
      else {
        if (rec.deadline && Date.parse(rec.deadline) <= Date.now()) throw err('INVALID', '截止時間要在現在之後');
        row = Object.assign({ id: 'P' + uid4(), status: '開放', createdBy: c.member.name, createdAt: new Date().toISOString() }, rec);
        db.polls.push(row);
      }
      var out = { poll: pollOut(row, c, true), push: null };
      if (d.notify) {
        out.push = c.perms.push ? doPush(c, { mode: 'minRole', role: row.audience || '預備會員' }, '調查：' + row.title)
          : { skipped: true, message: '調查已儲存。你的角色沒有推播權限，所以沒有發送通知' };
      }
      return out;
    },
    setPollStatus: function (c, d) {
      var p = findPoll(d.id, c);
      p.status = d.open ? '開放' : '關閉';
      if (d.open && p.deadline && Date.parse(p.deadline) <= Date.now()) p.deadline = '';
      return pollOut(p, c, true);
    },
    deletePoll: function (c, d) {
      var p = findPoll(d.id, c);
      db.polls = db.polls.filter(function (x) { return x !== p; });
      db.votes = db.votes.filter(function (v) { return v.pollId !== p.id; });
      return { id: p.id, deleted: true };
    },
    updateShop: function (c, d) {
      if (!c.member) throw err('FORBIDDEN', '請先完成會員綁定');
      var name = String(d.name || '').trim().slice(0, 40), url = String(d.url || '').trim();
      if (url && !/^https:\/\/\S+$/i.test(url)) {
        if (/^[\w.-]+\.[a-z]{2,}(\/\S*)?$/i.test(url)) url = 'https://' + url;
        else throw err('INVALID', '網址請以 https:// 開頭');
      }
      if (!name && (d.intro || d.address || d.offer)) throw err('INVALID', '請填寫商家名稱');
      var t = function (v, n) { return String(v || '').trim().slice(0, n); };
      Object.assign(c.member, name ? { shopName: name, shopIntro: t(d.intro, 500), shopAddress: t(d.address, 100), shopHours: t(d.hours, 60), shopOffer: t(d.offer, 100), shopUrl: url }
        : { shopName: '', shopIntro: '', shopAddress: '', shopHours: '', shopOffer: '', shopUrl: '' });
      return meOut(ctx());
    },
    pushLog: function () { return db.pushlog.slice().reverse().slice(0, 30); },
    members: function () { return membersList(); },
    spouses: function (c) {
      if (!c.perms.memberManage && !c.perms.duesManage) throw err('FORBIDDEN', '你的角色沒有這項權限');
      return { month: new Date().getMonth() + 1, list: db.members.filter(function (m) { return m.status !== '停用' && db.spouses[m.id]; }).map(function (m) {
        var s = spouseOut(m); return { memberId: m.id, memberName: m.name, title: m.title || m.role, name: s.name, month: s.month, day: s.day };
      }).sort(function (a, b) { return (a.month || 13) - (b.month || 13) || a.day - b.day; }) };
    },
    updateMember: function (c, d) {
      var m = db.members.filter(function (x) { return x.id === d.id; })[0];
      if (!m) throw err('NOT_FOUND', '找不到這位會員');
      guardMember(c, m);
      if (d.role !== undefined) {
        if (!BY[d.role]) throw err('INVALID', '沒有「' + d.role + '」這個角色');
        if (BY[d.role].level > c.level) throw err('FORBIDDEN', '不能指派比自己高的角色');
        m.role = d.role;
      }
      if (d.status !== undefined) m.status = d.status === '停用' ? '停用' : '啟用';
      if (d.title !== undefined && d.title !== m.title) { audit(c, '修改會員', m.name + '（' + m.id + '）', '職稱 ' + (m.title || '（空白）') + ' → ' + (d.title || '（空白）')); m.title = d.title; }
      if (d.company !== undefined) m.company = d.company;
      if (d.duesClass !== undefined && (d.duesClass || '') !== (m.duesClass || '')) { audit(c, '修改會員', m.name + '（' + m.id + '）', '會費身分 ' + (m.duesClass || '（空白）') + ' → ' + (d.duesClass || '（空白）')); m.duesClass = d.duesClass || ''; }
      if (d.spouse) { saveSpouse(m, d.spouse); audit(c, '修改會員', m.name + '（' + m.id + '）', d.spouse.married ? '更新配偶資料' : '移除配偶資料'); }
      return memberOut(m);
    },
    unbindMember: function (c, d) {
      var m = db.members.filter(function (x) { return x.id === d.id; })[0];
      if (!m) throw err('NOT_FOUND', '找不到這位會員');
      guardMember(c, m);
      m.lineUid = ''; m.lineName = ''; m.boundAt = '';
      return memberOut(m);
    },
    requests: function () { return requestsOut(); },
    handleRequest: function (c, d) {
      var q = db.requests.filter(function (r) { return r.id === d.id; })[0];
      if (!q) throw err('NOT_FOUND', '找不到這筆申請');
      if (q.status !== '待審核') throw err('INVALID', '這筆申請已經處理過了');
      var name = c.member.name, now = new Date().toISOString();
      if (d.decision === 'reject') {
        Object.assign(q, { status: '已拒絕', handledBy: name, handledAt: now });
      } else {
        var already = db.members.filter(function (m) { return m.lineUid === q.lineUid; })[0];
        if (already) throw err('INVALID', '這個 LINE 帳號已綁定會員 ' + already.name);
        var memberId;
        if (d.decision === 'link') {
          var m = db.members.filter(function (x) { return x.id === d.memberId; })[0];
          if (!m) throw err('NOT_FOUND', '找不到要綁定的會員');
          if (m.lineUid) throw err('INVALID', m.name + ' 已經綁定其他 LINE 帳號，請先解除綁定');
          m.lineUid = q.lineUid; m.lineName = q.lineName; m.boundAt = now; memberId = m.id;
        } else if (d.decision === 'create') {
          if (!BY[d.role]) throw err('INVALID', '請選擇角色');
          if (BY[d.role].level > c.level) throw err('FORBIDDEN', '不能指派比自己高的角色');
          memberId = 'M' + String(db.members.length + 1).padStart(3, '0');
          db.members.push({ id: memberId, name: q.name, phone: q.phone, role: d.role, title: d.title || '', company: '', email: '', joinYear: String(new Date().getFullYear()),
            status: '啟用', lineUid: q.lineUid, lineName: q.lineName, boundAt: now });
        } else throw err('INVALID', '未知的處理方式');
        Object.assign(q, { status: '已核准', handledBy: name, handledAt: now, memberId: memberId });
        if (d.notify) db.quota.used += 1;
      }
      return { decision: d.decision, requests: requestsOut() };
    }
  };
  var PERM = { directory: 'directory', saveEvent: 'eventManage', cancelEvent: 'eventManage', saveNews: 'newsManage', deleteNews: 'newsManage',
    saveDoc: 'newsManage', deleteDoc: 'newsManage', checkinQr: 'viewRegs', setAttendance: 'viewRegs', attendanceStats: 'viewRegs',
    pushPreview: 'push', push: 'push', pushLog: 'push', proxyRegister: 'regProxy', members: 'memberManage', updateMember: 'memberManage', unbindMember: 'memberManage',
    requests: 'memberManage', handleRequest: 'memberManage',
    prospects: 'viewRegs', officers: 'directory', handover: 'memberManage', saveHonor: 'memberManage', deleteHonor: 'memberManage', schedulePush: 'push', scheduledPushes: 'push', cancelScheduledPush: 'push',
    savePoll: 'newsManage', setPollStatus: 'newsManage', deletePoll: 'newsManage',
    auditLog: 'memberManage', dues: 'duesManage', setDues: 'duesManage', exportAttendance: 'viewRegs',
    saveMeeting: 'meetingManage', deleteMeeting: 'meetingManage', uploadMeetingFile: 'meetingManage', exportMeeting: 'meetingManage' };

  var failQueue = [];
  function call(action, data) {
    return new Promise(function (resolve, reject) {
      setTimeout(function () {
        try {
          if (failQueue.length) { var f = failQueue.shift(); throw err(f, f === 'BUSY' ? '目前使用的人比較多，請稍候幾秒再試一次' : '伺服器忙碌中'); }
          var fn = A[action];
          if (!fn) throw err('UNKNOWN_ACTION', '未知的動作：' + action);
          var c = ctx();
          if (PERM[action] && !c.perms[PERM[action]]) throw err('FORBIDDEN', '你的角色沒有這項權限');
          resolve(clone(fn(c, data || {})));
        } catch (e) {
          reject(e);
        }
      }, 260);
    });
  }

  seed();

  return {
    call: call,
    roleNames: function () { return Object.keys(IDENTITY); },
    getRole: function () { return current; },
    setRole: function (r) { if (IDENTITY[r]) current = r; },
    isFriend: function () { return friend[current]; },
    setFriend: function (v) { friend[current] = v; },
    reset: seed,
    /** 測試用：讓接下來幾次呼叫回傳忙碌錯誤，驗證自動重試 */
    failNext: function (code, n) { for (var i = 0; i < (n || 1); i++) failQueue.push(code || 'BUSY'); },
    bindHint: { name: '鄭凱文', phone: '0912000009' }
  };
})();
