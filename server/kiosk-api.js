/* =========================================================================
   API CHO KIOSK NIÊM YẾT & NỘP HỒ SƠ
   - Danh mục TTHC lấy từ dữ liệu của trang thống kê (data/tthc.json)
   - Chi tiết thủ tục, danh sách phường/xã, link nộp hồ sơ: hỏi Cổng DVC Quốc gia
     (có lưu đệm để kiosk mở nhanh và không gọi Cổng liên tục)
   - Mã QR tạo trên máy chủ (thư viện qrcode – MIT)
   ========================================================================= */
'use strict';

const fs = require('fs');
const path = require('path');
const { post } = require('./crawler');
const store = require('./store');
const QRCode = require('qrcode/lib/core/qrcode');
const QRSvg = require('qrcode/lib/renderer/svg-tag');

const PORTAL = 'https://dichvucong.gov.vn';
const quiet = () => {};
const str = (v) => (v == null ? '' : String(v)).trim();

/* ---------------------------- Bộ nhớ đệm ---------------------------- */
function memo(ttlMs, max = 500) {
    const map = new Map();
    return {
        get(k) { const h = map.get(k); if (!h) return undefined; if (Date.now() - h.t > ttlMs) { map.delete(k); return undefined; } return h.v; },
        set(k, v) { map.set(k, { t: Date.now(), v }); if (map.size > max) map.delete(map.keys().next().value); return v; },
        delete(k) { map.delete(k); }
    };
}
const detailCache = memo(6 * 3600e3, 800);
const submitCache = memo(6 * 3600e3, 2000);

/* ------------------------- Danh mục cho kiosk ------------------------ */
function kioskData() {
    const d = store.getData();
    if (!d) return null;
    return {
        province: d.province,
        fetchedAt: d.meta.fetchedAt,
        records: d.records.filter((r) => r.active).map((r) => ({
            id: r.id, ma: r.ma, ten: r.ten, linhVuc: r.linhVuc, coQuan: r.coQuan,
            capTinh: r.capTinh, capXa: r.capXa, mucDo: r.mucDo, loai: r.loai,
            nganhDoc: !!r.nganhDoc, rieng: !!r.rieng, soQD: r.soQD || '', coPhi: r.coPhi
        }))
    };
}

/* --------------------------- Chi tiết TTHC --------------------------- */
const UNIT = { WORKING_DAY: 'ngày làm việc', DAY: 'ngày', HOUR: 'giờ', WORKING_HOUR: 'giờ làm việc', MONTH: 'tháng' };
const METHOD = { ONLINE: 'Trực tuyến', POSTAL: 'Dịch vụ bưu chính', DIRECT: 'Trực tiếp' };
const names = (arr) => (Array.isArray(arr) ? arr.map((c) => str(c && c.name)).filter(Boolean) : []);

function simplify(d) {
    const methods = (d.executionMethods || []).map((m) => {
        const unit = UNIT[str(m.processingTimeUnit)] || '';
        const fees = [];
        (m.fees || []).forEach((f) => {
            const label = f && f.type === 'FEE' ? 'Lệ phí' : 'Phí';
            const val = Number((f && f.value) || 0);
            const desc = str(f && f.description);
            if (val > 0) fees.push(`${label}: ${val.toLocaleString('vi-VN')} đồng${desc ? ` (${desc})` : ''}`);
            else if (desc) fees.push(desc);
        });
        return {
            method: METHOD[str(m.submissionMethod)] || str(m.submissionMethod),
            time: unit ? `${str(m.processingTime)} ${unit}` : str(m.processingTime) && str(m.processingTime) !== '0' ? str(m.processingTime) : '',
            fees: fees.length ? [...new Set(fees)].join('; ') : 'Không thu phí',
            description: str(m.description)
        };
    });
    const documents = [];
    (d.executionCases || []).forEach((c) => (c.profileComponents || []).forEach((p) => {
        const name = str(p && p.name);
        if (name) documents.push({ group: str(c && c.name), name, original: Number(p.originalQty || 0), copy: Number(p.copyQty || 0), required: !!p.required });
    }));
    const levels = [];
    if (d.isMinistry) levels.push('Cấp Bộ');
    if (d.isProvince) levels.push('Cấp tỉnh');
    if (d.isWard) levels.push('Cấp xã');
    const pp = d.procedureProposal || {};
    return {
        id: str(d.id), code: str(d.codeNotation || d.code), name: str(d.name),
        decisionNumber: str(pp.proposalNumber) || str(d.decisionNo),
        decisionDate: pp.decisionDate || null,
        levels, fields: names(d.categoriesDetails), promulgate: str(d.departmentPromulgateName),
        subjects: names(d.subjectTypesDetails), executingAgencies: names(d.unitGroupsExecuting),
        isFullProcess: !!d.isFullProcess,
        steps: (d.executionSteps || []).map((s) => str(s && s.description)).filter(Boolean),
        methods, documents,
        legalBases: (d.legalBasisesDetails || []).map((l) => ({ code: str(l.code), name: str(l.name) })),
        requirements: str(d.requirementsAndConditions),
        results: (d.resultsDetails || []).map((l) => ({ code: str(l.code), name: str(l.name) })),
        detailUrl: `${PORTAL}/thu-tuc-hanh-chinh/${str(d.id)}`
    };
}

async function procedureDetail(id) {
    const hit = detailCache.get(id);
    if (hit) return hit;
    const d = await post('/configuring/formality/get-formality-by-citizen', { id }, quiet);
    return detailCache.set(id, simplify(d));
}

/* ------------------------- Tỉnh và phường/xã ------------------------- */
const AREA_TTL = 30 * 86400e3;
const areaFile = (code) => path.join(store.DATA_DIR, `khu-vuc-${code}.json`);

async function listAll(apiPath, body) {
    const rows = [];
    let lastId = '';
    for (let page = 0; page < 40; page++) {
        const data = await post(apiPath, lastId ? { ...body, lastId } : body, quiet);
        const batch = data.rows || [];
        rows.push(...batch);
        const total = Number(data.count || 0);
        if (!batch.length || !data.lastId || data.lastId === lastId || (total && rows.length >= total)) break;
        lastId = data.lastId;
    }
    return rows;
}

async function areas(provinceCode) {
    if (!/^\d{1,3}$/.test(provinceCode)) throw new Error('Mã tỉnh không hợp lệ');
    try {
        const cached = JSON.parse(fs.readFileSync(areaFile(provinceCode), 'utf8'));
        if (Date.now() - cached.t < AREA_TTL && cached.wards.length) return cached;
    } catch { /* chưa có đệm */ }
    const provinces = await listAll('/configuring/province-vn/list-by-citizen', { page: 1 });
    const province = provinces.find((p) => p.code === provinceCode);
    if (!province) throw new Error('Không tìm thấy tỉnh có mã ' + provinceCode + ' trên Cổng');
    const wards = (await listAll('/configuring/ward/list-by-citizen', { provinceCode }))
        .map((w) => ({ id: w.id, code: w.code, name: w.name }))
        .sort((a, b) => a.name.localeCompare(b.name, 'vi'));
    const out = { t: Date.now(), province: { id: province.id, code: province.code, name: province.name }, wards };
    fs.mkdirSync(store.DATA_DIR, { recursive: true });
    fs.writeFileSync(areaFile(provinceCode), JSON.stringify(out));
    return out;
}

/* -------------------------- Link nộp hồ sơ --------------------------- */
const toHttps = (u) => { const s = str(u); if (!s) return ''; if (s.startsWith('https://')) return s; if (s.startsWith('http://')) return 'https://' + s.slice(7); return 'https://' + s; };
const isTrue = (v) => v === true || String(v).toLowerCase() === 'true';

// Dựng giống nút "Nộp trực tuyến" của Cổng
function submitUrlOfRow(r) {
    if (isTrue(r.isEssential)) {
        if (r.formalityFormState === 'PENDING') return null;
        const qs = new URLSearchParams({
            formalityCaseId: str(r.formalityCaseId), formalityId: str(r.formalityId), departmentId: str(r.departmentId),
            categoryId: str(r.categoryInfo && r.categoryInfo[0] && r.categoryInfo[0].categoryId), isFormalityCaseTest: isTrue(r.isTesting) ? 'true' : 'false'
        });
        return `${PORTAL}/nop-ho-so?${qs}`;
    }
    const base = toHttps(r.citizenUrl);
    try { if (!base || new URL(base).protocol !== 'https:') return null; } catch { return null; }
    const qs = new URLSearchParams({ MaTTHC: str(r.formalityCode), MaCoQuanThucHien: str(r.departmentCode), MaDVC: str(r.formalityCaseCode), MaTTHCDP: str(r.formalityCode), vneid: '1' });
    return base.includes('?') ? `${base}${/[?&]$/.test(base) ? '' : '&'}${qs}` : `${base}?${qs}`;
}

async function submitUrl(id, provinceCode, wardCode) {
    const key = `${id}|${provinceCode}|${wardCode}`;
    const hit = submitCache.get(key);
    if (hit) return hit;
    const area = await areas(provinceCode);
    const ward = area.wards.find((w) => w.code === wardCode);
    const listUrl = ward
        ? `${PORTAL}/tim-kiem-thu-tuc-hanh-chinh?${new URLSearchParams({ formalityId: id, province: area.province.id, ministry: '', ward: ward.id, searchType: 'PROVINCE', commune: 'WARD', provinceCode, wardCode })}`
        : `${PORTAL}/thu-tuc-hanh-chinh/${id}`;
    let direct = null, departments = [];
    try {
        const data = await post('/submitting/formality/list-department-url-by-citizen', {
            formalityId: id, formalityCaseId: '', departmentId: '', departmentParentId: '', limit: 10, lastId: '', q: '',
            implementLevel: '', formalityTargetType: '', provinceCode, wardCode
        }, quiet);
        const rows = data.rows || [];
        departments = [...new Set(rows.map((r) => str(r.departmentName)).filter(Boolean))];
        const urls = [...new Set(rows.map(submitUrlOfRow).filter(Boolean))];
        if (urls.length === 1) direct = urls[0];
    } catch { /* Cổng lỗi → dùng trang danh sách */ }
    return submitCache.set(key, { url: direct || listUrl, direct: !!direct, departments, ward: ward ? ward.name : null });
}

/* -------------------------------- QR -------------------------------- */
function qrSvg(text) {
    const q = QRCode.create(text, { errorCorrectionLevel: 'M' });
    return QRSvg.render(q, { margin: 2, color: { dark: '#000000ff', light: '#ffffffff' } });
}

/* ----------------------- Cấu hình kiosk (dùng chung) ----------------------- */
const CONFIG_FILE = path.join(store.DATA_DIR, 'kiosk-config.json');
const KIOSK_DEFAULTS = {
    title: 'BẢNG NIÊM YẾT THỦ TỤC HÀNH CHÍNH',
    subtitle: 'TRUNG TÂM PHỤC VỤ HÀNH CHÍNH CÔNG XÃ BA CHẼ',
    slogan: 'Chuyên nghiệp - Minh bạch - Kịp thời - Hiệu quả',
    provinceCode: '22', wardCode: '06970', wardName: 'Xã Ba Chẽ',
    scope: 'xa', includeNganhDoc: false, includeNoiBo: false,
    groupBy: 'linhVuc', sortBy: 'count_desc', cardsPerPage: 10, columns: 5,
    colorTheme: 'red', bannerBg: 'white', autoSlide: 0, idleReset: 120,
    showCount: true, showDepartment: true, showStats: true,
    footerText: 'Dùng Camera điện thoại hoặc Zalo quét mã QR để tra cứu toàn văn và nộp hồ sơ trực tuyến.',
    marquee: 'Chào mừng Quý công dân và Doanh nghiệp đến giao dịch tại Bộ phận Tiếp nhận và Trả kết quả!',
    hotline: ''
};
// Kiểu và giá trị cho phép của từng trường
const KIOSK_RULES = {
    title: ['text', 120], subtitle: ['text', 160], slogan: ['text', 160], footerText: ['text', 200], marquee: ['text', 200], hotline: ['text', 60],
    provinceCode: ['re', /^\d{1,3}$/], wardCode: ['re', /^\d{3,6}$/], wardName: ['text', 80],
    scope: ['enum', ['xa', 'tinh', 'all']], groupBy: ['enum', ['linhVuc', 'coQuan', 'mucDo']], sortBy: ['enum', ['count_desc', 'name_asc']],
    colorTheme: ['enum', ['red', 'burgundy', 'blue', 'emerald']], bannerBg: ['enum', ['white', 'red', 'blue', 'slate']],
    cardsPerPage: ['enum', [8, 10, 12, 15, 18, 999]], columns: ['enum', [4, 5, 6]], autoSlide: ['enum', [0, 10, 15, 30]], idleReset: ['enum', [0, 60, 120, 300]],
    includeNganhDoc: ['bool'], includeNoiBo: ['bool'], showCount: ['bool'], showDepartment: ['bool'], showStats: ['bool']
};

function getKioskConfig() {
    let saved = {};
    try { saved = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch { /* dùng mặc định */ }
    return { ...KIOSK_DEFAULTS, ...saved };
}

function saveKioskConfig(input) {
    const cfg = getKioskConfig();
    for (const [k, [type, rule]] of Object.entries(KIOSK_RULES)) {
        if (!(k in input)) continue;
        const v = input[k];
        if (type === 'text' && typeof v === 'string') cfg[k] = v.replace(/[\u0000-\u001f]/g, '').trim().slice(0, rule);
        else if (type === 're' && typeof v === 'string' && rule.test(v)) cfg[k] = v;
        else if (type === 'enum' && rule.includes(typeof rule[0] === 'number' ? Number(v) : v)) cfg[k] = typeof rule[0] === 'number' ? Number(v) : v;
        else if (type === 'bool' && typeof v === 'boolean') cfg[k] = v;
    }
    if (!cfg.title) cfg.title = KIOSK_DEFAULTS.title;
    fs.mkdirSync(store.DATA_DIR, { recursive: true });
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 1));
    return cfg;
}

const resetKioskConfig = () => { try { fs.unlinkSync(CONFIG_FILE); } catch { /* chưa có */ } return getKioskConfig(); };

/* ------------------------------ Router ------------------------------ */
async function handle(req, res, url, send) {
    const p = url.pathname, q = url.searchParams;
    const isId = (s) => /^[0-9a-f-]{36}$/i.test(s || '');
    if (p === '/api/kiosk/data') {
        const d = kioskData();
        return d ? send(res, 200, d) : send(res, 404, { error: 'Chưa có dữ liệu. Vào trang Quản trị để cập nhật lần đầu.' });
    }
    if (p === '/api/kiosk/config') return send(res, 200, getKioskConfig());
    if (p === '/api/kiosk/procedure') {
        if (!isId(q.get('id'))) return send(res, 400, { error: 'Thiếu mã thủ tục' });
        return send(res, 200, await procedureDetail(q.get('id')));
    }
    if (p === '/api/kiosk/areas') {
        const a = await areas(q.get('provinceCode') || '22');
        return send(res, 200, { province: a.province, wards: a.wards });
    }
    if (p === '/api/kiosk/submit-url') {
        if (!isId(q.get('id'))) return send(res, 400, { error: 'Thiếu mã thủ tục' });
        return send(res, 200, await submitUrl(q.get('id'), q.get('provinceCode') || '22', q.get('wardCode') || ''));
    }
    if (p === '/api/qr') {
        const text = q.get('text') || '';
        if (!text || text.length > 800) return send(res, 400, 'Nội dung QR không hợp lệ', 'text/plain; charset=utf-8');
        res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=86400' });
        return res.end(qrSvg(text));
    }
    return false;
}

module.exports = { handle, getKioskConfig, saveKioskConfig, resetKioskConfig };
