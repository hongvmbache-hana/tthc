/* =========================================================================
   KIOSK NIÊM YẾT & NỘP HỒ SƠ THỦ TỤC HÀNH CHÍNH
   - Danh mục TTHC: dữ liệu của trang thống kê (máy chủ /api/kiosk/data)
   - Chi tiết, link nộp hồ sơ, danh sách phường/xã: Cổng DVC Quốc gia (qua máy chủ)
   ========================================================================= */
(function () {
    'use strict';

    const $ = (id) => document.getElementById(id);
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const plain = (s) => (s == null ? '' : String(s)).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
    const num = (n) => Number(n).toLocaleString('vi-VN');
    const pad2 = (n) => (n < 10 ? '0' + n : String(n));
    const PORTAL = 'https://dichvucong.gov.vn';
    // Thủ tục liên thông khai sinh / khai tử nộp trên Cổng dịch vụ công liên thông
    // (đường dẫn chính thức trên trang chủ dichvucong.gov.vn)
    const LIEN_THONG_URL = 'https://lienthong.dichvucong.gov.vn/#/?vneid=1';
    const LIEN_THONG_CODES = ['3.000722', '2.002913'];
    const isLienThongPortal = (r) => r && LIEN_THONG_CODES.includes(r.ma);

    const DEFAULTS = {
        title: 'BẢNG NIÊM YẾT THỦ TỤC HÀNH CHÍNH',
        subtitle: 'TRUNG TÂM PHỤC VỤ HÀNH CHÍNH CÔNG XÃ BA CHẼ',
        slogan: 'Chuyên nghiệp - Minh bạch - Kịp thời - Hiệu quả',
        provinceCode: '22',
        wardCode: '06970',          // Xã Ba Chẽ
        wardName: 'Xã Ba Chẽ',
        scope: 'xa',
        includeNganhDoc: false,
        includeNoiBo: false,
        groupBy: 'linhVuc',
        sortBy: 'count_desc',
        cardsPerPage: 10,
        columns: 5,
        colorTheme: 'red',
        bannerBg: 'white',
        autoSlide: 0,
        idleReset: 120,
        showCount: true,
        showDepartment: true,
        showStats: true,
        footerText: 'Dùng Camera điện thoại hoặc Zalo quét mã QR để tra cứu toàn văn và nộp hồ sơ trực tuyến.',
        marquee: 'Chào mừng Quý công dân và Doanh nghiệp đến giao dịch tại Bộ phận Tiếp nhận và Trả kết quả!',
        hotline: ''
    };

    // Cấu hình cục bộ kiểu cũ (trước khi có trang Quản trị) không còn dùng
    try { localStorage.removeItem('kiosk_tthc_config'); } catch { /* bỏ qua */ }

    let cfg = { ...DEFAULTS };
    const state = {
        all: [], list: [], groups: [], page: 1, group: null, fetchedAt: null
    };

    /* ------------------------------ Dữ liệu ------------------------------ */
    async function loadData() {
        try {
            const res = await fetch('api/kiosk/data', { cache: 'no-store' });
            const body = await res.json();
            if (!res.ok) throw new Error(body.error || 'HTTP ' + res.status);
            state.all = body.records.map((r) => ({ ...r, search: plain(r.ma + ' ' + r.ten + ' ' + r.linhVuc) }));
            state.fetchedAt = new Date(body.fetchedAt);
            $('k-data-time').textContent = 'cập nhật ' + state.fetchedAt.toLocaleDateString('vi-VN');
            applyScope();
        } catch (err) {
            $('k-loading').textContent = 'Không tải được danh mục thủ tục: ' + err.message +
                '. Kiosk cần chạy qua máy chủ (chay-server.bat) và đã cập nhật dữ liệu trong trang Quản trị.';
        }
    }

    function applyScope() {
        state.list = state.all.filter((r) =>
            (cfg.scope === 'xa' ? r.capXa : cfg.scope === 'tinh' ? r.capTinh : true) &&
            (cfg.includeNganhDoc || !r.nganhDoc) &&
            (cfg.includeNoiBo || r.loai !== 'Nội bộ'));
        buildGroups();
        renderHeader();
        $('k-loading').hidden = true;
        renderGrid();
        if (state.group && state.groups.some((g) => g.name === state.group)) openGroup(state.group, true);
        else showGrid();
    }

    const DVC_GROUP = { 'Toàn trình': 'DVCTT Toàn trình', 'Một phần': 'DVCTT Một phần', 'Chưa cung cấp DVC': 'Thực hiện trực tiếp tại Bộ phận Một cửa' };
    function groupKey(r) {
        if (cfg.groupBy === 'coQuan') return r.coQuan || 'Chưa rõ';
        if (cfg.groupBy === 'mucDo') return DVC_GROUP[r.mucDo] || DVC_GROUP['Chưa cung cấp DVC'];
        return (r.linhVuc || 'Chưa phân loại').split(';')[0].trim();
    }

    function buildGroups() {
        const map = new Map();
        state.list.forEach((r) => {
            const k = groupKey(r);
            if (!map.has(k)) map.set(k, []);
            map.get(k).push(r);
        });
        state.groups = [...map.entries()].map(([name, procs]) => {
            // Cơ quan quản lý: cơ quan công bố xuất hiện nhiều nhất trong nhóm
            const c = new Map();
            procs.forEach((p) => c.set(p.coQuan, (c.get(p.coQuan) || 0) + 1));
            const dept = [...c.entries()].sort((a, b) => b[1] - a[1])[0][0];
            return { name, procs, count: procs.length, dept: cfg.groupBy === 'coQuan' ? 'Cơ quan công bố' : dept };
        });
        if (cfg.sortBy === 'name_asc') state.groups.sort((a, b) => a.name.localeCompare(b.name, 'vi'));
        else state.groups.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'vi'));
    }

    /* ------------------------------ Đầu trang ------------------------------ */
    function renderHeader() {
        $('k-title').textContent = cfg.title;
        $('k-subtitle').textContent = cfg.subtitle;
        $('k-slogan').textContent = cfg.slogan;
        $('k-header').className = 'k-header' + (cfg.bannerBg !== 'white' ? ' bg-' + cfg.bannerBg : '');
        document.body.className = cfg.colorTheme !== 'red' ? 'theme-' + cfg.colorTheme : '';
        $('k-grid').style.setProperty('--cols', cfg.columns);
        $('k-footer-text').textContent = cfg.footerText;
        $('k-marquee').textContent = cfg.marquee;
        $('k-marquee-wrap').hidden = !cfg.marquee;
        $('k-hotline').textContent = cfg.hotline;
        $('k-hotline-wrap').hidden = !cfg.hotline;

        const L = state.list;
        const s = {
            tinh: L.filter((r) => r.capTinh).length, xa: L.filter((r) => r.capXa).length,
            lt: L.filter((r) => r.loai === 'Liên thông').length,
            full: L.filter((r) => r.mucDo === 'Toàn trình').length, part: L.filter((r) => r.mucDo === 'Một phần').length
        };
        $('k-chips').hidden = !cfg.showStats;
        $('k-chips').innerHTML = `
            <span class="k-chip chip-blue" title="Thủ tục thuộc thẩm quyền cấp tỉnh/thành phố">Cấp thành phố: <b>${num(s.tinh)}</b></span>
            <span class="k-chip chip-green" title="Thủ tục thuộc thẩm quyền cấp xã">Cấp xã: <b>${num(s.xa)}</b></span>
            <span class="k-chip chip-amber" title="Thủ tục liên thông">Liên thông: <b>${num(s.lt)}</b></span>
            <span class="k-chip chip-teal" title="Dịch vụ công trực tuyến">Toàn trình: <b>${num(s.full)}</b><span class="sep">/</span>Một phần: <b class="sky">${num(s.part)}</b></span>`;
    }

    function tickClock() {
        const d = new Date();
        $('k-clock').textContent = `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
    }

    /* ------------------------------ Lưới thẻ ------------------------------ */
    const perPage = () => Number(cfg.cardsPerPage) || 10;
    const totalPages = () => Math.max(1, Math.ceil(state.groups.length / perPage()));

    function showGrid() {
        state.group = null;
        $('k-group-view').hidden = true;
        $('k-grid-view').hidden = false;
        renderGrid();
    }

    function renderGrid() {
        const pages = totalPages();
        if (state.page > pages) state.page = 1;
        const start = (state.page - 1) * perPage();
        const items = perPage() >= 999 ? state.groups : state.groups.slice(start, start + perPage());
        $('k-grid').innerHTML = items.map((g, i) => {
            const len = g.name.length;
            return `
            <button type="button" class="k-card" data-group="${esc(g.name)}" id="k-card-${i}">
                <div class="k-card-in">
                    <div class="k-card-top">
                        <span class="k-badge-logo"><svg><use href="#logo-hcc"/></svg></span>
                        ${cfg.showCount ? `<span class="k-count">${pad2(g.count)} TTHC</span>` : ''}
                    </div>
                    <h3 class="k-card-name ${len > 60 ? 'xlong' : len > 38 ? 'long' : ''}" title="${esc(g.name)}">${esc(g.name)}</h3>
                    ${cfg.showDepartment ? `<div class="k-card-dept"><svg><use href="#i-building"/></svg><span>${esc(g.dept)}</span></div>` : ''}
                </div>
            </button>`;
        }).join('') || '<div class="k-empty">Không có thủ tục nào trong phạm vi đã cấu hình.</div>';

        $('k-total').textContent = `Tổng số: ${state.groups.length} danh mục (${num(state.list.length)} TTHC đã niêm yết)`;
        $('k-page').textContent = `${state.page} / ${pages}`;
        $('k-prev').disabled = state.page <= 1;
        $('k-next').disabled = state.page >= pages;
        $('k-pagejump').innerHTML = pages > 1 && pages <= 8
            ? Array.from({ length: pages }, (_, i) => `<button type="button" data-page="${i + 1}" class="${i + 1 === state.page ? 'on' : ''}">${i + 1}</button>`).join('')
            : '';
        $('k-autoslide').hidden = !(cfg.autoSlide > 0 && pages > 1);
        $('k-autoslide').textContent = `Tự chuyển trang (${cfg.autoSlide}s)`;
    }

    function gotoPage(p) {
        const pages = totalPages();
        state.page = p < 1 ? pages : p > pages ? 1 : p;
        renderGrid();
    }

    /* --------------------------- Danh mục 1 nhóm --------------------------- */
    function openGroup(name, keepFilters) {
        state.group = name;
        if (!keepFilters) { $('k-group-search').value = ''; $('k-group-dvc').value = ''; }
        $('k-grid-view').hidden = true;
        $('k-group-view').hidden = false;
        renderGroup();
        window.scrollTo({ top: 0 });
    }

    function renderGroup() {
        const g = state.groups.find((x) => x.name === state.group);
        if (!g) return showGrid();
        const q = plain($('k-group-search').value.trim());
        const dvc = $('k-group-dvc').value;
        const list = g.procs.filter((r) => (!q || r.search.includes(q)) && (!dvc || r.mucDo === dvc))
            .sort((a, b) => a.ma.localeCompare(b.ma));
        $('k-group-name').textContent = g.name;
        $('k-group-count').textContent = `${num(g.count)} TTHC`;
        $('k-group-foot-count').textContent = `Đang hiển thị ${num(list.length)} thủ tục hành chính`;
        $('k-proc-list').innerHTML = list.length ? list.map((r, i) => `
            <div class="k-proc">
                <div class="k-proc-left">
                    <div class="k-stt">${pad2(i + 1)}</div>
                    <div style="min-width:0">
                        <div class="k-proc-tags">
                            <span class="k-code">Mã TTHC ${esc(r.ma)}</span>
                            ${tagsFor(r)}
                        </div>
                        <h3>${esc(r.ten)}</h3>
                        <div class="k-proc-sub">${esc(r.coQuan)}${r.soQD ? ' · Quyết định công bố ' + esc(r.soQD) : ''}</div>
                    </div>
                </div>
                <div class="k-proc-actions">
                    <button type="button" class="k-act k-act-qr" data-qr="${r.id}" title="Phóng to mã QR để quét trên điện thoại">
                        <span class="qr-ico"><svg><use href="#i-qr"/></svg></span>
                        <span class="qr-txt"><b>Quét QR</b><span>Tra cứu online</span></span>
                    </button>
                    <button type="button" class="k-act k-act-view" data-view="${r.id}"><svg><use href="#i-eye"/></svg>Chi tiết</button>
                    <a class="k-act k-act-submit" data-submit="${r.id}" href="${PORTAL}/thu-tuc-hanh-chinh/${r.id}" target="_blank" rel="noopener" title="Nộp hồ sơ trực tuyến trên Cổng Dịch vụ công quốc gia"><svg><use href="#i-send"/></svg>Nộp hồ sơ</a>
                </div>
            </div>`).join('') : '<div class="k-empty"><svg><use href="#i-file"/></svg><p>Không tìm thấy thủ tục hành chính nào phù hợp với bộ lọc.</p></div>';
    }

    function tagsFor(r) {
        let t = '';
        if (r.mucDo === 'Toàn trình') t += '<span class="k-tag tag-full"><svg><use href="#i-check"/></svg>DVCTT Toàn trình</span>';
        else if (r.mucDo === 'Một phần') t += '<span class="k-tag tag-part"><svg><use href="#i-spark"/></svg>DVCTT Một phần</span>';
        else t += '<span class="k-tag tag-onestop">Tiếp nhận Một cửa</span>';
        if (r.loai === 'Liên thông') t += '<span class="k-tag tag-lt">Liên thông</span>';
        return t;
    }

    /* ------------------------------ Tìm kiếm ------------------------------ */
    function renderSearch() {
        const raw = $('k-search').value;
        const q = plain(raw.trim());
        $('k-search-clear').hidden = !raw;
        const drop = $('k-search-drop');
        if (!q) { drop.hidden = true; return; }
        const words = q.split(/\s+/);
        const hits = state.list.filter((r) => words.every((w) => r.search.includes(w))).slice(0, 50);
        drop.innerHTML = `<div class="sd-head"><span>KẾT QUẢ TÌM KIẾM (${hits.length}${hits.length === 50 ? '+' : ''} THỦ TỤC)</span><button type="button" data-close-search>Đóng [X]</button></div>` +
            (hits.length ? hits.map((r, i) => `
                <div class="sd-item" data-view="${r.id}">
                    <div class="sd-left">
                        <span class="sd-num">${i + 1}</span>
                        <div style="min-width:0">
                            <div class="sd-meta"><span class="sd-code">${esc(r.ma)}</span><span>${esc(r.linhVuc)}</span></div>
                            <h4 class="sd-name">${esc(r.ten)}</h4>
                        </div>
                    </div>
                    <div class="sd-actions">
                        <button type="button" class="sd-qr" data-qr="${r.id}" title="Quét mã QR trên điện thoại"><svg><use href="#i-qr"/></svg></button>
                        <button type="button" class="sd-view" data-view="${r.id}">Xem</button>
                    </div>
                </div>`).join('') : `<div class="sd-empty">Không tìm thấy thủ tục nào khớp với từ khoá "${esc(raw.trim())}"</div>`);
        drop.hidden = false;
    }

    /* --------------------------- Chi tiết thủ tục --------------------------- */
    const byId = (id) => state.all.find((r) => r.id === id);
    const fmtDate = (t) => (t ? new Date(t).toLocaleDateString('vi-VN') : '');

    async function openDetail(id) {
        const r = byId(id);
        if (!r) return;
        $('k-search-drop').hidden = true;
        $('d-code').textContent = r.ma;
        $('d-field').textContent = r.linhVuc;
        $('d-name').textContent = r.ten;
        $('d-submit').dataset.submit = r.id;
        $('d-qr').dataset.qr = r.id;
        $('d-portal').href = `${PORTAL}/thu-tuc-hanh-chinh/${r.id}`;
        $('d-submit-where').textContent = `Nơi tiếp nhận: ${cfg.wardName} – đang kiểm tra trên Cổng…`;
        const cells = [
            ['Cơ quan công bố', r.coQuan, null, true],
            ['Cấp thực hiện', [r.capTinh && 'Cấp tỉnh', r.capXa && 'Cấp xã'].filter(Boolean).join(', ')],
            ['Mức độ DVC', r.mucDo === 'Chưa cung cấp DVC' ? 'Chưa cung cấp' : r.mucDo, r.mucDo !== 'Chưa cung cấp DVC'],
            ['Loại thủ tục', r.loai],
            ['Phí, lệ phí', r.coPhi === true ? 'Có thu phí' : r.coPhi === false ? 'Không thu' : '—'],
            ['Quyết định công bố', r.soQD || '—', null, true]
        ];
        $('d-cells').innerHTML = cells.map(([k, v, on, wide]) =>
            `<div class="d-cell${wide ? ' wide' : ''}"><small>${esc(k)}</small><span class="${on ? 'on' : ''}">${esc(v || '—')}</span></div>`).join('');
        $('d-portal-info').innerHTML = '<div class="d-loading">Đang tải hướng dẫn chi tiết từ Cổng Dịch vụ công quốc gia…</div>';
        showDialog('dlg-detail');
        $('d-body').scrollTop = 0;

        // Nơi tiếp nhận hồ sơ (không chặn giao diện)
        if (isLienThongPortal(r)) {
            $('d-submit-where').textContent = 'Nộp trên Cổng dịch vụ công liên thông (đăng nhập VNeID)';
        } else submitInfo(r.id).then((s) => {
            if ($('d-submit').dataset.submit !== r.id) return;
            $('d-submit-where').textContent = s && s.departments && s.departments.length
                ? `Nơi tiếp nhận: ${s.departments.join(', ')}`
                : `Tại ${cfg.wardName} – chọn cơ quan tiếp nhận trên Cổng`;
        }).catch(() => { $('d-submit-where').textContent = 'trên Cổng Dịch vụ công quốc gia'; });

        try {
            const res = await fetch('api/kiosk/procedure?id=' + encodeURIComponent(id));
            const d = await res.json();
            if (!res.ok) throw new Error(d.error || 'HTTP ' + res.status);
            if ($('d-submit').dataset.submit !== r.id) return;
            $('d-portal-info').innerHTML = renderPortalInfo(d);
            // Bổ sung các ô còn thiếu từ dữ liệu chi tiết vừa tải
            const cellsEl = $('d-cells').children;
            const hasFee = d.methods.some((m) => m.fees && m.fees !== 'Không thu phí');
            if (d.methods.length) cellsEl[4].querySelector('span').textContent = hasFee ? 'Có thu phí' : 'Không thu';
            if (d.decisionNumber) cellsEl[5].querySelector('span').textContent = d.decisionNumber + (d.decisionDate ? ' (' + fmtDate(d.decisionDate) + ')' : '');
        } catch (err) {
            $('d-portal-info').innerHTML = `<div class="d-loading err">Không tải được hướng dẫn chi tiết (${esc(err.message)}). Bấm "Xem trên Cổng" để xem toàn văn.</div>`;
        }
    }

    function renderPortalInfo(d) {
        let h = '';
        if (d.decisionNumber || d.subjects.length || d.executingAgencies.length) {
            h += '<h4>Thông tin chung</h4><div class="d-box"><ul>';
            if (d.decisionNumber) h += `<li><b>Quyết định công bố:</b> ${esc(d.decisionNumber)}${d.decisionDate ? ' ngày ' + fmtDate(d.decisionDate) : ''}</li>`;
            if (d.executingAgencies.length) h += `<li><b>Cơ quan thực hiện:</b> ${esc(d.executingAgencies.join('; '))}</li>`;
            if (d.subjects.length) h += `<li><b>Đối tượng thực hiện:</b> ${esc(d.subjects.join('; '))}</li>`;
            if (d.results.length) h += `<li><b>Kết quả:</b> ${esc(d.results.map((x) => x.name).join('; '))}</li>`;
            h += '</ul></div>';
        }
        if (d.steps.length) h += `<h4>Trình tự thực hiện</h4><div class="d-box d-steps">${d.steps.map(esc).join('\n\n')}</div>`;
        if (d.methods.length) {
            h += '<h4>Cách thức thực hiện</h4><table class="d-table"><thead><tr><th>Hình thức nộp</th><th>Thời hạn giải quyết</th><th>Phí, lệ phí</th><th>Mô tả</th></tr></thead><tbody>' +
                d.methods.map((m) => `<tr><td><b>${esc(m.method)}</b></td><td>${esc(m.time || '—')}</td><td>${esc(m.fees)}</td><td>${esc(m.description)}</td></tr>`).join('') + '</tbody></table>';
        }
        if (d.documents.length) {
            h += '<h4>Thành phần hồ sơ</h4><table class="d-table"><thead><tr><th>Tên giấy tờ</th><th>Bản chính</th><th>Bản sao</th></tr></thead><tbody>';
            let lastGroup = null;
            d.documents.forEach((x) => {
                if (x.group && x.group !== lastGroup) { h += `<tr class="d-group-row"><td colspan="3">${esc(x.group)}</td></tr>`; lastGroup = x.group; }
                h += `<tr><td>${esc(x.name)}${x.required ? ' <span class="d-req">*</span>' : ''}</td><td>${x.original}</td><td>${x.copy}</td></tr>`;
            });
            h += '</tbody></table>';
        }
        if (d.requirements) h += `<h4>Yêu cầu, điều kiện</h4><div class="d-box d-steps">${esc(d.requirements)}</div>`;
        if (d.legalBases.length) h += `<h4>Căn cứ pháp lý</h4><div class="d-box"><ul>${d.legalBases.map((l) => `<li><b>${esc(l.code)}</b> ${esc(l.name)}</li>`).join('')}</ul></div>`;
        return h || '<div class="d-loading">Cổng chưa công bố hướng dẫn chi tiết cho thủ tục này. Bấm "Xem trên Cổng" để xem.</div>';
    }

    /* ---------------------------- Nộp hồ sơ ---------------------------- */
    const submitMemo = new Map();
    function submitInfo(id) {
        const key = id + '|' + cfg.wardCode;
        if (!submitMemo.has(key)) {
            const p = fetch(`api/kiosk/submit-url?id=${encodeURIComponent(id)}&provinceCode=${encodeURIComponent(cfg.provinceCode)}&wardCode=${encodeURIComponent(cfg.wardCode)}`)
                .then((r) => r.json().then((b) => { if (!r.ok) throw new Error(b.error || 'HTTP ' + r.status); return b; }));
            p.catch(() => submitMemo.delete(key));
            submitMemo.set(key, p);
        }
        return submitMemo.get(key);
    }

    // Luôn mở ở tab mới, không chuyển trang kiosk.
    // (Không dùng tham số 'noopener' vì khi đó window.open luôn trả về null.)
    function openSubmitUrl(url) {
        const win = window.open('about:blank', '_blank');
        if (win) {
            try { win.opener = null; } catch { /* bỏ qua */ }
            try { win.location.replace(url); } catch { win.location.href = url; }
            return;
        }
        // Trình duyệt chặn cửa sổ bật lên → dùng liên kết target=_blank (vẫn mở tab mới)
        const a = document.createElement('a');
        a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer';
        document.body.appendChild(a); a.click(); a.remove();
    }

    // Mở tab mới ngay khi bấm (tránh trình duyệt chặn), rồi chuyển tới đúng trang nộp hồ sơ
    function openSubmit(id) {
        if (isLienThongPortal(byId(id))) return openSubmitUrl(LIEN_THONG_URL);
        const fallback = `${PORTAL}/thu-tuc-hanh-chinh/${id}`;
        const win = window.open('about:blank', '_blank');
        if (win) {
            try { win.opener = null; win.document.title = 'Đang mở Cổng Dịch vụ công…'; win.document.body.innerHTML = '<p style="font:18px sans-serif;padding:24px">Đang mở trang nộp hồ sơ trên Cổng Dịch vụ công quốc gia…</p>'; } catch { /* bỏ qua */ }
        }
        let done = false;
        const go = (url) => {
            if (done) return;
            done = true;
            if (!win) { openSubmitUrl(url); return; }
            try { win.location.replace(url); } catch { win.location.href = url; }
        };
        const timer = setTimeout(() => go(fallback), 10000);
        submitInfo(id).then((s) => { clearTimeout(timer); go((s && s.url) || fallback); }, () => { clearTimeout(timer); go(fallback); });
    }

    /* -------------------------------- QR -------------------------------- */
    function openQr(id) {
        const r = byId(id);
        if (!r) return;
        $('q-code').textContent = 'Mã TTHC ' + r.ma;
        $('q-name').textContent = r.ten;
        $('q-img').src = 'api/qr?text=' + encodeURIComponent(`${PORTAL}/thu-tuc-hanh-chinh/${r.id}`);
        showDialog('dlg-qr');
    }

    /* ------------------------------ Hộp thoại ------------------------------ */
    function showDialog(id) {
        const d = $(id);
        if (!d.open) d.showModal();
    }
    function closeAllDialogs() { document.querySelectorAll('dialog[open]').forEach((d) => d.close()); }

    /* ------------------------------ Cấu hình ------------------------------ */
    // Cấu hình do trang Quản trị đặt, dùng chung cho mọi máy kiosk; kiosk kiểm tra lại mỗi phút
    let cfgStamp = '';
    async function fetchConfig() {
        try {
            const res = await fetch('api/kiosk/config', { cache: 'no-store' });
            if (!res.ok) return;
            const server = await res.json();
            const stamp = JSON.stringify(server);
            if (stamp === cfgStamp) return;
            const first = !cfgStamp;
            cfgStamp = stamp;
            cfg = { ...DEFAULTS, ...server };
            submitMemo.clear();
            renderHeader();
            setupAutoSlide();
            resetIdle();
            if (state.all.length) { if (!first) state.page = 1; applyScope(); }
        } catch { /* giữ cấu hình đang dùng */ }
    }

    /* ------------------- Tự chuyển trang & tự về trang chủ ------------------- */
    let slideTimer = null, idleTimer = null;
    function setupAutoSlide() {
        clearInterval(slideTimer);
        if (cfg.autoSlide > 0) slideTimer = setInterval(() => {
            if (!state.group && !document.querySelector('dialog[open]') && $('k-search-drop').hidden) gotoPage(state.page + 1);
        }, cfg.autoSlide * 1000);
    }
    function resetIdle() {
        clearTimeout(idleTimer);
        if (cfg.idleReset > 0) idleTimer = setTimeout(goHome, cfg.idleReset * 1000);
    }
    function goHome() {
        closeAllDialogs();
        $('k-search').value = '';
        renderSearch();
        state.page = 1;
        showGrid();
        window.scrollTo({ top: 0 });
    }

    /* ------------------------------ Sự kiện ------------------------------ */
    function bind() {
        $('k-home').addEventListener('click', goHome);
        $('k-back').addEventListener('click', showGrid);
        $('k-back2').addEventListener('click', showGrid);
        $('k-prev').addEventListener('click', () => gotoPage(state.page - 1));
        $('k-next').addEventListener('click', () => gotoPage(state.page + 1));
        $('k-pagejump').addEventListener('click', (e) => { const b = e.target.closest('[data-page]'); if (b) gotoPage(+b.dataset.page); });
        $('k-grid').addEventListener('click', (e) => { const c = e.target.closest('[data-group]'); if (c) openGroup(c.dataset.group); });

        // Vuốt trái/phải để chuyển trang
        let sw = null;
        $('k-grid').addEventListener('touchstart', (e) => { sw = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() } : null; }, { passive: true });
        $('k-grid').addEventListener('touchend', (e) => {
            if (!sw) return;
            const dx = e.changedTouches[0].clientX - sw.x, dy = e.changedTouches[0].clientY - sw.y;
            if (Math.abs(dx) >= 60 && Math.abs(dx) > Math.abs(dy) * 1.5 && Date.now() - sw.t < 800) gotoPage(state.page + (dx < 0 ? 1 : -1));
            sw = null;
        });

        $('k-group-search').addEventListener('input', renderGroup);
        $('k-group-dvc').addEventListener('change', renderGroup);
        $('k-print').addEventListener('click', () => window.print());

        $('k-search').addEventListener('input', renderSearch);
        $('k-search').addEventListener('focus', renderSearch);
        $('k-search-clear').addEventListener('click', () => { $('k-search').value = ''; renderSearch(); $('k-search').focus(); });
        document.addEventListener('click', (e) => {
            if (e.target.closest('[data-close-search]') || (!e.target.closest('.k-search') && !e.target.closest('dialog'))) $('k-search-drop').hidden = true;
        });

        // Nút hành động dùng chung (danh sách, kết quả tìm kiếm, hộp thoại)
        document.addEventListener('click', (e) => {
            const qr = e.target.closest('[data-qr]');
            if (qr) { e.stopPropagation(); return openQr(qr.dataset.qr); }
            const sub = e.target.closest('[data-submit]');
            if (sub) { e.preventDefault(); return openSubmit(sub.dataset.submit); }
            const view = e.target.closest('[data-view]');
            if (view) return openDetail(view.dataset.view);
            if (e.target.closest('[data-close]')) e.target.closest('dialog').close();
        });
        document.querySelectorAll('dialog').forEach((d) => d.addEventListener('click', (e) => { if (e.target === d) d.close(); }));

        // 2 thủ tục liên thông (khai sinh, khai tử): mở ngay hộp chi tiết có nút Nộp hồ sơ
        document.querySelectorAll('[data-lt]').forEach((b) => b.addEventListener('click', () => {
            const r = state.all.find((x) => x.ma === b.dataset.lt);
            if (r) openDetail(r.id);
            else openSubmitUrl(LIEN_THONG_URL);
        }));

        $('k-contrast').addEventListener('click', () => $('kiosk').classList.toggle('contrast'));
        $('k-fullscreen').addEventListener('click', () => {
            if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
            else document.exitFullscreen().catch(() => {});
        });
        document.addEventListener('fullscreenchange', () => {
            $('k-fullscreen').querySelector('use').setAttribute('href', document.fullscreenElement ? '#i-min' : '#i-max');
        });

        ['pointerdown', 'keydown', 'touchstart', 'wheel'].forEach((ev) => document.addEventListener(ev, resetIdle, { passive: true }));
    }

    document.addEventListener('DOMContentLoaded', async () => {
        bind();
        tickClock();
        setInterval(tickClock, 1000);
        renderHeader();
        await fetchConfig();          // cấu hình chung từ trang Quản trị
        loadData();
        setInterval(fetchConfig, 60e3);
        // Danh mục được máy chủ cập nhật theo lịch → tải lại mỗi giờ
        setInterval(loadData, 3600e3);
    });
})();
