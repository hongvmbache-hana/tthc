/* =========================================================================
   TRANG THỐNG KÊ THỦ TỤC HÀNH CHÍNH
   Luồng: tải dữ liệu (Google Sheets hoặc dữ liệu mẫu) → chuẩn hoá → vẽ thống kê.
   ========================================================================= */
(function () {
    'use strict';

    const CFG = Object.assign({ SHEET_CSV_URL: '', TEN_DON_VI: '', SO_DONG_MOI_TRANG: 20 }, window.APP_CONFIG);
    const $ = (id) => document.getElementById(id);
    const fmtNum = (n) => n.toLocaleString('vi-VN');
    const fmtDate = (d) => d ? d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
    const plain = (s) => (s == null ? '' : String(s)).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().trim();
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    const BAN_HANH = 'Ban hành mới', SUA_DOI = 'Sửa đổi, bổ sung', BAI_BO = 'Bãi bỏ';

    const state = {
        records: [],
        changes: [],          // [{ date, kind, rec }] – nhật ký biến động
        source: 'sample',     // server | sheet | sample
        includeNoiBo: true,
        includeNganhDoc: false,
        page: 1,
        filtered: [],
        detailRows: [],
        detailTitle: ''
    };

    /* ---------------------------------------------------------------------
       1. ĐỌC & CHUẨN HOÁ DỮ LIỆU
       --------------------------------------------------------------------- */
    // Các tên cột được chấp nhận (đã bỏ dấu, bỏ khoảng trắng/ký tự đặc biệt)
    const COLUMN_ALIASES = {
        ma: ['matthc', 'mathutuc', 'ma', 'code', 'mahoso'],
        ten: ['tenthutuc', 'tentthc', 'tenthutuchanhchinh', 'ten', 'name'],
        linhVuc: ['linhvuc'],
        coQuan: ['coquancongbo', 'cqcb', 'coquan', 'donvi'],
        cap: ['capthuchien', 'cap', 'capthutuc'],
        mucDo: ['mucdodvc', 'mucdo', 'mucdocungcap'],
        loai: ['loaitthc', 'phanloaitthc', 'phanloai', 'loai'],
        coPhi: ['cophi', 'thuphi', 'phi', 'lephi'],
        ngay: ['ngaybiendong', 'ngaycongbo', 'ngayquyetdinh', 'ngay'],
        bienDong: ['loaibiendong', 'biendong', 'tinhtrang', 'trangthai']
    };

    function buildColumnMap(headers) {
        const keys = headers.map((h) => plain(h).replace(/[^a-z0-9]/g, ''));
        const map = {};
        for (const [field, aliases] of Object.entries(COLUMN_ALIASES)) {
            const idx = aliases.map((a) => keys.indexOf(a)).find((i) => i >= 0);
            if (idx !== undefined) map[field] = headers[idx];
        }
        return map;
    }

    function parseDate(v) {
        if (!v) return null;
        const s = String(v).trim();
        let m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})/);          // dd/mm/yyyy
        if (m) return new Date(+m[3], +m[2] - 1, +m[1]);
        m = s.match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/);              // yyyy-mm-dd
        if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
        return null;
    }

    function normalizeBienDong(v) {
        const p = plain(v);
        if (!p) return '';
        if (p.includes('bai bo') || p.includes('het hieu luc')) return BAI_BO;
        if (p.includes('sua') || p.includes('bo sung') || p.includes('thay the')) return SUA_DOI;
        if (p.includes('moi') || p.includes('ban hanh')) return BAN_HANH;
        return '';
    }

    function normalizeMucDo(v) {
        const p = plain(v);
        if (p.includes('toan trinh')) return 'Toàn trình';
        if (p.includes('mot phan')) return 'Một phần';
        return 'Chưa cung cấp DVC';
    }

    function normalize(rows) {
        if (!rows.length) return [];
        const col = buildColumnMap(Object.keys(rows[0]));
        const get = (row, f) => (col[f] ? String(row[col[f]] == null ? '' : row[col[f]]).trim() : '');

        return rows.map((row) => {
            const capRaw = plain(get(row, 'cap'));
            const coTinh = /tinh|thanh pho/.test(capRaw);
            const coXa = /(^|[^a-z])(xa|phuong|dac khu)([^a-z]|$)/.test(capRaw);
            const loai = get(row, 'loai') || 'Tiêu chuẩn';
            const bienDong = normalizeBienDong(get(row, 'bienDong'));
            const r = {
                ma: get(row, 'ma'),
                ten: get(row, 'ten'),
                linhVuc: get(row, 'linhVuc') || '(Chưa phân loại)',
                coQuan: get(row, 'coQuan') || '(Chưa rõ)',
                coTinh, coXa,
                capText: [coTinh && 'Tỉnh', coXa && 'Xã'].filter(Boolean).join(', ') || get(row, 'cap'),
                mucDo: normalizeMucDo(get(row, 'mucDo')),
                loai,
                noiBo: plain(loai).includes('noi bo'),
                coPhi: /^(co|x|true|1|yes)/.test(plain(get(row, 'coPhi'))),
                ngay: parseDate(get(row, 'ngay')),
                bienDong,
                active: bienDong !== BAI_BO
            };
            r.search = plain(r.ma + ' ' + r.ten);
            return r;
        }).filter((r) => r.ten || r.ma);
    }

    // Bộ đọc CSV nhỏ gọn, hỗ trợ ô có dấu ngoặc kép và xuống dòng trong ô
    function parseCSV(text) {
        text = text.replace(/^﻿/, '');
        const rows = [];
        let row = [], field = '', inQuotes = false;
        for (let i = 0; i < text.length; i++) {
            const c = text[i];
            if (inQuotes) {
                if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
                else if (c === '"') inQuotes = false;
                else field += c;
            } else if (c === '"') inQuotes = true;
            else if (c === ',') { row.push(field); field = ''; }
            else if (c === '\n' || c === '\r') {
                if (c === '\r' && text[i + 1] === '\n') i++;
                row.push(field); rows.push(row); row = []; field = '';
            } else field += c;
        }
        if (field || row.length) { row.push(field); rows.push(row); }
        const nonEmpty = rows.filter((r) => r.some((v) => v.trim() !== ''));
        const headers = (nonEmpty.shift() || []).map((h) => h.trim());
        return nonEmpty.map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i] || ''])));
    }

    // Dữ liệu từ máy chủ (đã tải từ dichvucong.gov.vn) → định dạng nội bộ
    function fromServer(rec) {
        const r = {
            id: rec.id, ma: rec.ma || '', ten: rec.ten || '',
            linhVuc: rec.linhVuc || '(Chưa phân loại)', coQuan: rec.coQuan || '(Chưa rõ)',
            coQuanThucHien: rec.coQuanThucHien || '',
            coTinh: !!rec.capTinh, coXa: !!rec.capXa,
            capText: [rec.capTinh && 'Tỉnh', rec.capXa && 'Xã'].filter(Boolean).join(', '),
            mucDo: rec.mucDo || 'Chưa cung cấp DVC',
            loai: rec.loai || 'Tiêu chuẩn',
            noiBo: plain(rec.loai).includes('noi bo'),
            nganhDoc: !!rec.nganhDoc, rieng: !!rec.rieng,
            coPhi: typeof rec.coPhi === 'boolean' ? rec.coPhi : null,
            soQD: rec.soQD || '',
            ngayQD: rec.ngayQD ? new Date(rec.ngayQD) : null,
            ngayTao: rec.ngayTao ? new Date(rec.ngayTao) : null,
            ngaySua: rec.ngaySua ? new Date(rec.ngaySua) : null,
            trangThaiCong: rec.trangThaiCong || '',
            active: rec.active !== false
        };
        r.search = plain(r.ma + ' ' + r.ten);
        return r;
    }

    /* Biến động từ dữ liệu Cổng:
       - Ban hành mới: ngày quyết định công bố (procedureProposal.decisionDate)
       - Sửa đổi, bổ sung: TTHC ở trạng thái "UPDATED" theo ngày cập nhật trên Cổng
         (bỏ qua đợt chuyển dữ liệu sang Cổng mới, khi mọi TTHC cũ cùng được ghi lại),
         cộng các thay đổi hệ thống tự phát hiện giữa 2 lần tải
       - Bãi bỏ: TTHC biến mất khỏi Cổng giữa 2 lần tải (Cổng không công bố danh sách bãi bỏ) */
    const MIGRATION_END = new Date(2026, 4, 1); // Cổng mới chuyển dữ liệu cũ trong tháng 4/2026
    const DAY = 86400e3;

    function buildServerChanges(records, changelog) {
        const out = [];
        const byId = new Map(records.map((r) => [r.id, r]));
        const amendKeys = new Set();
        records.forEach((r) => {
            if (r.ngayQD) out.push({ date: r.ngayQD, kind: BAN_HANH, rec: r });
            if (r.trangThaiCong === 'UPDATED' && r.ngaySua && r.ngaySua >= MIGRATION_END &&
                (!r.ngayTao || r.ngaySua - r.ngayTao > DAY)) {
                out.push({ date: r.ngaySua, kind: SUA_DOI, rec: r });
                amendKeys.add(r.id + '|' + r.ngaySua.toDateString());
            }
        });
        changelog.forEach((c) => {
            const date = new Date(c.date);
            const rec = byId.get(c.id) || fromServer({ ...c, active: c.kind !== BAI_BO });
            if (c.kind === BAN_HANH && rec.ngayQD) return;                       // đã tính theo ngày QĐ
            if (c.kind === SUA_DOI && amendKeys.has(c.id + '|' + date.toDateString())) return;
            out.push({ date, kind: c.kind, rec, detail: c.changes });
        });
        return out;
    }

    async function loadFromServer() {
        if (!/^https?:$/.test(location.protocol)) return null;
        try {
            const res = await fetch('api/data', { cache: 'no-store' });
            if (res.status === 404) {
                const body = await res.json().catch(() => ({}));
                if (body.error) showNotice(body.error);
                return null;
            }
            if (!res.ok) return null;
            return await res.json();
        } catch { return null; }
    }

    async function loadData() {
        const btn = $('btn-reload');
        btn.classList.add('spinning');
        const badge = $('source-badge');
        $('notice').hidden = true;

        const server = await loadFromServer();
        if (server) {
            state.source = 'server';
            state.records = server.records.map(fromServer);
            state.changes = buildServerChanges(state.records, server.changelog || []);
            state.baselineAt = server.baselineAt ? new Date(server.baselineAt) : null;
            const fetched = new Date(server.meta.fetchedAt);
            $('ten-don-vi').textContent = server.province.name;
            badge.textContent = 'Cổng DVC Quốc gia';
            badge.className = 'source-badge is-live';
            $('update-time').textContent = fetched.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) + ' ngày ' + fetched.toLocaleDateString('vi-VN');
            $('btn-admin').hidden = false;
            $('btn-kiosk').hidden = false;
            finishLoad();
            return;
        }

        let rows = null, live = false;
        if (CFG.SHEET_CSV_URL) {
            try {
                const res = await fetch(CFG.SHEET_CSV_URL + (CFG.SHEET_CSV_URL.includes('?') ? '&' : '?') + 't=' + Date.now());
                if (!res.ok) throw new Error('HTTP ' + res.status);
                rows = parseCSV(await res.text());
                live = true;
            } catch (err) {
                console.error('Không tải được Google Sheets:', err);
                showNotice('Không tải được dữ liệu từ Google Sheets (' + err.message + '). Đang hiển thị dữ liệu mẫu. Hãy kiểm tra lại link trong config.js.');
            }
        }
        if (!rows) rows = window.DU_LIEU_MAU || [];

        state.source = live ? 'sheet' : 'sample';
        state.records = normalize(rows);
        // Với Sheets / dữ liệu mẫu, mỗi dòng tự mang ngày & loại biến động
        state.changes = state.records.filter((r) => r.ngay && r.bienDong).map((r) => ({ date: r.ngay, kind: r.bienDong, rec: r }));
        state.baselineAt = null;
        if (live && rows.length && !state.records.length) {
            showNotice('Đã đọc ' + rows.length + ' dòng từ Google Sheets nhưng không nhận ra cột "Mã TTHC" / "Tên thủ tục". Xem hướng dẫn tên cột trong config.js.');
        }

        badge.textContent = live ? 'Google Sheets · ' + fmtNum(state.records.length) + ' dòng' : 'Dữ liệu mẫu';
        badge.className = 'source-badge ' + (live ? 'is-live' : 'is-sample');
        $('update-time').textContent = new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) + ' ngày ' + new Date().toLocaleDateString('vi-VN');
        finishLoad();
    }

    function finishLoad() {
        const hasVertical = state.records.some((r) => r.nganhDoc);
        $('nganhdoc-wrap').hidden = !hasVertical;
        if (!hasVertical) state.includeNganhDoc = true;
        $('f-phamvi').closest('.field').hidden = !hasVertical && !state.records.some((r) => r.rieng);
        // Ẩn bộ lọc phí khi nguồn dữ liệu không có thông tin phí
        $('f-phi').closest('.field').hidden = !state.records.some((r) => r.coPhi === true);
        $('fluct-note').textContent = state.source === 'server'
            ? (state.records.some((r) => r.ngayQD)
                ? 'Ban hành mới theo ngày quyết định công bố; sửa đổi theo ngày cập nhật trên Cổng DVC Quốc gia' +
                  (state.baselineAt ? '; bãi bỏ ghi nhận qua các lần cập nhật từ ' + fmtDate(state.baselineAt) : '') + '.'
                : 'Chưa có ngày công bố – hãy chạy "Cập nhật ngay" trong trang Quản trị để tải chi tiết TTHC.')
            : '';
        fillFilterOptions();
        renderAll();
        $('btn-reload').classList.remove('spinning');
    }

    function showNotice(msg) {
        const n = $('notice');
        n.textContent = msg;
        n.hidden = false;
    }

    /* ---------------------------------------------------------------------
       2. TỔNG QUAN
       --------------------------------------------------------------------- */
    const include = (r) => (state.includeNoiBo || !r.noiBo) && (state.includeNganhDoc || !r.nganhDoc);
    const counted = () => state.records.filter(include);

    function timeRangeStart(key) {
        const now = new Date();
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        switch (key) {
            case 'today': return d;
            case 'week': d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d; // thứ Hai
            case 'month': return new Date(d.getFullYear(), d.getMonth(), 1);
            case 'quarter': return new Date(d.getFullYear(), Math.floor(d.getMonth() / 3) * 3, 1);
            case 'year': return new Date(d.getFullYear(), 0, 1);
            default: return null;
        }
    }

    function fluctuationRows(kind) {
        const start = timeRangeStart($('time-filter').value);
        return state.changes.filter((c) => c.kind === kind && include(c.rec) && (!start || c.date >= start));
    }

    function setRing(id, pct) {
        $(id).style.strokeDasharray = Math.max(0, Math.min(100, pct)).toFixed(2) + ' 100';
    }
    const pct = (a, b) => (b ? (a / b) * 100 : 0);
    const pctText = (a, b) => b ? '(' + pct(a, b).toLocaleString('vi-VN', { maximumFractionDigits: 1 }) + '%)' : '';

    function renderOverview() {
        const active = counted().filter((r) => r.active);
        const tinh = active.filter((r) => r.coTinh).length;
        const xa = active.filter((r) => r.coXa).length;
        $('stat-total').textContent = fmtNum(active.length);
        $('stat-tinh').textContent = fmtNum(tinh);
        $('stat-xa').textContent = fmtNum(xa);

        renderFluctuations();

        // Dịch vụ công
        const dvc = (list) => ({
            full: list.filter((r) => r.mucDo === 'Toàn trình').length,
            part: list.filter((r) => r.mucDo === 'Một phần').length
        });
        const all = dvc(active), t = dvc(active.filter((r) => r.coTinh)), x = dvc(active.filter((r) => r.coXa));
        $('dvc-total').textContent = fmtNum(all.full + all.part);
        $('dvc-total-full').textContent = fmtNum(all.full);
        $('dvc-total-part').textContent = fmtNum(all.part);
        $('dvc-tinh').textContent = fmtNum(t.full + t.part);
        $('dvc-tinh-full').textContent = fmtNum(t.full);
        $('dvc-tinh-part').textContent = fmtNum(t.part);
        $('dvc-xa').textContent = fmtNum(x.full + x.part);
        $('dvc-xa-full').textContent = fmtNum(x.full);
        $('dvc-xa-part').textContent = fmtNum(x.part);

        // Biểu đồ vòng
        $('chart-total').textContent = fmtNum(active.length);
        $('chart-tinh').textContent = fmtNum(tinh);
        $('chart-xa').textContent = fmtNum(xa);
        $('chart-tinh-pct').textContent = pctText(tinh, active.length);
        $('chart-xa-pct').textContent = pctText(xa, active.length);
        setRing('ring-tinh', pct(tinh, active.length));
        setRing('ring-xa', pct(xa, active.length));

        $('chart-dvc-total').textContent = fmtNum(active.length);
        $('chart-full').textContent = fmtNum(all.full);
        $('chart-part').textContent = fmtNum(all.part);
        $('chart-full-pct').textContent = pctText(all.full, active.length);
        $('chart-part-pct').textContent = pctText(all.part, active.length);
        setRing('ring-full', pct(all.full, active.length));
        setRing('ring-part', pct(all.part, active.length));

        renderFieldBars(active);
        renderTrend();
    }

    function renderFluctuations() {
        $('stat-new').textContent = fmtNum(fluctuationRows(BAN_HANH).length);
        $('stat-amended').textContent = fmtNum(fluctuationRows(SUA_DOI).length);
        $('stat-abolished').textContent = fmtNum(fluctuationRows(BAI_BO).length);
    }

    function renderFieldBars(active) {
        const counts = new Map();
        active.forEach((r) => counts.set(r.linhVuc, (counts.get(r.linhVuc) || 0) + 1));
        const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
        const max = top.length ? top[0][1] : 1;
        const box = $('bar-linhvuc');
        box.innerHTML = top.length ? top.map(([name, n]) =>
            `<button type="button" class="hbar" data-linhvuc="${esc(name)}" title="Xem ${esc(name)} trong danh mục">
                <span class="hbar-label">${esc(name)}</span>
                <span class="hbar-track"><span class="hbar-fill" data-w="${(n / max * 100).toFixed(1)}"></span></span>
                <span class="hbar-val">${fmtNum(n)}</span>
            </button>`).join('') : '<p class="muted">Chưa có dữ liệu.</p>';
        requestAnimationFrame(() => box.querySelectorAll('.hbar-fill').forEach((el) => { el.style.width = el.dataset.w + '%'; }));
    }

    function renderTrend() {
        const now = new Date();
        const months = [];
        for (let i = 11; i >= 0; i--) {
            const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
            months.push({ y: d.getFullYear(), m: d.getMonth(), [BAN_HANH]: 0, [SUA_DOI]: 0, [BAI_BO]: 0 });
        }
        state.changes.forEach((c) => {
            if (!include(c.rec)) return;
            const slot = months.find((x) => x.y === c.date.getFullYear() && x.m === c.date.getMonth());
            if (slot && c.kind in slot) slot[c.kind]++;
        });
        const totals = months.map((x) => x[BAN_HANH] + x[SUA_DOI] + x[BAI_BO]);
        const max = Math.max(1, ...totals);
        const h = (n) => (n / max * 100).toFixed(2) + '%';
        $('trend-chart').innerHTML = months.map((x, i) => `
            <div class="trend-col" title="Tháng ${x.m + 1}/${x.y}: ${x[BAN_HANH]} mới, ${x[SUA_DOI]} sửa đổi, ${x[BAI_BO]} bãi bỏ">
                <div class="trend-stack">
                    <i class="seg-new" style="height:${h(x[BAN_HANH])}"></i>
                    <i class="seg-amd" style="height:${h(x[SUA_DOI])}"></i>
                    <i class="seg-abo" style="height:${h(x[BAI_BO])}"></i>
                    ${totals[i] ? `<span class="trend-total" style="bottom:${h(totals[i])}">${totals[i]}</span>` : ''}
                </div>
                <span class="trend-label">T${x.m + 1}${x.m === 0 || i === 0 ? '/' + String(x.y).slice(2) : ''}</span>
            </div>`).join('');
    }

    /* ---------------------------------------------------------------------
       3. DANH SÁCH CHI TIẾT BIẾN ĐỘNG (hộp thoại)
       --------------------------------------------------------------------- */
    function openDetail(kind) {
        const rows = fluctuationRows(kind).sort((a, b) => b.date - a.date);
        const timeLabel = $('time-filter').selectedOptions[0].textContent.toLowerCase();
        state.detailRows = rows;
        state.detailTitle = kind + ' – ' + timeLabel;
        $('detail-title').textContent = 'TTHC ' + state.detailTitle.toLowerCase().replace(/^./, (c) => c.toUpperCase());
        const fmtVal = (v) => typeof v === 'boolean' ? (v ? 'Có' : 'Không') : (v === '' || v == null ? '(trống)' : v);
        $('detail-body').innerHTML = rows.length ? rows.map((c, i) => `
            <tr>
                <td>${i + 1}</td>
                <td><span class="code">${esc(c.rec.ma)}</span></td>
                <td class="name">${esc(c.rec.ten)}${c.kind === BAN_HANH && c.rec.soQD ? `<div class="change-line">Quyết định công bố: ${esc(c.rec.soQD)}</div>` : ''}${(c.detail || []).map((x) => `<div class="change-line">${esc(x.field)}: ${esc(fmtVal(x.from))} → ${esc(fmtVal(x.to))}</div>`).join('')}</td>
                <td>${esc(c.rec.linhVuc)}</td>
                <td>${esc(c.rec.capText)}</td>
                <td>${fmtDate(c.date)}</td>
            </tr>`).join('') : `<tr><td colspan="6" class="empty">Không có thủ tục nào trong khoảng thời gian này.${state.source === 'server' && state.baselineAt && kind === BAI_BO ? '<br>Cổng không công bố danh sách TTHC bãi bỏ; hệ thống ghi nhận bãi bỏ qua các lần cập nhật từ ' + fmtDate(state.baselineAt) + '.' : ''}</td></tr>`;
        $('detail-count').textContent = fmtNum(rows.length) + ' thủ tục';
        $('detail-modal').showModal();
    }

    /* ---------------------------------------------------------------------
       4. DANH MỤC CHI TIẾT (bảng + bộ lọc + phân trang)
       --------------------------------------------------------------------- */
    function fillSelect(id, values, firstLabel, extra = '') {
        const sel = $(id), current = sel.value;
        sel.innerHTML = `<option value="">${firstLabel}</option>` + extra +
            values.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join('');
        if ([...sel.options].some((o) => o.value === current)) sel.value = current;
    }
    const uniqSorted = (arr) => [...new Set(arr)].sort((a, b) => a.localeCompare(b, 'vi'));

    function fillFilterOptions() {
        fillSelect('f-coquan', uniqSorted(state.records.map((r) => r.coQuan)), '— Tất cả —');
        updateFieldOptions();
        fillSelect('f-loai', uniqSorted(state.records.map((r) => r.loai)), '— Tất cả —', '<option value="!noibo">Trừ TTHC nội bộ</option>');
    }

    // Lĩnh vực phụ thuộc cơ quan công bố đang chọn
    function updateFieldOptions() {
        const cq = $('f-coquan').value;
        fillSelect('f-linhvuc', uniqSorted(state.records.filter((r) => !cq || r.coQuan === cq).map((r) => r.linhVuc)), '— Tất cả —');
    }

    function applyFilters() {
        const q = plain($('f-search').value);
        const tt = $('f-trangthai').value, cap = $('f-cap').value, md = $('f-mucdo').value;
        const phi = $('f-phi').value, cq = $('f-coquan').value, lv = $('f-linhvuc').value, loai = $('f-loai').value;
        const pv = $('f-phamvi').value;
        const words = q.split(/\s+/).filter(Boolean);

        state.filtered = state.records.filter((r) =>
            (!tt || (tt === 'active' ? r.active : !r.active)) &&
            (!cap || (cap === 'Tỉnh' ? r.coTinh : r.coXa)) &&
            (!md || (md === 'DVC' ? r.mucDo !== 'Chưa cung cấp DVC' : r.mucDo === md)) &&
            (!phi || String(r.coPhi) === phi) &&
            (!cq || r.coQuan === cq) &&
            (!lv || r.linhVuc === lv) &&
            (!loai || (loai === '!noibo' ? !r.noiBo : r.loai === loai)) &&
            (!pv || (pv === 'khongNganhDoc' ? !r.nganhDoc : pv === 'nganhDoc' ? r.nganhDoc : r.rieng)) &&
            words.every((w) => r.search.includes(w))
        );
        state.page = 1;
        renderTable();
    }

    function renderTable() {
        const size = CFG.SO_DONG_MOI_TRANG;
        const total = state.filtered.length;
        const pages = Math.max(1, Math.ceil(total / size));
        state.page = Math.min(state.page, pages);
        const start = (state.page - 1) * size;
        const rows = state.filtered.slice(start, start + size);

        const tagFor = (m) => m === 'Toàn trình' ? 'tag-full' : m === 'Một phần' ? 'tag-part' : 'tag-none';
        $('table-body').innerHTML = rows.length ? rows.map((r, i) => `
            <tr>
                <td>${start + i + 1}</td>
                <td><span class="code">${esc(r.ma)}</span></td>
                <td class="name">${esc(r.ten)}${r.active ? '' : '<span class="tag tag-abo">Đã bãi bỏ</span>'}</td>
                <td>${esc(r.linhVuc)}</td>
                <td>${esc(r.coQuan)}</td>
                <td>${esc(r.capText)}</td>
                <td><span class="tag ${tagFor(r.mucDo)}">${esc(r.mucDo)}</span></td>
            </tr>`).join('') : '<tr><td colspan="7" class="empty">Không tìm thấy thủ tục phù hợp với bộ lọc.</td></tr>';

        $('table-info').textContent = total
            ? `Hiển thị ${fmtNum(start + 1)}–${fmtNum(start + rows.length)} trong ${fmtNum(total)} thủ tục`
            : '0 thủ tục';
        const pager = renderPager(pages);
        $('pagination').innerHTML = pager;
        $('pagination-top').innerHTML = pager;
    }

    function renderPager(pages) {
        if (pages <= 1) return '';
        const p = state.page;
        const set = new Set([1, pages, p - 1, p, p + 1].filter((n) => n >= 1 && n <= pages));
        const list = [...set].sort((a, b) => a - b);
        let html = `<button type="button" data-page="${p - 1}" ${p === 1 ? 'disabled' : ''} aria-label="Trang trước">‹</button>`;
        list.forEach((n, i) => {
            if (i && n - list[i - 1] > 1) html += '<span class="gap">…</span>';
            html += `<button type="button" data-page="${n}" class="${n === p ? 'active' : ''}">${n}</button>`;
        });
        html += `<button type="button" data-page="${p + 1}" ${p === pages ? 'disabled' : ''} aria-label="Trang sau">›</button>`;
        return html;
    }

    function resetFilters(opts = {}) {
        $('f-search').value = '';
        $('f-trangthai').value = 'active';
        $('f-cap').value = opts.cap || '';
        $('f-mucdo').value = opts.mucDo || '';
        $('f-phi').value = '';
        $('f-coquan').value = '';
        updateFieldOptions();
        $('f-linhvuc').value = opts.linhVuc || '';
        $('f-loai').value = state.includeNoiBo ? '' : '!noibo';
        $('f-phamvi').value = state.includeNganhDoc ? '' : 'khongNganhDoc';
        applyFilters();
    }

    function openCatalog(opts) {
        resetFilters(opts);
        setTab('catalog');
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    /* ---------------------------------------------------------------------
       5. XUẤT EXCEL (.xlsx thật, không cần thư viện)
       --------------------------------------------------------------------- */
    const CRC_TABLE = (() => {
        const t = new Uint32Array(256);
        for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
        return t;
    })();
    function crc32(bytes) {
        let c = 0xFFFFFFFF;
        for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
        return (c ^ 0xFFFFFFFF) >>> 0;
    }
    function zip(files) { // [{name, data: string}] – lưu không nén
        const enc = new TextEncoder();
        const parts = [], central = [];
        let offset = 0;
        files.forEach((f) => {
            const name = enc.encode(f.name), data = enc.encode(f.data), crc = crc32(data);
            const local = new DataView(new ArrayBuffer(30));
            local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true);
            local.setUint16(12, 33, true); local.setUint32(14, crc, true);
            local.setUint32(18, data.length, true); local.setUint32(22, data.length, true); local.setUint16(26, name.length, true);
            parts.push(local, name, data);
            const cd = new DataView(new ArrayBuffer(46));
            cd.setUint32(0, 0x02014b50, true); cd.setUint16(4, 20, true); cd.setUint16(6, 20, true); cd.setUint16(8, 0x0800, true);
            cd.setUint16(14, 33, true); cd.setUint32(16, crc, true);
            cd.setUint32(20, data.length, true); cd.setUint32(24, data.length, true); cd.setUint16(28, name.length, true);
            cd.setUint32(42, offset, true);
            central.push(cd, name);
            offset += 30 + name.length + data.length;
        });
        const cdSize = central.reduce((s, p) => s + p.byteLength, 0);
        const end = new DataView(new ArrayBuffer(22));
        end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
        end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
        return new Blob([...parts, ...central, end], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    }

    function exportXlsx(fileName, headers, rows, widths) {
        const x = (s) => String(s == null ? '' : s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const colName = (i) => String.fromCharCode(65 + i);
        const cell = (v, r, c, style) => typeof v === 'number'
            ? `<c r="${colName(c)}${r}"${style}><v>${v}</v></c>`
            : `<c r="${colName(c)}${r}" t="inlineStr"${style}><is><t xml:space="preserve">${x(v)}</t></is></c>`;
        const sheetRows = [headers, ...rows].map((row, ri) =>
            `<row r="${ri + 1}">${row.map((v, ci) => cell(v, ri + 1, ci, ri === 0 ? ' s="1"' : '')).join('')}</row>`).join('');
        const cols = widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');

        const blob = zip([
            { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>' },
            { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
            { name: 'xl/workbook.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Danh muc TTHC" sheetId="1" r:id="rId1"/></sheets></workbook>' },
            { name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
            { name: 'xl/styles.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFD2232A"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf fontId="0" fillId="0" borderId="0"/><xf fontId="1" fillId="2" borderId="0" applyFont="1" applyFill="1"/></cellXfs></styleSheet>' },
            { name: 'xl/worksheets/sheet1.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols}</cols><sheetData>${sheetRows}</sheetData></worksheet>` }
        ]);

        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    }

    const stamp = () => new Date().toISOString().slice(0, 10);

    function exportCatalog() {
        exportXlsx('danh-muc-tthc_' + stamp() + '.xlsx',
            ['STT', 'Mã TTHC', 'Tên thủ tục hành chính', 'Lĩnh vực', 'Cơ quan công bố', 'Cơ quan thực hiện', 'Cấp thực hiện', 'Mức độ DVC', 'Loại TTHC', 'Ngành dọc', 'TTHC riêng của tỉnh', 'Trạng thái'],
            state.filtered.map((r, i) => [i + 1, r.ma, r.ten, r.linhVuc, r.coQuan, r.coQuanThucHien || '', r.capText, r.mucDo, r.loai,
                r.nganhDoc ? 'Có' : '', r.rieng ? 'Có' : '', r.active ? 'Đang hiệu lực' : 'Đã bãi bỏ']),
            [6, 12, 70, 28, 32, 32, 12, 18, 13, 10, 12, 14]);
    }

    function exportDetail() {
        exportXlsx('bien-dong-tthc_' + stamp() + '.xlsx',
            ['STT', 'Mã TTHC', 'Tên thủ tục', 'Lĩnh vực', 'Cấp', 'Ngày', 'Loại biến động', 'Quyết định công bố', 'Cơ quan công bố'],
            state.detailRows.map((c, i) => [i + 1, c.rec.ma, c.rec.ten, c.rec.linhVuc, c.rec.capText, fmtDate(c.date), c.kind, c.rec.soQD || '', c.rec.coQuan]),
            [6, 12, 60, 28, 12, 12, 18, 22, 30]);
    }

    /* ---------------------------------------------------------------------
       6. GIAO DIỆN CHUNG & SỰ KIỆN
       --------------------------------------------------------------------- */
    function setTab(name) {
        document.querySelectorAll('.view-tab').forEach((t) => {
            const on = t.dataset.tab === name;
            t.classList.toggle('active', on);
            t.setAttribute('aria-selected', on);
        });
        $('panel-overview').hidden = name !== 'overview';
        $('panel-catalog').hidden = name !== 'catalog';
        history.replaceState(null, '', '#' + name);
    }

    function renderAll() {
        renderOverview();
        applyFilters();
    }

    function updateThemeIcon() {
        $('btn-theme').querySelector('use').setAttribute('href', document.documentElement.classList.contains('dark') ? '#i-sun' : '#i-moon');
    }

    function bindEvents() {
        document.querySelectorAll('.view-tab').forEach((t) => t.addEventListener('click', () => setTab(t.dataset.tab)));

        // Thẻ số liệu & DVC → mở danh mục đã lọc sẵn
        document.querySelectorAll('[data-open-catalog]').forEach((el) => el.addEventListener('click', () =>
            openCatalog({ cap: el.dataset.openCatalog, mucDo: el.dataset.mucDo || '' })));
        document.querySelectorAll('[data-detail]').forEach((el) => el.addEventListener('click', () => openDetail(el.dataset.detail)));
        $('bar-linhvuc').addEventListener('click', (e) => {
            const b = e.target.closest('[data-linhvuc]');
            if (b) openCatalog({ linhVuc: b.dataset.linhvuc });
        });

        $('toggle-noibo').addEventListener('change', (e) => { state.includeNoiBo = e.target.checked; renderOverview(); });
        $('toggle-nganhdoc').addEventListener('change', (e) => { state.includeNganhDoc = e.target.checked; renderOverview(); });
        $('time-filter').addEventListener('change', renderFluctuations);

        // Bộ lọc danh mục
        let timer;
        $('f-search').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(applyFilters, 150); });
        ['f-trangthai', 'f-cap', 'f-mucdo', 'f-phi', 'f-linhvuc', 'f-loai', 'f-phamvi'].forEach((id) => $(id).addEventListener('change', applyFilters));
        $('f-coquan').addEventListener('change', () => { updateFieldOptions(); applyFilters(); });
        $('btn-reset').addEventListener('click', () => resetFilters());
        $('btn-export').addEventListener('click', exportCatalog);

        const onPage = (e) => {
            const b = e.target.closest('button[data-page]');
            if (!b || b.disabled) return;
            state.page = +b.dataset.page;
            renderTable();
        };
        $('pagination').addEventListener('click', onPage);
        $('pagination-top').addEventListener('click', onPage);

        // Hộp thoại
        const modal = $('detail-modal');
        $('detail-close').addEventListener('click', () => modal.close());
        modal.addEventListener('click', (e) => { if (e.target === modal) modal.close(); });
        $('detail-export').addEventListener('click', exportDetail);

        $('btn-reload').addEventListener('click', loadData);
        $('btn-theme').addEventListener('click', () => {
            const dark = document.documentElement.classList.toggle('dark');
            localStorage.setItem('tk-theme', dark ? 'dark' : 'light');
            updateThemeIcon();
        });
    }

    document.addEventListener('DOMContentLoaded', () => {
        $('ten-don-vi').textContent = CFG.TEN_DON_VI;
        updateThemeIcon();
        bindEvents();
        setTab(location.hash === '#catalog' ? 'catalog' : 'overview');
        loadData();
    });
})();
