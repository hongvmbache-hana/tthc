/* =========================================================================
   MÁY CHỦ TRANG THỐNG KÊ
   - Phục vụ trang web (thongke-app/): thống kê, kiosk (công khai)
   - Trang quản trị /quan-tri.html: cần đăng nhập
   - API công khai: /api/data, /api/kiosk/*, /api/qr
   - API quản trị (cần phiên đăng nhập): /api/admin/*
   - Bộ hẹn giờ tự cập nhật dữ liệu theo lịch đã cài
   Chạy:  node server/server.js      (mặc định http://127.0.0.1:8080)
   Biến môi trường tuỳ chọn:
     PORT=8080          cổng (hosting thường tự cấp)
     HOST=127.0.0.1     đặt 0.0.0.0 để máy khác truy cập được (tự là 0.0.0.0 khi NODE_ENV=production)
     TRUST_PROXY=1      khi chạy sau proxy HTTPS của hosting (lấy IP thật, cookie Secure)
   ========================================================================= */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { crawl } = require('./crawler');
const store = require('./store');
const kiosk = require('./kiosk-api');
const auth = require('./auth');

const ROOT = path.resolve(__dirname, '..');
// PORT có thể là số hoặc đường dẫn socket (một số hosting như Passenger cấp dạng này)
const RAW_PORT = process.env.PORT;
const PORT = RAW_PORT && !/^\d+$/.test(RAW_PORT) ? RAW_PORT : (+RAW_PORT || 8080);
const HOST = process.env.HOST || (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1');
// Thư mục không bao giờ phục vụ trực tiếp
const PRIVATE_DIRS = ['server', 'data'].map((d) => path.join(ROOT, d) + path.sep);

const TYPES = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon'
};

/* ------------------------- Trạng thái cập nhật ------------------------- */
const job = { running: false, startedAt: null, progress: null, log: [] };

function log(line) {
    const stamp = new Date().toLocaleTimeString('vi-VN');
    const text = `[${stamp}] ${line}`;
    job.log.push(text);
    if (job.log.length > 300) job.log.shift();
    console.log(text);
}

/* --------------------- Nhãn & cách hiển thị giá trị trong lịch sử --------------------- */
const DAYS = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
const SCHEDULE_LABELS = { enabled: 'Bật cập nhật tự động', mode: 'Tần suất', time: 'Giờ chạy', weekday: 'Thứ', everyHours: 'Số giờ giữa 2 lần', provinceName: 'Tỉnh/thành phố' };
const KIOSK_LABELS = {
    title: 'Tiêu đề bảng', subtitle: 'Tên đơn vị', slogan: 'Khẩu hiệu', wardName: 'Phường/xã tiếp nhận',
    scope: 'Phạm vi', includeNganhDoc: 'Gồm TTHC ngành dọc', includeNoiBo: 'Gồm TTHC nội bộ',
    groupBy: 'Phân nhóm thẻ', sortBy: 'Sắp xếp', cardsPerPage: 'Số thẻ mỗi trang', columns: 'Số cột',
    colorTheme: 'Màu thẻ', bannerBg: 'Màu đầu trang', autoSlide: 'Tự chuyển trang', idleReset: 'Tự về trang chủ',
    showCount: 'Hiện số TTHC trên thẻ', showDepartment: 'Hiện cơ quan trên thẻ', showStats: 'Hiện thống kê đầu trang',
    footerText: 'Dòng hướng dẫn', marquee: 'Chữ chạy', hotline: 'Đường dây nóng'
};
const VALUE_TEXT = {
    'Tần suất': { daily: 'Hằng ngày', weekly: 'Hằng tuần', hours: 'Mỗi N giờ' },
    'Phạm vi': { xa: 'Cấp xã', tinh: 'Cấp tỉnh', all: 'Tất cả' },
    'Phân nhóm thẻ': { linhVuc: 'Lĩnh vực', coQuan: 'Cơ quan công bố', mucDo: 'Mức độ DVC' },
    'Sắp xếp': { count_desc: 'Nhiều thủ tục trước', name_asc: 'Tên A → Z' },
    'Màu thẻ': { red: 'Đỏ', burgundy: 'Đỏ đô', blue: 'Xanh dương', emerald: 'Xanh lục' },
    'Màu đầu trang': { white: 'Trắng', red: 'Đỏ', blue: 'Xanh đậm', slate: 'Đen xám' }
};
function prettyChanges(changes) {
    return changes.map((c) => {
        const fmt = (v) => {
            if (typeof v === 'boolean') return v ? 'Có' : 'Không';
            if (c.field === 'Thứ') return DAYS[v] || v;
            if (c.field === 'Tự chuyển trang' || c.field === 'Tự về trang chủ') return Number(v) ? `${v} giây` : 'Tắt';
            if (c.field === 'Số thẻ mỗi trang' && Number(v) === 999) return 'Tất cả';
            const map = VALUE_TEXT[c.field];
            return map && map[v] ? map[v] : (v === '' || v == null ? '(trống)' : v);
        };
        return { field: c.field, from: fmt(c.from), to: fmt(c.to) };
    });
}

async function runUpdate(trigger, byUser) {
    if (job.running) return false;
    const settings = store.getSettings();
    Object.assign(job, { running: true, startedAt: new Date().toISOString(), progress: null, log: [] });
    log(`Bắt đầu cập nhật (${trigger === 'schedule' ? 'theo lịch' : 'thủ công'}) – ${settings.provinceName}`);
    const entry = { startedAt: job.startedAt, trigger, province: settings.provinceName };
    try {
        const result = await crawl({
            provinceName: settings.provinceName,
            log,
            onProgress: (p) => { job.progress = p; },
            detailCache: store.getDetailCache(),
            saveCache: store.saveDetailCache,
            excludedAgencies: settings.excludedAgencies || []
        });
        const summary = store.applySnapshot(result);
        Object.assign(entry, { ok: true, counts: result.meta.counts, changes: summary });
        log(summary.baseline
            ? `Hoàn tất: lập mốc dữ liệu đầu tiên với ${result.records.length} TTHC.`
            : `Hoàn tất: ${result.records.length} TTHC · ${summary.new} mới · ${summary.amended} sửa đổi · ${summary.abolished} bãi bỏ.`);
    } catch (err) {
        Object.assign(entry, { ok: false, error: err.message });
        log('LỖI: ' + err.message);
    } finally {
        entry.finishedAt = new Date().toISOString();
        store.addHistory(entry);
        const secs = Math.round((new Date(entry.finishedAt) - new Date(entry.startedAt)) / 1000);
        const c = entry.changes;
        auth.audit(entry.ok ? 'Cập nhật dữ liệu hoàn tất' : 'Cập nhật dữ liệu bị lỗi',
            entry.ok
                ? `${entry.counts.total} TTHC · ${c.baseline ? 'lập mốc' : `${c.new} mới, ${c.amended} sửa đổi, ${c.abolished} bãi bỏ`} · ${Math.floor(secs / 60)} phút ${secs % 60} giây`
                : entry.error,
            null, { category: 'du-lieu', ok: !!entry.ok, user: trigger === 'schedule' ? 'Hệ thống (theo lịch)' : (byUser || 'Hệ thống') });
        job.running = false;
        job.progress = null;
        scheduleNext();
    }
    return true;
}

/* ------------------------------ Hẹn giờ ------------------------------- */
let nextRun = null;

function computeNextRun(s, from = new Date()) {
    if (!s.enabled) return null;
    if (s.mode === 'hours') {
        const last = store.getHistory()[0];
        const base = last ? new Date(last.startedAt) : from;
        const next = new Date(base.getTime() + s.everyHours * 3600e3);
        return next > from ? next : new Date(from.getTime() + 60e3);
    }
    const [hh, mm] = s.time.split(':').map(Number);
    const next = new Date(from);
    next.setHours(hh, mm, 0, 0);
    if (s.mode === 'weekly') {
        let add = (s.weekday - next.getDay() + 7) % 7;
        if (add === 0 && next <= from) add = 7;
        next.setDate(next.getDate() + add);
    } else if (next <= from) {
        next.setDate(next.getDate() + 1);
    }
    return next;
}

function scheduleNext() { nextRun = computeNextRun(store.getSettings()); }

setInterval(() => {
    if (nextRun && !job.running && Date.now() >= nextRun.getTime()) {
        nextRun = null;
        runUpdate('schedule');
    }
}, 20e3);

/* -------------------------------- HTTP -------------------------------- */
const SECURITY_HEADERS = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'X-Frame-Options': 'SAMEORIGIN'
};
const ADMIN_CSP = "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; " +
    "font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'";

function send(res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
    res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...SECURITY_HEADERS, ...extra });
    res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function readBody(req) {
    return new Promise((resolve, reject) => {
        let data = '';
        req.on('data', (c) => { data += c; if (data.length > 1e5) req.destroy(); });
        req.on('end', () => {
            try {
                const v = data ? JSON.parse(data) : {};
                resolve(v && typeof v === 'object' && !Array.isArray(v) ? v : {});
            } catch { reject(Object.assign(new Error('JSON không hợp lệ'), { status: 400 })); }
        });
        req.on('error', reject);
    });
}

/* Chống giả mạo yêu cầu (CSRF): mọi POST phải mang header riêng của trang quản trị
   và (nếu trình duyệt gửi Origin) phải đến từ chính máy chủ này. */
function sameOrigin(req) {
    if (req.headers['x-requested-with'] !== 'tk-admin') return false;
    const origin = req.headers.origin;
    if (!origin) return true;
    try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

function statusPayload() {
    const data = store.getData();
    return {
        running: job.running, startedAt: job.startedAt, progress: job.progress, log: job.log,
        settings: store.getSettings(), nextRun, serverTime: new Date(),
        data: data ? { province: data.province, meta: data.meta, baselineAt: data.baselineAt,
            active: data.records.filter((r) => r.active).length, abolished: data.records.filter((r) => !r.active).length } : null,
        history: store.getHistory().slice(0, 30),
        recentChanges: store.getChangelog().slice(-100).reverse(),
        network: { host: HOST, port: PORT, lanOpen: HOST !== '127.0.0.1' && HOST !== 'localhost' }
    };
}

async function handleAuthApi(req, res, url) {
    const route = req.method + ' ' + url.pathname;
    if (route === 'GET /api/auth/state') {
        const s = auth.getSession(req);
        return send(res, 200, { needsSetup: auth.needsSetup(), loggedIn: !!s, username: s ? s.username : null });
    }
    if (req.method !== 'POST') return send(res, 404, { error: 'Không có API này' });
    if (!sameOrigin(req)) return send(res, 403, { error: 'Yêu cầu không hợp lệ' });
    const body = await readBody(req);
    if (route === 'POST /api/auth/setup') {
        const { cookie } = auth.setup(String(body.username || '').trim(), body.password, req);
        return send(res, 200, { ok: true }, undefined, { 'Set-Cookie': cookie });
    }
    if (route === 'POST /api/auth/login') {
        const { cookie } = auth.login(String(body.username || '').trim(), body.password, req);
        return send(res, 200, { ok: true }, undefined, { 'Set-Cookie': cookie });
    }
    if (route === 'POST /api/auth/logout') {
        auth.logout(req);
        return send(res, 200, { ok: true }, undefined, { 'Set-Cookie': auth.clearCookie(req) });
    }
    return send(res, 404, { error: 'Không có API này' });
}

async function handleAdminApi(req, res, url) {
    const session = auth.getSession(req);
    if (!session) return send(res, 401, { error: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.' });
    if (req.method === 'POST' && !sameOrigin(req)) return send(res, 403, { error: 'Yêu cầu không hợp lệ' });
    const route = req.method + ' ' + url.pathname;
    switch (route) {
        case 'GET /api/admin/status':
            return send(res, 200, { ...statusPayload(), username: session.username });
        case 'POST /api/admin/update': {
            const started = runUpdate('manual', session.username);
            if (started) auth.audit('Bắt đầu cập nhật dữ liệu', 'Cập nhật thủ công từ Cổng DVC Quốc gia', req, { category: 'du-lieu' });
            return send(res, started ? 202 : 409, started ? { ok: true } : { error: 'Đang có một lần cập nhật chạy' });
        }
        case 'POST /api/admin/schedule': {
            const before = store.getSettings();
            const s = store.saveSettings(await readBody(req));
            scheduleNext();
            const changes = prettyChanges(auth.diffObjects(before, s, SCHEDULE_LABELS));
            auth.audit('Sửa lịch cập nhật tự động', changes.length ? `${changes.length} mục thay đổi` : 'Lưu lại, không có thay đổi', req, { category: 'cau-hinh', changes });
            return send(res, 200, { settings: s, nextRun });
        }
        case 'GET /api/admin/agencies': {
            // Cơ quan công bố đang có trong dữ liệu (kèm số TTHC) + danh sách đang loại trừ
            const data = store.getData();
            const counts = new Map();
            (data ? data.records : []).filter((r) => r.active).forEach((r) => counts.set(r.coQuan, (counts.get(r.coQuan) || 0) + 1));
            return send(res, 200, {
                agencies: [...counts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name, 'vi')),
                excluded: store.getSettings().excludedAgencies || []
            });
        }
        case 'POST /api/admin/excluded': {
            if (job.running) return send(res, 409, { error: 'Đang cập nhật dữ liệu, vui lòng đợi xong rồi lưu.' });
            const before = store.getSettings().excludedAgencies || [];
            const s = store.saveSettings({ excludedAgencies: (await readBody(req)).agencies });
            const after = s.excludedAgencies;
            const purged = store.purgeAgencies(after);
            const added = after.filter((a) => !before.includes(a)), removed = before.filter((a) => !after.includes(a));
            const changes = [
                ...added.map((a) => ({ field: 'Thêm vào danh sách loại trừ', from: '—', to: a })),
                ...removed.map((a) => ({ field: 'Bỏ khỏi danh sách loại trừ', from: a, to: '—' }))
            ];
            auth.audit('Sửa danh sách cơ quan loại trừ',
                `${after.length} cơ quan bị loại trừ` + (purged.records ? ` · gỡ ${purged.records} TTHC khỏi hệ thống` : ''),
                req, { category: 'cau-hinh', changes });
            return send(res, 200, { excluded: after, purged, note: removed.length ? 'TTHC của cơ quan vừa bỏ loại trừ sẽ có lại ở lần cập nhật dữ liệu kế tiếp.' : '' });
        }
        case 'GET /api/admin/kiosk-config':
            return send(res, 200, kiosk.getKioskConfig());
        case 'POST /api/admin/kiosk-config': {
            const body = await readBody(req);
            const before = kiosk.getKioskConfig();
            const cfg = body.reset ? kiosk.resetKioskConfig() : kiosk.saveKioskConfig(body);
            const changes = prettyChanges(auth.diffObjects(before, cfg, KIOSK_LABELS));
            auth.audit(body.reset ? 'Khôi phục cấu hình kiosk mặc định' : 'Sửa cấu hình kiosk',
                changes.length ? `${changes.length} mục thay đổi` : 'Lưu lại, không có thay đổi', req, { category: 'cau-hinh', changes });
            return send(res, 200, cfg);
        }
        case 'GET /api/admin/audit': {
            const q = Object.fromEntries(url.searchParams);
            const r = auth.queryAudit(q);
            delete r.allRows;
            return send(res, 200, r);
        }
        case 'GET /api/admin/audit.csv': {
            const { allRows } = auth.queryAudit({ ...Object.fromEntries(url.searchParams), page: 1, size: 10 });
            const CAT = { 'dang-nhap': 'Đăng nhập', 'bao-mat': 'Bảo mật', 'cau-hinh': 'Cấu hình', 'du-lieu': 'Dữ liệu', khac: 'Khác' };
            const cell = (v) => {
                let s = String(v == null ? '' : v);
                if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // chặn chèn công thức khi mở bằng Excel
                return '"' + s.replace(/"/g, '""') + '"';
            };
            const lines = [['Thời gian', 'Người thực hiện', 'Nhóm', 'Thao tác', 'Chi tiết', 'Nội dung thay đổi', 'Kết quả', 'Địa chỉ IP'].map(cell).join(',')];
            for (const e of allRows) {
                lines.push([
                    new Date(e.at).toLocaleString('vi-VN'), e.user, CAT[e.category] || 'Khác', e.event, e.detail,
                    (e.changes || []).map((c) => `${c.field}: ${c.from} → ${c.to}`).join('\n'),
                    e.ok === false ? 'Thất bại' : 'Thành công', e.ip
                ].map(cell).join(','));
            }
            auth.audit('Xuất lịch sử thao tác', `${allRows.length} dòng`, req, { category: 'bao-mat' });
            const stamp = new Date().toISOString().slice(0, 10);
            return send(res, 200, '﻿' + lines.join('\r\n'), 'text/csv; charset=utf-8',
                { 'Content-Disposition': `attachment; filename="lich-su-thao-tac_${stamp}.csv"` });
        }
        case 'GET /api/admin/security':
            return send(res, 200, auth.securityInfo(session));
        case 'POST /api/admin/password': {
            const body = await readBody(req);
            auth.changePassword(session, body.current, body.next, req);
            return send(res, 200, { ok: true });
        }
        case 'POST /api/admin/session-hours': {
            const hours = auth.setSessionHours((await readBody(req)).hours, req);
            return send(res, 200, { sessionHours: hours });
        }
        case 'POST /api/admin/logout-others':
            return send(res, 200, { count: auth.logoutOthers(session, req) });
        default:
            return send(res, 404, { error: 'Không có API này' });
    }
}

async function handleApi(req, res, url) {
    if (url.pathname.startsWith('/api/auth/')) return handleAuthApi(req, res, url);
    if (url.pathname.startsWith('/api/admin/')) return handleAdminApi(req, res, url);
    if (req.method === 'GET' && (url.pathname.startsWith('/api/kiosk/') || url.pathname === '/api/qr')) {
        if ((await kiosk.handle(req, res, url, send)) !== false) return;
    }
    if (req.method === 'GET' && url.pathname === '/api/data') {
        const data = store.getData();
        if (!data) return send(res, 404, { error: 'Chưa có dữ liệu. Vào trang Quản trị để cập nhật lần đầu.' });
        return send(res, 200, { ...data, changelog: store.getChangelog() });
    }
    return send(res, 404, { error: 'Không có API này' });
}

function redirect(res, to) { send(res, 302, '', 'text/plain', { Location: to }); }

function serveStatic(req, res, url) {
    let p;
    try { p = decodeURIComponent(url.pathname); } catch { return send(res, 400, 'Bad Request', 'text/plain'); }
    if (p.endsWith('/')) p += 'index.html';

    // Trang quản trị: cần đăng nhập; trang cũ chuyển sang trang mới
    if (p === '/quan-ly.html') return redirect(res, '/quan-tri.html');
    if (p === '/quan-tri.html' && !auth.getSession(req)) return redirect(res, '/dang-nhap.html');
    if (p === '/dang-nhap.html' && auth.getSession(req)) return redirect(res, '/quan-tri.html');

    const file = path.normalize(path.join(ROOT, p));
    // Không phục vụ tệp ngoài thư mục trang, mã máy chủ và dữ liệu (tài khoản, nhật ký…)
    if (!file.startsWith(ROOT + path.sep) || PRIVATE_DIRS.some((d) => file.startsWith(d)) ||
        path.relative(ROOT, file).split(path.sep).some((seg) => seg.startsWith('.'))) {
        return send(res, 403, 'Forbidden', 'text/plain');
    }
    const isAdminPage = p === '/quan-tri.html' || p === '/dang-nhap.html';
    fs.readFile(file, (err, buf) => {
        if (err) return send(res, 404, 'Không tìm thấy', 'text/plain; charset=utf-8');
        send(res, 200, buf, TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
            isAdminPage ? { 'Content-Security-Policy': ADMIN_CSP, 'X-Frame-Options': 'DENY' } : {});
    });
}

const server = http.createServer(async (req, res) => {
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch { return send(res, 400, 'Bad Request', 'text/plain'); }
    try {
        if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
        if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method Not Allowed', 'text/plain');
        serveStatic(req, res, url);
    } catch (err) {
        if (!err.status) console.error('Lỗi xử lý yêu cầu', req.method, url.pathname, err);
        // Lỗi nghiệp vụ (có status) trả nguyên văn; lỗi nội bộ không lộ chi tiết ra ngoài
        if (!res.headersSent) send(res, err.status || 500, { error: err.status ? err.message : 'Lỗi máy chủ, vui lòng thử lại.' });
    }
});

const onListen = () => {
    scheduleNext();
    const where = typeof PORT === 'string' ? `socket ${PORT}` : `http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`;
    console.log(`Trang thống kê:   ${where}/`);
    console.log(`Trang quản trị:   ${where}/quan-tri.html`);
    if (auth.needsSetup()) console.log('Chưa có tài khoản quản trị → mở trang quản trị để tạo tài khoản.');
    console.log(nextRun ? `Lần cập nhật tự động kế tiếp: ${nextRun.toLocaleString('vi-VN')}` : 'Cập nhật tự động: đang tắt');
    if (process.argv.includes('--update-now') || !store.getData()) {
        console.log(store.getData() ? 'Cập nhật ngay theo yêu cầu…' : 'Chưa có dữ liệu → tải lần đầu…');
        runUpdate('manual');
    }
};
if (typeof PORT === 'string') server.listen(PORT, onListen);
else server.listen(PORT, HOST, onListen);
