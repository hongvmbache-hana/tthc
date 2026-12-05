// Áp dụng giao diện tối trước khi vẽ trang (tệp riêng để trang quản trị chạy được với chính sách CSP chặn script nội tuyến)
if (localStorage.getItem('tk-theme') === 'dark') document.documentElement.classList.add('dark');
