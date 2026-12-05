/* =========================================================================
   LƯU TRỮ DỮ LIỆU + PHÁT HIỆN BIẾN ĐỘNG GIỮA CÁC LẦN CẬP NHẬT
   Thư mục thongke-app/data/:
     tthc.json       – danh mục hiện tại (kể cả TTHC đã bãi bỏ, active=false)
     changelog.json  – nhật ký biến động: Ban hành mới / Sửa đổi, bổ sung / Bãi bỏ
     history.json    – lịch sử các lần cập nhật
     settings.json   – cài đặt lịch cập nhật
   ========================================================================= */
'use strict';

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const FILES = {
    data: path.join(DATA_DIR, 'tthc.json'),
    changelog: path.join(DATA_DIR, 'changelog.json'),
    history: path.join(DATA_DIR, 'history.json'),
    settings: path.join(DATA_DIR, 'settings.json'),
    details: path.join(DATA_DIR, 'details.json')
};
const getDetailCache = () => readJson(FILES.details, {});
const saveDetailCache = (cache) => writeJson(FILES.details, cache);

const DEFAULT_SETTINGS = {
    provinceName: 'Quảng Ninh',
    enabled: true,
    mode: 'daily',        // daily | weekly | hours
    time: '02:00',        // giờ chạy (daily / weekly)
    weekday: 1,           // 0 = Chủ nhật … 6 = Thứ bảy (weekly)
    everyHours: 12,       // chu kỳ giờ (hours)
    excludedAgencies: []  // cơ quan công bố không lấy TTHC (gỡ khỏi hệ thống, không cập nhật nữa)
};

const normName = (s) => String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
const isExcluded = (coQuan, list) => (list || []).some((a) => normName(a) === normName(coQuan));

// Các trường dùng để nhận biết một TTHC đã bị sửa đổi
const TRACKED = {
    ma: 'Mã TTHC', ten: 'Tên thủ tục', linhVuc: 'Lĩnh vực', coQuan: 'Cơ quan công bố',
    coQuanThucHien: 'Cơ quan thực hiện', capTinh: 'Cấp tỉnh', capXa: 'Cấp xã',
    mucDo: 'Mức độ DVC', loai: 'Loại TTHC', trangThaiCong: 'Trạng thái trên Cổng'
};

function readJson(file, fallback) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function writeJson(file, value) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(value));
    fs.renameSync(tmp, file);
}

const getData = () => readJson(FILES.data, null);
const getChangelog = () => readJson(FILES.changelog, []);
const getHistory = () => readJson(FILES.history, []);
const getSettings = () => ({ ...DEFAULT_SETTINGS, ...readJson(FILES.settings, {}) });

function saveSettings(input) {
    const s = getSettings();
    if (typeof input.provinceName === 'string' && input.provinceName.trim()) s.provinceName = input.provinceName.trim().slice(0, 80);
    if (typeof input.enabled === 'boolean') s.enabled = input.enabled;
    if (['daily', 'weekly', 'hours'].includes(input.mode)) s.mode = input.mode;
    if (/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time || '')) s.time = input.time;
    if (Number.isInteger(input.weekday) && input.weekday >= 0 && input.weekday <= 6) s.weekday = input.weekday;
    if (Number.isFinite(input.everyHours) && input.everyHours >= 1 && input.everyHours <= 168) s.everyHours = Math.round(input.everyHours);
    if (Array.isArray(input.excludedAgencies)) {
        const seen = new Set();
        s.excludedAgencies = input.excludedAgencies
            .filter((a) => typeof a === 'string')
            .map((a) => a.replace(/[\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 160))
            .filter((a) => a && !seen.has(normName(a)) && seen.add(normName(a)))
            .slice(0, 100);
    }
    writeJson(FILES.settings, s);
    return s;
}

/**
 * Gỡ hẳn TTHC của các cơ quan bị loại trừ khỏi dữ liệu đang lưu
 * (danh mục, nhật ký biến động, bộ đệm chi tiết). Không ghi thành "bãi bỏ".
 */
function purgeAgencies(list) {
    if (!list || !list.length) return { records: 0, changelog: 0 };
    const data = getData();
    let removedRecords = 0, removedLog = 0;
    if (data) {
        const removedIds = new Set();
        data.records = data.records.filter((r) => {
            if (isExcluded(r.coQuan, list)) { removedIds.add(r.id); return false; }
            return true;
        });
        removedRecords = removedIds.size;
        if (removedRecords) {
            const c = data.meta.counts, act = data.records.filter((r) => r.active);
            Object.assign(c, {
                total: act.length, capTinh: act.filter((r) => r.capTinh).length, capXa: act.filter((r) => r.capXa).length,
                rieng: act.filter((r) => r.rieng).length, dvcToanTrinh: act.filter((r) => r.mucDo === 'Toàn trình').length,
                dvcMotPhan: act.filter((r) => r.mucDo === 'Một phần').length
            });
            writeJson(FILES.data, data);
            const cache = getDetailCache();
            removedIds.forEach((id) => delete cache[id]);
            saveDetailCache(cache);
        }
    }
    const log = getChangelog();
    const kept = log.filter((e) => !isExcluded(e.coQuan, list));
    removedLog = log.length - kept.length;
    if (removedLog) writeJson(FILES.changelog, kept);
    return { records: removedRecords, changelog: removedLog };
}

function addHistory(entry) {
    const h = getHistory();
    h.unshift(entry);
    writeJson(FILES.history, h.slice(0, 200));
}

const brief = (r) => ({ id: r.id, ma: r.ma, ten: r.ten, linhVuc: r.linhVuc, coQuan: r.coQuan, capTinh: r.capTinh, capXa: r.capXa, loai: r.loai, nganhDoc: r.nganhDoc, rieng: r.rieng });

/**
 * Ghi nhận kết quả tải mới, so sánh với lần trước để sinh nhật ký biến động.
 * Lần tải đầu tiên chỉ lập "mốc" (không sinh biến động).
 */
function applySnapshot(result, { allowShrink = false } = {}) {
    const now = new Date().toISOString();
    const prev = getData();
    const changelog = getChangelog();
    const summary = { new: 0, amended: 0, abolished: 0, baseline: !prev };

    const provinceChanged = prev && prev.province && prev.province.id !== result.province.id;
    // TTHC của cơ quan bị loại trừ: bỏ khỏi lần trước luôn để không bị tính là "bãi bỏ"
    const excluded = getSettings().excludedAgencies;
    const prevMap = new Map(provinceChanged || !prev ? [] : prev.records.filter((r) => !isExcluded(r.coQuan, excluded)).map((r) => [r.id, r]));
    const prevActive = [...prevMap.values()].filter((r) => r.active).length;

    // Chốt an toàn: nếu số TTHC giảm đột ngột > 30% thì có thể Cổng đang lỗi → không ghi đè
    if (!allowShrink && prevActive > 0 && result.records.length < prevActive * 0.7) {
        throw new Error(`Số TTHC tải về (${result.records.length}) giảm bất thường so với lần trước (${prevActive}). ` +
            'Có thể Cổng đang trả thiếu dữ liệu nên đã huỷ ghi để tránh đánh dấu bãi bỏ hàng loạt. Hãy thử lại sau.');
    }

    const out = [];
    const seen = new Set();
    for (const rec of result.records) {
        seen.add(rec.id);
        const old = prevMap.get(rec.id);
        const r = { ...rec, active: true, ngayGhiNhan: old ? old.ngayGhiNhan : now, ngayCapNhat: old ? old.ngayCapNhat : null, ngayBaiBo: null };
        if (prev && !provinceChanged) {
            if (!old || !old.active) {
                r.ngayGhiNhan = now;
                changelog.push({ date: now, kind: 'Ban hành mới', ...brief(r) });
                summary.new++;
            } else {
                const changed = Object.keys(TRACKED).filter((k) => String(old[k]) !== String(rec[k]));
                if (changed.length) {
                    r.ngayCapNhat = now;
                    changelog.push({
                        date: now, kind: 'Sửa đổi, bổ sung', ...brief(r),
                        changes: changed.map((k) => ({ field: TRACKED[k], from: old[k], to: rec[k] }))
                    });
                    summary.amended++;
                }
            }
        }
        out.push(r);
    }
    // TTHC có ở lần trước nhưng không còn trên Cổng → bãi bỏ
    for (const old of prevMap.values()) {
        if (seen.has(old.id)) continue;
        if (old.active) {
            out.push({ ...old, active: false, ngayBaiBo: now });
            changelog.push({ date: now, kind: 'Bãi bỏ', ...brief(old) });
            summary.abolished++;
        } else {
            out.push(old); // đã bãi bỏ từ trước, giữ lại để tra cứu
        }
    }

    writeJson(FILES.data, { province: result.province, meta: result.meta, baselineAt: prev && !provinceChanged ? prev.baselineAt : now, records: out });
    writeJson(FILES.changelog, provinceChanged ? [] : changelog.slice(-20000));
    return summary;
}

module.exports = { purgeAgencies, isExcluded, getDetailCache, saveDetailCache, getData, getChangelog, getHistory, getSettings, saveSettings, addHistory, applySnapshot, DATA_DIR };
