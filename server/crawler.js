/* =========================================================================
   BỘ TẢI DỮ LIỆU TTHC TỪ CỔNG DỊCH VỤ CÔNG QUỐC GIA (dichvucong.gov.vn)
   -------------------------------------------------------------------------
   Dùng các API công khai mà chính trang dichvucong.gov.vn gọi khi tra cứu:
     - submitting/formality/list-all-public-formality-by-citizen  (danh mục TTHC)
     - configuring/formality/list-formality-case-by-citizen        (DVC trực tuyến)
     - configuring/citizen/department/list-with-location           (mã cơ quan tỉnh)
   Gọi tuần tự, có giãn cách giữa các lần gọi để không gây tải cho Cổng.
   ========================================================================= */
'use strict';

const API = 'https://dichvucong.gov.vn/api/v1';
const HEADERS = {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
    'User-Agent': 'thongke-tthc/1.0 (cong cu thong ke noi bo)'
};
const PAGE_SIZE = 200;          // tối đa Cổng cho phép
const DELAY_MS = 500;           // giãn cách giữa 2 lần gọi (tối đa ~2 yêu cầu/giây)
const MAX_RETRY = 4;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function post(path, body, log) {
    for (let attempt = 1; ; attempt++) {
        await sleep(DELAY_MS);
        let status = 0, text = '';
        try {
            const res = await fetch(API + path, { method: 'POST', headers: HEADERS, body: JSON.stringify(body), signal: AbortSignal.timeout(60000) });
            status = res.status;
            text = await res.text();
            const json = JSON.parse(text);
            if (json.code === 'OK' && json.data) return json.data;
            throw new Error(json.message || 'Phản hồi không hợp lệ');
        } catch (err) {
            const reason = text.startsWith('<') ? 'Cổng trả về trang HTML (có thể đang bận/giới hạn truy cập)' : err.message;
            if (attempt >= MAX_RETRY) throw Object.assign(new Error(`Cổng DVC Quốc gia không phản hồi (${reason}, HTTP ${status})`), { status: 502 });
            const wait = 5000 * attempt;
            log(`  ! Lỗi lần ${attempt}: ${reason}. Thử lại sau ${wait / 1000}s…`);
            await sleep(wait);
        }
    }
}

// Lấy hết các trang của một danh sách (phân trang bằng lastId)
async function fetchAllPages(path, baseBody, listKey, label, log, progress) {
    const all = [];
    let lastId = '', total = null;
    for (;;) {
        const data = await post(path, { ...baseBody, limit: PAGE_SIZE, lastId }, log);
        const items = data[listKey] || [];
        if (total === null) total = data.total || 0;
        all.push(...items);
        progress(label, all.length, total);
        if (!items.length || all.length >= total || !data.lastId || data.lastId === lastId) break;
        lastId = data.lastId;
    }
    return all;
}

async function findProvince(name, log) {
    const data = await post('/configuring/citizen/department/list-with-location',
        { type: 'PROVINCE', levels: ['PROVINCE'], agencyLevel: 'level_1', name, limit: 10 }, log);
    const rows = data.rows || [];
    if (!rows.length) throw new Error(`Không tìm thấy tỉnh/thành "${name}" trên Cổng DVC Quốc gia`);
    return rows[0]; // { id, code, name }
}

const LOAI = { STANDARD: 'Tiêu chuẩn', SPECIFIC: 'Đặc thù', INTERCONNECTED: 'Liên thông', INTERNAL: 'Nội bộ' };
const loaiLabel = (t) => LOAI[t] || (/INTERNAL/i.test(t || '') ? 'Nội bộ' : (t || 'Tiêu chuẩn'));
const LOCAL_PROMULGATOR = /^(ubnd|ủy ban nhân dân|uỷ ban nhân dân)\s/i;
// Cơ quan ngành dọc (trung ương quản lý theo ngành tại địa phương)
const VERTICAL = /(thuế|hải quan|kho bạc|công an|quân sự|biên phòng|bảo hiểm xã hội|thống kê|thi hành án|ngân hàng nhà nước|tòa án|toà án|viện kiểm sát|quản lý thị trường|cảnh sát)/i;

/* ---------------------------------------------------------------------
   CHI TIẾT TỪNG TTHC: ngày quyết định công bố, ngày cập nhật, ngành dọc, phí
   Lưu đệm vào data/details.json; mỗi lần chỉ tải TTHC mới / có thay đổi,
   cộng thêm một phần TTHC lâu chưa kiểm tra để bắt các sửa đổi "âm thầm".
   --------------------------------------------------------------------- */
const DETAIL_REFRESH_PER_RUN = 250;
const signature = (r) => [r.ma, r.ten, r.trangThaiCong, r.linhVuc, r.coQuanThucHien, r.loai].join('|');

function extractDetail(d) {
    const pp = d.procedureProposal || {};
    const fees = [...(d.fees || []), ...(d.executionMethods || []).flatMap((m) => m.fees || [])];
    const coPhi = fees.some((f) => Number(f.value) > 0 || (f.description && !/^\s*(không|miễn)/i.test(f.description)));
    return {
        soQD: (pp.proposalNumber || pp.decisionNumber || d.decisionNo || '').trim(),
        ngayQD: pp.decisionDate || null,          // ngày quyết định công bố
        ngayCongKhai: pp.publicationDate || null, // ngày công khai trên Cổng
        ngayTao: d.createdAt || null,
        ngaySua: d.updatedAt || null,
        nganhDoc: !!d.isVertical,
        noiBo: !!d.isInternal,
        coPhi
    };
}

async function fetchDetails(records, cache, { log, progress, saveCache }) {
    const now = Date.now();
    const need = [];
    const stale = [];
    for (const r of records) {
        const c = cache[r.id];
        if (!c || c.sig !== signature(r)) need.push(r);
        else stale.push(r);
    }
    stale.sort((a, b) => cache[a.id].checkedAt - cache[b.id].checkedAt);
    const todo = [...need, ...stale.slice(0, DETAIL_REFRESH_PER_RUN)];
    log(`Tải chi tiết ${todo.length} TTHC (${need.length} mới/thay đổi, ${Math.min(stale.length, DETAIL_REFRESH_PER_RUN)} kiểm tra định kỳ)…`);
    let ok = 0, fail = 0;
    for (let i = 0; i < todo.length; i++) {
        const r = todo[i];
        try {
            const d = await post('/configuring/formality/get-formality-by-citizen', { id: r.id }, log);
            cache[r.id] = { sig: signature(r), checkedAt: now, ...extractDetail(d) };
            ok++;
        } catch (err) {
            fail++;
            log(`  ! Bỏ qua chi tiết ${r.ma}: ${err.message}`);
            if (fail >= 20 && fail > ok) throw new Error('Cổng liên tục lỗi khi tải chi tiết TTHC, dừng lại (phần đã tải được giữ lại cho lần sau).');
        }
        progress('Chi tiết TTHC', i + 1, todo.length);
        if ((i + 1) % 100 === 0) saveCache(cache);
    }
    saveCache(cache);
    log(`→ Đã tải chi tiết ${ok} TTHC${fail ? `, lỗi ${fail}` : ''}.`);
}

/**
 * Tải toàn bộ TTHC áp dụng tại một tỉnh/thành.
 * @returns {Promise<{province, records, meta}>}
 */
const plainName = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/\s+/g, ' ').trim().toLowerCase();
// Tên tỉnh/thành rút gọn: "UBND thành phố Quảng Ninh" → "quang ninh"
const provinceKey = (name) => plainName(name).replace(/^(ubnd|uy ban nhan dan)\s+/, '').replace(/^(tinh|thanh pho)\s+/, '');

async function crawl({ provinceName = 'Quảng Ninh', log = console.log, onProgress = () => {}, detailCache = null, saveCache = () => {}, excludedAgencies = [] } = {}) {
    const started = Date.now();
    const progress = (label, done, total) => onProgress({ label, done, total });

    log(`Tìm mã cơ quan của "${provinceName}"…`);
    const province = await findProvince(provinceName, log);
    log(`→ ${province.name} (mã ${province.code})`);

    // 1. Danh mục TTHC cấp tỉnh và cấp xã (toàn quốc), sau đó lọc theo tỉnh
    const listBody = { q: '', categoryId: '', departmentCode: '' };
    const byLevel = {};
    for (const [level, label] of [['PROVINCE', 'TTHC cấp tỉnh'], ['COMMUNE', 'TTHC cấp xã']]) {
        log(`Tải danh mục ${label} trên toàn quốc…`);
        byLevel[level] = await fetchAllPages('/submitting/formality/list-all-public-formality-by-citizen',
            { ...listBody, level }, 'items', label, log, progress);
        log(`→ ${byLevel[level].length} thủ tục`);
    }

    const map = new Map();
    const ownKey = provinceKey(province.name);
    const excludedSet = new Set(excludedAgencies.map(plainName));
    let skippedOtherProvince = 0;
    const skippedExcluded = new Map();
    const skippedIds = new Set();
    for (const [level, items] of Object.entries(byLevel)) {
        for (const it of items) {
            const promulgator = (it.departmentPromulgate || '').trim();
            const plainProm = plainName(promulgator);
            // Cơ quan bị loại trừ trong trang Quản trị
            if (excludedSet.has(plainProm)) {
                if (!skippedIds.has(it.id)) { skippedIds.add(it.id); skippedExcluded.set(promulgator, (skippedExcluded.get(promulgator) || 0) + 1); }
                continue;
            }
            const isLocal = LOCAL_PROMULGATOR.test(promulgator);
            const isOwnProvince = it.departmentPromulgateId === province.id;
            if (isLocal && !isOwnProvince) { skippedOtherProvince++; continue; } // TTHC riêng của tỉnh khác
            // Sở, trung tâm… của tỉnh/thành khác (vd "Sở Xây dựng - tỉnh Quảng Ngãi", "Trung tâm … Thành phố Hà Nội")
            const m = plainProm.match(/(?:^|[\s-])(?:tinh|thanh pho)\s+(.+)$/);
            if (!isOwnProvince && m && !m[1].includes(ownKey)) { skippedOtherProvince++; continue; }
            let r = map.get(it.id);
            if (!r) {
                const departments = (it.departments || []).map((d) => (d || '').trim()).filter(Boolean);
                r = {
                    id: it.id,
                    ma: it.codeNotation || it.code || '',
                    ten: (it.name || '').replace(/\s+/g, ' ').trim(),
                    linhVuc: (it.categories || []).filter(Boolean).join('; ') || '(Chưa phân loại)',
                    coQuan: promulgator || '(Chưa rõ)',
                    coQuanThucHien: [...new Set(departments)].join('; '),
                    capTinh: false,
                    capXa: false,
                    mucDo: 'Chưa cung cấp DVC',
                    loai: loaiLabel(it.type),
                    doiTuong: (it.formalityTargetType || []).join('; '),
                    trangThaiCong: it.state || '',
                    rieng: isOwnProvince,
                    nganhDoc: departments.length > 0 && departments.every((d) => VERTICAL.test(d))
                };
                map.set(it.id, r);
            }
            if (level === 'PROVINCE') r.capTinh = true; else r.capXa = true;
        }
    }
    log(`Đã lọc: ${map.size} TTHC áp dụng tại ${province.name} (bỏ ${skippedOtherProvince} TTHC của tỉnh/thành khác).`);
    if (skippedExcluded.size) {
        log('Bỏ qua theo danh sách loại trừ: ' + [...skippedExcluded.entries()].map(([k, n]) => `${k} (${n})`).join('; ') + '.');
    }

    // 2. Dịch vụ công trực tuyến của tỉnh → mức độ toàn trình / một phần
    const caseBody = { search: '', departmentLevel: '', departmentCode: province.code, year: '', subjectTypeId: '' };
    const dvc = new Map(); // formalityId → 'FULL' | 'PARTIAL'
    for (const target of ['VIETNAMESE_CITIZEN', 'ENTERPRISE']) {
        for (const lv of ['FULL', 'PARTIAL']) {
            const label = `DVC ${lv === 'FULL' ? 'toàn trình' : 'một phần'} (${target === 'ENTERPRISE' ? 'doanh nghiệp' : 'công dân'})`;
            log(`Tải ${label}…`);
            const rows = await fetchAllPages('/configuring/formality/list-formality-case-by-citizen',
                { ...caseBody, formalityTargetType: target, implementLevel: lv }, 'rows', label, log, progress);
            rows.forEach((c) => {
                if (!c.formalityId || (c.state && c.state !== 'ACTIVE')) return;
                if (lv === 'FULL' || !dvc.has(c.formalityId)) dvc.set(c.formalityId, lv);
            });
            log(`→ ${rows.length} dịch vụ`);
        }
    }
    let matched = 0;
    for (const [fid, lv] of dvc) {
        const r = map.get(fid);
        if (r) { r.mucDo = lv === 'FULL' ? 'Toàn trình' : 'Một phần'; matched++; }
    }
    log(`Gắn mức độ DVC cho ${matched} TTHC.`);

    const records = [...map.values()].sort((a, b) => a.ma.localeCompare(b.ma));

    // 3. Chi tiết: ngày QĐ công bố, ngày sửa đổi, ngành dọc (cờ chính thức), phí
    if (detailCache) {
        try {
            await fetchDetails(records, detailCache, { log, progress, saveCache });
        } catch (err) {
            log('  ! ' + err.message + ' Vẫn lưu danh mục; TTHC thiếu chi tiết sẽ được bổ sung ở lần sau.');
        }
        for (const r of records) {
            const c = detailCache[r.id];
            if (!c) continue;
            Object.assign(r, {
                soQD: c.soQD, ngayQD: c.ngayQD, ngayCongKhai: c.ngayCongKhai,
                ngayTao: c.ngayTao, ngaySua: c.ngaySua, coPhi: c.coPhi,
                nganhDoc: c.nganhDoc
            });
        }
    }

    return {
        province: { id: province.id, code: province.code, name: province.name },
        records,
        meta: {
            source: 'dichvucong.gov.vn',
            fetchedAt: new Date().toISOString(),
            durationMs: Date.now() - started,
            counts: {
                total: records.length,
                capTinh: records.filter((r) => r.capTinh).length,
                capXa: records.filter((r) => r.capXa).length,
                rieng: records.filter((r) => r.rieng).length,
                dvcToanTrinh: records.filter((r) => r.mucDo === 'Toàn trình').length,
                dvcMotPhan: records.filter((r) => r.mucDo === 'Một phần').length
            }
        }
    };
}

module.exports = { crawl, post };
