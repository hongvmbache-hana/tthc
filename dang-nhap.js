/* Trang đăng nhập / tạo tài khoản quản trị lần đầu */
(function () {
    'use strict';
    const $ = (id) => document.getElementById(id);
    let mode = 'login';

    async function api(path, body) {
        const res = await fetch(path, {
            method: body ? 'POST' : 'GET',
            headers: body ? { 'Content-Type': 'application/json', 'X-Requested-With': 'tk-admin' } : {},
            body: body ? JSON.stringify(body) : undefined,
            credentials: 'same-origin'
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Lỗi ' + res.status);
        return data;
    }

    function strength(pw) {
        let s = 0;
        if (pw.length >= 10) s++;
        if (pw.length >= 14) s++;
        if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++;
        if (/\d/.test(pw)) s++;
        if (/[^a-zA-Z0-9]/.test(pw)) s++;
        return s;
    }

    function updateMeter() {
        if (mode !== 'setup') return;
        const pw = $('f-pass').value;
        const s = strength(pw);
        const labels = ['Rất yếu', 'Yếu', 'Trung bình', 'Khá', 'Mạnh', 'Rất mạnh'];
        $('pw-meter').hidden = !pw;
        $('pw-meter').dataset.level = String(s);
        $('pw-meter').querySelector('span').textContent = 'Độ mạnh: ' + labels[s];
    }

    async function init() {
        try {
            const st = await api('api/auth/state');
            if (st.loggedIn) { location.replace('quan-tri.html'); return; }
            if (st.needsSetup) {
                mode = 'setup';
                $('auth-title').textContent = 'Tạo tài khoản quản trị';
                $('setup-note').hidden = false;
                $('confirm-field').hidden = false;
                $('f-pass').autocomplete = 'new-password';
                $('auth-submit').querySelector('span').textContent = 'Tạo tài khoản và đăng nhập';
            }
        } catch (err) {
            $('auth-msg').textContent = 'Không kết nối được máy chủ. Hãy chạy chay-server.bat rồi tải lại trang.';
        }
        $('f-user').focus();
    }

    async function submit(e) {
        e.preventDefault();
        const msg = $('auth-msg');
        msg.textContent = '';
        const username = $('f-user').value.trim();
        const password = $('f-pass').value;
        if (!username || !password) { msg.textContent = 'Vui lòng nhập tên đăng nhập và mật khẩu.'; return; }
        if (mode === 'setup' && password !== $('f-pass2').value) { msg.textContent = 'Hai lần nhập mật khẩu không khớp.'; return; }
        const btn = $('auth-submit');
        btn.disabled = true;
        try {
            await api(mode === 'setup' ? 'api/auth/setup' : 'api/auth/login', { username, password });
            location.replace('quan-tri.html');
        } catch (err) {
            msg.textContent = err.message;
            $('f-pass').value = '';
            if (mode === 'setup') $('f-pass2').value = '';
            $('f-pass').focus();
        } finally {
            btn.disabled = false;
        }
    }

    document.addEventListener('DOMContentLoaded', () => {
        $('auth-form').addEventListener('submit', submit);
        $('f-pass').addEventListener('input', updateMeter);
        document.querySelectorAll('[data-toggle]').forEach((b) => b.addEventListener('click', () => {
            const input = $(b.dataset.toggle);
            input.type = input.type === 'password' ? 'text' : 'password';
        }));
        init();
    });
})();
