/* =========================================================================
   XÁC THỰC TRANG QUẢN TRỊ
   - Tài khoản lưu ở data/admin.json, mật khẩu băm bằng scrypt + muối riêng
   - Lần đầu chạy: tạo tài khoản quản trị (không có mật khẩu mặc định)
   - Phiên đăng nhập: cookie HttpOnly + SameSite=Strict, hết hạn theo cấu hình
   - Chặn dò mật khẩu: sai 5 lần liên tiếp → khoá đăng nhập từ IP đó 15 phút
   - Nhật ký hoạt động: data/admin-log.json
   ========================================================================= */
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const store = require('./store');

const ACCOUNT_FILE = path.join(store.DATA_DIR, 'admin.json');
const LOG_FILE = path.join(store.DATA_DIR, 'admin-log.json');
const COOKIE = 'tk_session';
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60e3;

const sessions = new Map();   // token → { username, createdAt, expiresAt, lastSeen, ip, ua }
const fails = new Map();      // ip → { count, lockedUntil }

/* ------------------------------ Lưu trữ ------------------------------ */
function readJson(file, fallback) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function writeJson(file, value) {
    fs.mkdirSync(store.DATA_DIR, { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(value, null, 1), { mode: 0o600 });
    fs.renameSync(tmp, file);
}
const getAccounts = () => readJson(ACCOUNT_FILE, { users: [], sessionHours: 8 });
const saveAccounts = (a) => writeJson(ACCOUNT_FILE, a);

/**
 * Ghi một thao tác vào lịch sử.
 * @param {string} event     Tên thao tác, vd "Lưu cấu hình kiosk"
 * @param {string} detail    Mô tả ngắn
 * @param {object} req       Yêu cầu HTTP (để lấy người thực hiện, IP, trình duyệt); null = hệ thống
 * @param {object} opts      { category, changes: [{field, from, to}], ok, user }
 *   category: 'dang-nhap' | 'bao-mat' | 'cau-hinh' | 'du-lieu'
 */
const MAX_LOG = 5000;
function audit(event, detail, req, opts = {}) {
    const log = readJson(LOG_FILE, []);
    let user = opts.user;
    if (!user && req) { const s = getSession(req); user = s ? s.username : ''; }
    log.unshift({
        id: crypto.randomBytes(6).toString('hex'),
        at: new Date().toISOString(),
        user: user || (req ? '' : 'Hệ thống'),
        category: opts.category || 'khac',
        event,
        detail: detail || '',
        changes: Array.isArray(opts.changes) && opts.changes.length ? opts.changes.slice(0, 50) : undefined,
        ok: opts.ok === false ? false : true,
        ip: req ? clientIp(req) : '',
        ua: req ? String(req.headers['user-agent'] || '').slice(0, 160) : ''
    });
    writeJson(LOG_FILE, log.slice(0, MAX_LOG));
}
const getAudit = () => readJson(LOG_FILE, []);

/** So sánh 2 cấu hình, trả về danh sách trường thay đổi kèm nhãn tiếng Việt */
function diffObjects(before, after, labels) {
    const out = [];
    for (const [k, label] of Object.entries(labels)) {
        const a = before ? before[k] : undefined, b = after ? after[k] : undefined;
        if (JSON.stringify(a) !== JSON.stringify(b)) out.push({ field: label, from: a, to: b });
    }
    return out;
}

/** Lọc + phân trang lịch sử thao tác */
function queryAudit({ q = '', category = '', user = '', from = '', to = '', result = '', page = 1, size = 50 } = {}) {
    const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
    const nq = norm(q).trim();
    const fromT = from ? new Date(from + 'T00:00:00').getTime() : null;
    const toT = to ? new Date(to + 'T23:59:59.999').getTime() : null;
    const all = getAudit();
    const rows = all.filter((e) => {
        const t = new Date(e.at).getTime();
        if (category && (e.category || 'khac') !== category) return false;
        if (user && (e.user || '') !== user) return false;
        if (result === 'ok' && e.ok === false) return false;
        if (result === 'fail' && e.ok !== false) return false;
        if (fromT && t < fromT) return false;
        if (toT && t > toT) return false;
        if (nq) {
            const hay = norm([e.event, e.detail, e.user, e.ip, ...(e.changes || []).map((c) => `${c.field} ${c.from} ${c.to}`)].join(' '));
            if (!hay.includes(nq)) return false;
        }
        return true;
    });
    size = Math.min(200, Math.max(10, Number(size) || 50));
    const pages = Math.max(1, Math.ceil(rows.length / size));
    page = Math.min(pages, Math.max(1, Number(page) || 1));
    return {
        total: rows.length, page, pages, size,
        rows: rows.slice((page - 1) * size, page * size),
        users: [...new Set(all.map((e) => e.user).filter(Boolean))],
        allRows: rows
    };
}

/* ------------------------------ Mật khẩu ------------------------------ */
function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
    const hash = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
    return { salt, hash };
}
function verifyPassword(password, user) {
    const { hash } = hashPassword(password, user.salt);
    return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(user.hash, 'hex'));
}
function passwordProblem(pw, username) {
    if (typeof pw !== 'string' || pw.length < 10) return 'Mật khẩu cần ít nhất 10 ký tự.';
    if (pw.length > 200) return 'Mật khẩu quá dài.';
    if (!/[a-zA-ZÀ-ỹ]/.test(pw) || !/\d/.test(pw)) return 'Mật khẩu cần có cả chữ và số.';
    if (username && pw.toLowerCase().includes(username.toLowerCase())) return 'Mật khẩu không được chứa tên đăng nhập.';
    return null;
}
const validUsername = (u) => typeof u === 'string' && /^[a-zA-Z0-9._-]{3,32}$/.test(u);

/* ------------------------------- Phiên ------------------------------- */
// Trên hosting, ứng dụng chạy sau proxy (Nginx/Apache/Passenger): đặt TRUST_PROXY=1 để lấy IP thật của người dùng
// và nhận biết kết nối HTTPS. Không bật khi chạy trực tiếp, vì header X-Forwarded-* có thể bị giả mạo.
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
function clientIp(req) {
    if (TRUST_PROXY) {
        const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
        if (xff) return xff.slice(0, 64);
    }
    return (req.socket && req.socket.remoteAddress) || '';
}
function isHttps(req) {
    return !!(req.socket && req.socket.encrypted) || (TRUST_PROXY && String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https');
}

function parseCookies(req) {
    const out = {};
    (req.headers.cookie || '').split(';').forEach((p) => {
        const i = p.indexOf('=');
        if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
    });
    return out;
}

function getSession(req) {
    const token = parseCookies(req)[COOKIE];
    if (!token) return null;
    const s = sessions.get(token);
    if (!s) return null;
    if (Date.now() > s.expiresAt) { sessions.delete(token); return null; }
    s.lastSeen = Date.now();
    return { token, ...s };
}

function cookieHeader(token, maxAgeSec, req) {
    // Thêm Secure khi chạy HTTPS (hosting) để cookie không bao giờ đi qua kết nối không mã hoá
    return `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSec}${req && isHttps(req) ? '; Secure' : ''}`;
}

function createSession(username, req) {
    const hours = getAccounts().sessionHours || 8;
    const token = crypto.randomBytes(32).toString('hex');
    sessions.set(token, {
        username, createdAt: Date.now(), expiresAt: Date.now() + hours * 3600e3, lastSeen: Date.now(),
        ip: clientIp(req), ua: String(req.headers['user-agent'] || '').slice(0, 160)
    });
    return { token, cookie: cookieHeader(token, Math.round(hours * 3600), req) };
}

const clearCookie = (req) => cookieHeader('', 0, req);

/* --------------------------- Nghiệp vụ --------------------------- */
const needsSetup = () => getAccounts().users.length === 0;

function setup(username, password, req) {
    if (!needsSetup()) throw httpError(409, 'Tài khoản quản trị đã được tạo.');
    if (!validUsername(username)) throw httpError(400, 'Tên đăng nhập 3–32 ký tự, chỉ gồm chữ không dấu, số, dấu chấm, gạch.');
    const problem = passwordProblem(password, username);
    if (problem) throw httpError(400, problem);
    const acc = getAccounts();
    acc.users.push({ username, ...hashPassword(password), createdAt: new Date().toISOString(), lastLogin: null });
    saveAccounts(acc);
    audit('Tạo tài khoản quản trị', username, req, { category: 'bao-mat', user: username });
    return createSession(username, req);
}

function login(username, password, req) {
    const ip = clientIp(req);
    const f = fails.get(ip);
    if (f && f.lockedUntil > Date.now()) {
        const mins = Math.ceil((f.lockedUntil - Date.now()) / 60e3);
        throw httpError(429, `Đăng nhập sai quá nhiều lần. Thử lại sau ${mins} phút.`);
    }
    const acc = getAccounts();
    const user = acc.users.find((u) => u.username === username);
    const ok = user && typeof password === 'string' && verifyPassword(password, user);
    if (!ok) {
        if (!user) hashPassword(String(password || 'x')); // tốn thời gian như khi có tài khoản
        const prev = f && f.lockedUntil && f.lockedUntil <= Date.now() ? null : f; // hết khoá → đếm lại
        const count = (prev ? prev.count : 0) + 1;
        fails.set(ip, { count, lockedUntil: count >= MAX_FAILS ? Date.now() + LOCK_MS : 0 });
        audit('Đăng nhập thất bại', count >= MAX_FAILS ? 'Sai quá 5 lần – khoá 15 phút' : `Sai tên đăng nhập hoặc mật khẩu (lần ${count})`, req,
            { category: 'dang-nhap', ok: false, user: String(username || '(trống)').slice(0, 40) });
        throw httpError(401, count >= MAX_FAILS
            ? 'Sai tên đăng nhập hoặc mật khẩu. Đăng nhập bị khoá 15 phút.'
            : `Sai tên đăng nhập hoặc mật khẩu (còn ${MAX_FAILS - count} lần thử).`);
    }
    fails.delete(ip);
    user.lastLogin = new Date().toISOString();
    saveAccounts(acc);
    audit('Đăng nhập', 'Đăng nhập thành công', req, { category: 'dang-nhap', user: username });
    return createSession(username, req);
}

function logout(req) {
    const s = getSession(req);
    if (s) { audit('Đăng xuất', '', req, { category: 'dang-nhap', user: s.username }); sessions.delete(s.token); }
}

function changePassword(session, current, next, req) {
    const acc = getAccounts();
    const user = acc.users.find((u) => u.username === session.username);
    if (!user || !verifyPassword(String(current || ''), user)) throw httpError(400, 'Mật khẩu hiện tại không đúng.');
    const problem = passwordProblem(next, user.username);
    if (problem) throw httpError(400, problem);
    Object.assign(user, hashPassword(next), { passwordChangedAt: new Date().toISOString() });
    saveAccounts(acc);
    // Đăng xuất mọi phiên khác của tài khoản này
    for (const [t, s] of sessions) if (s.username === user.username && t !== session.token) sessions.delete(t);
    audit('Đổi mật khẩu', 'Đã đổi mật khẩu và đăng xuất các phiên khác', req, { category: 'bao-mat' });
}

function logoutOthers(session, req) {
    let n = 0;
    for (const [t] of sessions) if (t !== session.token) { sessions.delete(t); n++; }
    audit('Đăng xuất các phiên khác', `${n} phiên bị đăng xuất`, req, { category: 'bao-mat' });
    return n;
}

function setSessionHours(hours, req) {
    const h = Number(hours);
    if (!Number.isFinite(h) || h < 1 || h > 72) throw httpError(400, 'Thời hạn phiên từ 1 đến 72 giờ.');
    const acc = getAccounts();
    const before = acc.sessionHours || 8;
    acc.sessionHours = Math.round(h);
    saveAccounts(acc);
    audit('Đổi thời hạn phiên đăng nhập', '', req, {
        category: 'bao-mat', changes: before !== acc.sessionHours ? [{ field: 'Tự đăng xuất sau (giờ)', from: before, to: acc.sessionHours }] : []
    });
    return acc.sessionHours;
}

function securityInfo(session) {
    const acc = getAccounts();
    const user = acc.users.find((u) => u.username === session.username) || {};
    return {
        username: session.username,
        lastLogin: user.lastLogin, passwordChangedAt: user.passwordChangedAt || user.createdAt,
        sessionHours: acc.sessionHours || 8,
        sessions: [...sessions.entries()].map(([t, s]) => ({
            current: t === session.token, ip: s.ip, ua: s.ua,
            createdAt: new Date(s.createdAt), expiresAt: new Date(s.expiresAt), lastSeen: new Date(s.lastSeen)
        })),
        recentLogins: getAudit().filter((e) => e.category === 'dang-nhap').slice(0, 8)
    };
}

function httpError(status, message) { return Object.assign(new Error(message), { status }); }

// Dọn phiên hết hạn
setInterval(() => { const now = Date.now(); for (const [t, s] of sessions) if (now > s.expiresAt) sessions.delete(t); }, 10 * 60e3).unref();

module.exports = {
    needsSetup, setup, login, logout, getSession, changePassword, logoutOthers, setSessionHours,
    securityInfo, audit, diffObjects, queryAudit, clearCookie, httpError
};
