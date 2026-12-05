/* =========================================================================
   TRANG QUẢN TRỊ: dữ liệu, cập nhật, lịch, kiosk, biến động, bảo mật
   ========================================================================= */
(function () {
    'use strict';
    const $ = (id) => document.getElementById(id);
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const num = (n) => (n == null ? '—' : Number(n).toLocaleString('vi-VN'));
    const dt = (s) => s ? new Date(s).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' }) : '—';
    const dur = (a, b) => { if (!a || !b) return '—'; const s = Math.round((new Date(b) - new Date(a)) / 1000); return s >= 60 ? `${Math.floor(s / 60)} phút ${s % 60} giây` : `${s} giây`; };
    const WEEKDAYS = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];

    let status = null, pollTimer = null, scheduleDirty = false, kioskLoaded = false, kioskData = null;

    /* ------------------------------ Gọi API ------------------------------ */
    async function api(path, body) {
        const res = await fetch(path, {
            method: body ? 'POST' : 'GET',
            headers: body ? { 'Content-Type': 'application/json', 'X-Requested-With': 'tk-admin' } : {},
            body: body ? JSON.stringify(body) : undefined,
            credentials: 'same-origin',
            cache: 'no-store'
        });
        if (res.status === 401) { location.replace('dang-nhap.html'); throw new Error('Hết phiên đăng nhập'); }
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Lỗi ' + res.status);
        return data;
    }

    let toastTimer;
    function toast(msg, isErr) {
        const t = $('toast');
        t.textContent = msg;
        t.className = 'toast' + (isErr ? ' err' : '');
        t.hidden = false;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => { t.hidden = true; }, 4000);
    }

    /* ------------------------------ Điều hướng ------------------------------ */
    function showSection(id) {
        if (!document.getElementById('sec-' + id)) id = 'tong-quan';
        document.querySelectorAll('.sec').forEach((s) => { s.hidden = s.id !== 'sec-' + id; });
        document.querySelectorAll('#side-nav a').forEach((a) => a.classList.toggle('active', a.dataset.sec === id));
        $('sec-title').textContent = $('sec-' + id).dataset.title;
        $('side').classList.remove('open');
        if (id === 'kiosk') loadKiosk();
        if (id === 'bao-mat') loadSecurity();
        if (id === 'lich-su') loadAudit();
        if (id === 'cap-nhat') loadAgencies();
        if (id === 'tong-quan') loadRecent();
        window.scrollTo({ top: 0 });
    }

    /* --------------------------- Trạng thái chung --------------------------- */
    async function refresh() {
        try {
            status = await api('api/admin/status');
            render();
        } catch (err) {
            if (!/phiên/i.test(err.message)) toast('Không tải được trạng thái: ' + err.message, true);
        }
        clearTimeout(pollTimer);
        pollTimer = setTimeout(refresh, status && status.running ? 1000 : 15000);
    }

    function scheduleText(s) {
        if (!s.enabled) return 'Đang tắt';
        if (s.mode === 'hours') return `Mỗi ${s.everyHours} giờ`;
        if (s.mode === 'weekly') return `${WEEKDAYS[s.weekday]} hằng tuần, ${s.time}`;
        return `Hằng ngày lúc ${s.time}`;
    }

    function render() {
        const s = status, d = s.data;
        $('who').textContent = s.username;
        const last = s.history[0];

        // Tổng quan
        if (d) {
            const c = d.meta.counts;
            $('k-active').textContent = num(d.active);
            $('k-province').textContent = d.province.name;
            $('k-levels').textContent = `${num(c.capTinh)} / ${num(c.capXa)}`;
            $('k-dvc').textContent = `${num(c.dvcToanTrinh)} / ${num(c.dvcMotPhan)}`;
            $('k-fetched').textContent = dt(d.meta.fetchedAt);
            $('d-province').textContent = `${d.province.name} (${d.province.code})`;
            $('d-rieng').textContent = num(c.rieng);
            $('d-abolished').textContent = num(d.abolished);
            $('d-baseline').textContent = dt(d.baselineAt);
        }
        $('k-last-state').textContent = last ? (last.ok ? 'Lần gần nhất thành công' : 'Lần gần nhất bị lỗi') : 'Chưa cập nhật lần nào';
        $('d-next').textContent = s.nextRun ? dt(s.nextRun) : 'Đang tắt';
        $('q-schedule').textContent = scheduleText(s.settings) + (s.nextRun ? ' · kế tiếp ' + dt(s.nextRun) : '');

        // Cập nhật
        const st = $('run-state');
        if (s.running) { st.className = 'pill run'; st.textContent = 'Đang cập nhật…'; }
        else if (!last) { st.className = 'pill'; st.textContent = 'Chưa cập nhật lần nào'; }
        else if (last.ok) { st.className = 'pill ok'; st.textContent = 'Lần gần nhất thành công · ' + dt(last.finishedAt); }
        else { st.className = 'pill err'; st.textContent = 'Lần gần nhất bị lỗi · ' + dt(last.finishedAt); st.title = last.error; }
        document.querySelectorAll('[data-run-update]').forEach((b) => { b.disabled = s.running; });
        $('nav-running').hidden = !s.running;
        const p = s.progress;
        $('progress').hidden = !s.running;
        if (s.running) {
            $('progress-text').textContent = p ? p.label : 'Đang chuẩn bị…';
            $('progress-num').textContent = p ? `${num(p.done)} / ${num(p.total)}` : '';
            $('progress-fill').style.width = p && p.total ? Math.min(100, p.done / p.total * 100) + '%' : '3%';
        }
        const logEl = $('log');
        const atBottom = logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 30;
        logEl.textContent = s.log.length ? s.log.join('\n') : (last ? (last.ok ? 'Lần chạy gần nhất thành công.' : 'Lỗi: ' + last.error) : 'Chưa có nhật ký.');
        if (atBottom) logEl.scrollTop = logEl.scrollHeight;

        $('history-body').innerHTML = s.history.length ? s.history.map((h) => `
            <tr>
                <td>${dt(h.startedAt)}</td>
                <td>${h.trigger === 'schedule' ? 'Theo lịch' : 'Thủ công'}</td>
                <td>${dur(h.startedAt, h.finishedAt)}</td>
                <td>${h.ok ? '<span class="kind kind-new">Thành công</span>' + (h.changes && h.changes.baseline ? ' <span class="muted">(lập mốc)</span>' : '') : `<span class="kind kind-abo">Lỗi</span> <span class="diff">${esc(h.error)}</span>`}</td>
                <td>${h.counts ? num(h.counts.total) : '—'}</td>
                <td>${h.changes ? num(h.changes.new) : '—'}</td>
                <td>${h.changes ? num(h.changes.amended) : '—'}</td>
                <td>${h.changes ? num(h.changes.abolished) : '—'}</td>
            </tr>`).join('') : '<tr><td colspan="8" class="empty">Chưa có lần cập nhật nào.</td></tr>';

        // Lịch
        if (!scheduleDirty) fillForm($('schedule-form'), s.settings);
        syncModeFields();
        $('schedule-next').textContent = s.nextRun ? 'Lần chạy kế tiếp: ' + dt(s.nextRun) : (s.settings.enabled ? '' : 'Cập nhật tự động đang tắt');

        // Biến động
        const kindClass = { 'Ban hành mới': 'kind-new', 'Sửa đổi, bổ sung': 'kind-amd', 'Bãi bỏ': 'kind-abo' };
        const fmtVal = (v) => typeof v === 'boolean' ? (v ? 'Có' : 'Không') : (v === '' || v == null ? '(trống)' : v);
        $('changes-body').innerHTML = s.recentChanges.length ? s.recentChanges.map((c) => `
            <tr>
                <td>${dt(c.date)}</td>
                <td><span class="kind ${kindClass[c.kind] || ''}">${esc(c.kind)}</span></td>
                <td><span class="code">${esc(c.ma)}</span></td>
                <td class="name">${esc(c.ten)}</td>
                <td class="diff">${(c.changes || []).map((x) => `<div><b>${esc(x.field)}:</b> ${esc(fmtVal(x.from))} → ${esc(fmtVal(x.to))}</div>`).join('')}</td>
            </tr>`).join('') : '<tr><td colspan="5" class="empty">Chưa phát hiện biến động nào giữa các lần cập nhật.</td></tr>';

        const net = s.network;
        $('s-network').textContent = net.lanOpen ? `Mở cho mạng nội bộ (${net.host}:${net.port})` : `Chỉ máy này (${net.host}:${net.port})`;
    }

    /* ------------------------------ Biểu mẫu ------------------------------ */
    function fillForm(form, values) {
        for (const el of form.elements) {
            if (!el.name || !(el.name in values)) continue;
            if (el.type === 'checkbox') el.checked = !!values[el.name];
            else el.value = values[el.name] == null ? '' : String(values[el.name]);
        }
    }
    function readForm(form, numeric = []) {
        const out = {};
        for (const el of form.elements) {
            if (!el.name || el.classList.contains('visually-hidden')) continue;
            if (el.type === 'checkbox') out[el.name] = el.checked;
            else out[el.name] = numeric.includes(el.name) ? Number(el.value) : el.value.trim();
        }
        return out;
    }
    function syncModeFields() {
        const mode = $('schedule-form').elements.mode.value;
        document.querySelectorAll('#schedule-form [data-for]').forEach((el) => { el.hidden = !el.dataset.for.split(' ').includes(mode); });
    }

    async function runUpdate() {
        document.querySelectorAll('[data-run-update]').forEach((b) => { b.disabled = true; });
        try {
            await api('api/admin/update', {});
            toast('Đã bắt đầu cập nhật dữ liệu.');
            showSection('cap-nhat');
            $('log-box').open = true;
        } catch (err) { toast(err.message, true); }
        refresh();
    }

    async function saveSchedule(e) {
        e.preventDefault();
        try {
            const r = await api('api/admin/schedule', readForm($('schedule-form'), ['weekday', 'everyHours']));
            scheduleDirty = false;
            toast('Đã lưu lịch. ' + (r.nextRun ? 'Lần chạy kế tiếp: ' + dt(r.nextRun) : 'Cập nhật tự động đang tắt.'));
            refresh();
        } catch (err) { toast(err.message, true); }
    }

    /* ------------------------------ Kiosk ------------------------------ */
    async function loadKiosk(force) {
        if (kioskLoaded && !force) return;
        try {
            const [cfg, areas, data] = await Promise.all([
                api('api/admin/kiosk-config'),
                fetch('api/kiosk/areas?provinceCode=22').then((r) => r.json()).catch(() => null),
                kioskData ? Promise.resolve(kioskData) : fetch('api/kiosk/data').then((r) => r.json()).catch(() => null)
            ]);
            kioskData = data;
            const sel = $('kc-ward');
            if (areas && areas.wards) sel.innerHTML = areas.wards.map((w) => `<option value="${esc(w.code)}">${esc(w.name)}</option>`).join('');
            else sel.innerHTML = `<option value="${esc(cfg.wardCode)}">${esc(cfg.wardName)}</option>`;
            fillForm($('kiosk-form'), cfg);
            kioskLoaded = true;
            updateKioskCount();
        } catch (err) { toast('Không tải được cấu hình kiosk: ' + err.message, true); }
    }

    function updateKioskCount() {
        if (!kioskData || !kioskData.records) return;
        const f = $('kiosk-form').elements;
        const scope = f.scope.value;
        const n = kioskData.records.filter((r) =>
            (scope === 'xa' ? r.capXa : scope === 'tinh' ? r.capTinh : true) &&
            (f.includeNganhDoc.checked || !r.nganhDoc) && (f.includeNoiBo.checked || r.loai !== 'Nội bộ')).length;
        $('kc-count').textContent = `Với lựa chọn này, kiosk niêm yết ${num(n)} thủ tục.`;
    }

    async function saveKiosk(e) {
        e.preventDefault();
        const body = readForm($('kiosk-form'), ['cardsPerPage', 'columns', 'autoSlide', 'idleReset']);
        const opt = $('kc-ward').selectedOptions[0];
        if (opt) body.wardName = opt.textContent;
        try {
            const cfg = await api('api/admin/kiosk-config', body);
            fillForm($('kiosk-form'), cfg);
            $('kc-msg').textContent = 'Đã lưu ' + new Date().toLocaleTimeString('vi-VN') + '. Các máy kiosk áp dụng trong vòng 1 phút.';
            toast('Đã lưu cấu hình kiosk.');
        } catch (err) { toast(err.message, true); }
    }

    async function resetKiosk() {
        if (!confirm('Khôi phục toàn bộ cấu hình kiosk về mặc định?')) return;
        try {
            const cfg = await api('api/admin/kiosk-config', { reset: true });
            fillForm($('kiosk-form'), cfg);
            updateKioskCount();
            toast('Đã khôi phục cấu hình kiosk mặc định.');
        } catch (err) { toast(err.message, true); }
    }

    /* ------------------------------ Bảo mật ------------------------------ */
    async function loadSecurity() {
        try {
            const s = await api('api/admin/security');
            $('s-user').textContent = s.username;
            $('s-last').textContent = dt(s.lastLogin);
            $('s-pwdate').textContent = dt(s.passwordChangedAt);
            $('hours-form').elements.hours.value = s.sessionHours;
            $('pw-form').elements.username.value = s.username;
            $('sessions').innerHTML = s.sessions.map((x) => `
                <div class="session">
                    <b>${esc(browserName(x.ua))}</b>${x.current ? '<span class="cur">Phiên này</span>' : ''}<br>
                    IP ${esc(x.ip)} · đăng nhập ${dt(x.createdAt)} · hết hạn ${dt(x.expiresAt)}
                </div>`).join('');
            $('btn-logout-others').disabled = s.sessions.length <= 1;
            $('recent-logins').innerHTML = s.recentLogins.length ? s.recentLogins.map(opItem).join('') : '<p class="muted">Chưa có lượt đăng nhập.</p>';
        } catch (err) { toast(err.message, true); }
    }

    /* ----------------------- Cơ quan bị loại trừ ----------------------- */
    let agencyInfo = { agencies: [], excluded: [] };
    async function loadAgencies() {
        try {
            agencyInfo = await api('api/admin/agencies');
            renderAgencies();
        } catch (err) { toast(err.message, true); }
    }
    function renderAgencies() {
        const ex = agencyInfo.excluded;
        $('excl-list').innerHTML = ex.length ? ex.map((a, i) => `
            <span class="excl-chip"><svg><use href="#i-ban"/></svg>${esc(a)}
                <button type="button" data-unexclude="${i}" title="Bỏ loại trừ (TTHC sẽ có lại ở lần cập nhật kế tiếp)">×</button></span>`).join('')
            : '<p class="muted">Chưa loại trừ cơ quan nào.</p>';
        const lower = new Set(ex.map((a) => a.toLowerCase()));
        $('excl-select').innerHTML = '<option value="">— Chọn cơ quan công bố —</option>' + agencyInfo.agencies
            .filter((a) => !lower.has(a.name.toLowerCase()))
            .map((a) => `<option value="${esc(a.name)}">${esc(a.name)} (${num(a.count)} TTHC)</option>`).join('');
    }
    async function saveExcluded(list, msg) {
        try {
            const r = await api('api/admin/excluded', { agencies: list });
            toast(msg + (r.purged.records ? ` Đã gỡ ${num(r.purged.records)} TTHC khỏi hệ thống.` : '') + (r.note ? ' ' + r.note : ''));
            await loadAgencies();
            refresh();
        } catch (err) { toast(err.message, true); }
    }
    function addExcluded() {
        const name = $('excl-select').value;
        if (!name) return;
        const a = agencyInfo.agencies.find((x) => x.name === name);
        if (!confirm(`Loại trừ "${name}"?\n\n${a ? num(a.count) + ' TTHC' : 'Các TTHC'} của cơ quan này sẽ bị gỡ khỏi trang thống kê và kiosk, và không được cập nhật về nữa.`)) return;
        saveExcluded([...agencyInfo.excluded, name], `Đã loại trừ "${name}".`);
    }
    function removeExcluded(i) {
        const name = agencyInfo.excluded[i];
        if (!confirm(`Bỏ loại trừ "${name}"?\n\nTTHC của cơ quan này sẽ được tải về lại ở lần cập nhật dữ liệu kế tiếp.`)) return;
        saveExcluded(agencyInfo.excluded.filter((_, j) => j !== i), `Đã bỏ loại trừ "${name}".`);
    }

    /* --------------------------- Lịch sử thao tác --------------------------- */
    const CAT = {
        'cau-hinh': ['Cấu hình', 'cat-cfg'], 'du-lieu': ['Dữ liệu', 'cat-data'],
        'dang-nhap': ['Đăng nhập', 'cat-login'], 'bao-mat': ['Bảo mật', 'cat-sec'], khac: ['Khác', 'cat-other']
    };
    const catTag = (c) => { const [t, cls] = CAT[c] || CAT.khac; return `<span class="cat ${cls}">${t}</span>`; };
    const changesHtml = (changes) => (changes || []).map((c) =>
        `<div class="chg"><b>${esc(c.field)}:</b> <span class="chg-from">${esc(c.from)}</span> <span class="chg-arrow">→</span> <span class="chg-to">${esc(c.to)}</span></div>`).join('');

    // Một dòng ngắn gọn (Tổng quan, Đăng nhập gần đây)
    function opItem(e) {
        return `<div class="op${e.ok === false ? ' op-fail' : ''}">
            <div class="op-main">${catTag(e.category)}<b>${esc(e.event)}</b><span class="muted">${esc(e.detail)}</span></div>
            <div class="op-meta">${esc(e.user || '—')} · ${dt(e.at)}${e.ip ? ' · ' + esc(e.ip) : ''}</div>
            ${e.changes ? `<div class="op-changes">${changesHtml(e.changes)}</div>` : ''}
        </div>`;
    }

    async function loadRecent() {
        try {
            const r = await api('api/admin/audit?size=10');
            $('recent-ops').innerHTML = r.rows.length ? r.rows.slice(0, 6).map(opItem).join('') : '<p class="muted">Chưa có thao tác nào.</p>';
        } catch { /* bỏ qua */ }
    }

    let auditPage = 1;
    function auditQuery(withPage = true) {
        const f = $('audit-filter').elements;
        const p = new URLSearchParams();
        ['q', 'category', 'user', 'result', 'from', 'to'].forEach((k) => { if (f[k].value) p.set(k, f[k].value.trim()); });
        if (withPage) { p.set('page', auditPage); p.set('size', 50); }
        return p.toString();
    }

    async function loadAudit() {
        try {
            const r = await api('api/admin/audit?' + auditQuery());
            auditPage = r.page;
            const sel = $('audit-user'), cur = sel.value;
            sel.innerHTML = '<option value="">Tất cả</option>' + r.users.map((u) => `<option value="${esc(u)}">${esc(u)}</option>`).join('');
            if ([...sel.options].some((o) => o.value === cur)) sel.value = cur;
            $('audit-info').textContent = r.total ? `${num(r.total)} thao tác · trang ${r.page}/${r.pages}` : 'Không có thao tác phù hợp.';
            $('audit-body').innerHTML = r.rows.length ? r.rows.map((e) => `
                <tr class="${e.ok === false ? 'row-fail' : ''}">
                    <td class="nowrap">${dt(e.at)}</td>
                    <td class="nowrap"><b>${esc(e.user || '—')}</b></td>
                    <td>${catTag(e.category)}</td>
                    <td><div class="name">${esc(e.event)}${e.ok === false ? ' <span class="kind kind-abo">Thất bại</span>' : ''}</div><div class="muted small">${esc(e.detail)}</div></td>
                    <td>${e.changes ? changesHtml(e.changes) : '<span class="muted">—</span>'}</td>
                    <td class="nowrap muted" title="${esc(e.ua || '')}">${esc(e.ip || '—')}</td>
                </tr>`).join('') : '<tr><td colspan="6" class="empty">Không có thao tác nào khớp bộ lọc.</td></tr>';
            $('audit-pager').innerHTML = r.pages > 1 ? pager(r.page, r.pages) : '';
            $('audit-export').href = 'api/admin/audit.csv?' + auditQuery(false);
        } catch (err) { toast('Không tải được lịch sử: ' + err.message, true); }
    }

    function pager(p, pages) {
        const set = [...new Set([1, pages, p - 1, p, p + 1].filter((n) => n >= 1 && n <= pages))].sort((a, b) => a - b);
        let h = `<button type="button" data-page="${p - 1}" ${p === 1 ? 'disabled' : ''}>‹</button>`;
        set.forEach((n, i) => {
            if (i && n - set[i - 1] > 1) h += '<span class="gap">…</span>';
            h += `<button type="button" data-page="${n}" class="${n === p ? 'active' : ''}">${n}</button>`;
        });
        return h + `<button type="button" data-page="${p + 1}" ${p === pages ? 'disabled' : ''}>›</button>`;
    }

    function browserName(ua) {
        if (/Edg\//.test(ua)) return 'Microsoft Edge';
        if (/Chrome\//.test(ua)) return 'Google Chrome';
        if (/Firefox\//.test(ua)) return 'Firefox';
        if (/Safari\//.test(ua)) return 'Safari';
        return 'Trình duyệt';
    }

    async function changePassword(e) {
        e.preventDefault();
        const f = $('pw-form').elements;
        const msg = $('pw-msg');
        if (f.next.value !== f.next2.value) { msg.textContent = 'Hai lần nhập mật khẩu mới không khớp.'; return; }
        try {
            await api('api/admin/password', { current: f.current.value, next: f.next.value });
            $('pw-form').reset();
            msg.textContent = '';
            toast('Đã đổi mật khẩu. Các phiên khác đã bị đăng xuất.');
            loadSecurity();
        } catch (err) { msg.textContent = err.message; }
    }

    async function saveHours(e) {
        e.preventDefault();
        try {
            const r = await api('api/admin/session-hours', { hours: Number($('hours-form').elements.hours.value) });
            toast(`Phiên đăng nhập mới sẽ tự hết hạn sau ${r.sessionHours} giờ.`);
            loadSecurity();
        } catch (err) { toast(err.message, true); }
    }

    async function logoutOthers() {
        try {
            const r = await api('api/admin/logout-others', {});
            toast(`Đã đăng xuất ${r.count} phiên khác.`);
            loadSecurity();
        } catch (err) { toast(err.message, true); }
    }

    async function logout() {
        try { await api('api/auth/logout', {}); } catch { /* vẫn chuyển trang */ }
        location.replace('dang-nhap.html');
    }

    /* ------------------------------ Khởi động ------------------------------ */
    function updateThemeIcon() {
        $('btn-theme').querySelector('use').setAttribute('href', document.documentElement.classList.contains('dark') ? '#i-sun' : '#i-moon');
    }

    document.addEventListener('DOMContentLoaded', () => {
        updateThemeIcon();
        $('btn-theme').addEventListener('click', () => {
            const dark = document.documentElement.classList.toggle('dark');
            localStorage.setItem('tk-theme', dark ? 'dark' : 'light');
            updateThemeIcon();
        });
        $('btn-menu').addEventListener('click', () => $('side').classList.toggle('open'));
        $('btn-logout').addEventListener('click', logout);
        window.addEventListener('hashchange', () => showSection(location.hash.slice(1)));
        document.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => {
            if (b.hasAttribute('data-run-update')) return runUpdate();
            location.hash = b.dataset.goto;
        }));
        $('btn-update').addEventListener('click', runUpdate);
        $('schedule-form').addEventListener('submit', saveSchedule);
        $('schedule-form').addEventListener('input', () => { scheduleDirty = true; syncModeFields(); });
        $('kiosk-form').addEventListener('submit', saveKiosk);
        $('kiosk-form').addEventListener('change', updateKioskCount);
        $('kc-reset').addEventListener('click', resetKiosk);
        $('pw-form').addEventListener('submit', changePassword);
        $('hours-form').addEventListener('submit', saveHours);
        $('btn-logout-others').addEventListener('click', logoutOthers);
        $('excl-add').addEventListener('click', addExcluded);
        $('excl-list').addEventListener('click', (e) => { const b = e.target.closest('[data-unexclude]'); if (b) removeExcluded(+b.dataset.unexclude); });
        let auditTimer;
        $('audit-filter').addEventListener('input', () => { clearTimeout(auditTimer); auditTimer = setTimeout(() => { auditPage = 1; loadAudit(); }, 250); });
        $('audit-filter').addEventListener('submit', (e) => e.preventDefault());
        $('audit-clear').addEventListener('click', () => { $('audit-filter').reset(); auditPage = 1; loadAudit(); });
        $('audit-pager').addEventListener('click', (e) => {
            const b = e.target.closest('button[data-page]');
            if (b && !b.disabled) { auditPage = +b.dataset.page; loadAudit(); }
        });
        $('login-history-link').addEventListener('click', () => { $('audit-filter').elements.category.value = 'dang-nhap'; });
        showSection(location.hash.slice(1) || 'tong-quan');
        refresh();
    });
})();
