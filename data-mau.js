/* =========================================================================
   DỮ LIỆU MẪU (giả lập) – chỉ dùng để dựng giao diện.
   Mỗi dòng có cùng tên cột như một Google Sheet thật, để thay thế dễ dàng.
   Dùng bộ sinh số ngẫu nhiên có "hạt giống" nên lần nào mở cũng ra cùng dữ liệu;
   ngày biến động tính lùi từ hôm nay để các bộ lọc thời gian luôn có số liệu.
   ========================================================================= */
(function () {
    let seed = 20261203;
    const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
    const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
    const weighted = (pairs) => {
        let r = rnd(), acc = 0;
        for (const [value, w] of pairs) { acc += w; if (r < acc) return value; }
        return pairs[pairs.length - 1][0];
    };

    // [Lĩnh vực, Cơ quan công bố, Cấp mặc định, Danh sách tên thủ tục]
    const LINH_VUC = [
        ["Hộ tịch", "Sở Tư pháp", "Xã", ["Đăng ký khai sinh", "Đăng ký kết hôn", "Đăng ký khai tử", "Đăng ký nhận cha, mẹ, con", "Cấp bản sao trích lục hộ tịch", "Đăng ký giám hộ", "Thay đổi, cải chính thông tin hộ tịch"]],
        ["Chứng thực", "Sở Tư pháp", "Xã", ["Chứng thực bản sao từ bản chính", "Chứng thực chữ ký", "Chứng thực hợp đồng, giao dịch", "Chứng thực di chúc", "Sửa lỗi sai sót trong hợp đồng đã chứng thực"]],
        ["Đất đai", "Sở Nông nghiệp và Môi trường", "Tỉnh, Xã", ["Đăng ký đất đai lần đầu", "Cấp giấy chứng nhận quyền sử dụng đất", "Đăng ký biến động đất đai", "Chuyển mục đích sử dụng đất", "Gia hạn sử dụng đất", "Tách thửa, hợp thửa đất"]],
        ["Môi trường", "Sở Nông nghiệp và Môi trường", "Tỉnh", ["Cấp giấy phép môi trường", "Thẩm định báo cáo đánh giá tác động môi trường", "Đăng ký môi trường", "Cấp giấy phép xả thải vào nguồn nước"]],
        ["Xây dựng", "Sở Xây dựng", "Tỉnh, Xã", ["Cấp giấy phép xây dựng nhà ở riêng lẻ", "Cấp giấy phép xây dựng công trình", "Điều chỉnh giấy phép xây dựng", "Gia hạn giấy phép xây dựng", "Thẩm định thiết kế xây dựng"]],
        ["Đường bộ", "Sở Xây dựng", "Tỉnh", ["Cấp giấy phép lái xe", "Đổi giấy phép lái xe", "Cấp phù hiệu xe kinh doanh vận tải", "Cấp giấy phép kinh doanh vận tải bằng xe ô tô"]],
        ["Giáo dục và Đào tạo", "Sở Giáo dục và Đào tạo", "Tỉnh, Xã", ["Cấp phép thành lập trường mầm non", "Chuyển trường đối với học sinh", "Cấp bản sao văn bằng, chứng chỉ", "Công nhận trường đạt chuẩn quốc gia", "Cho phép hoạt động giáo dục"]],
        ["Khám bệnh, chữa bệnh", "Sở Y tế", "Tỉnh", ["Cấp giấy phép hành nghề khám bệnh, chữa bệnh", "Cấp giấy phép hoạt động cơ sở khám bệnh", "Điều chỉnh phạm vi hoạt động chuyên môn"]],
        ["Dược phẩm", "Sở Y tế", "Tỉnh", ["Cấp chứng chỉ hành nghề dược", "Cấp giấy chứng nhận đủ điều kiện kinh doanh dược", "Cấp phép quảng cáo thuốc"]],
        ["Thành lập và hoạt động doanh nghiệp", "Sở Tài chính", "Tỉnh", ["Đăng ký thành lập doanh nghiệp", "Đăng ký thay đổi nội dung đăng ký doanh nghiệp", "Tạm ngừng kinh doanh", "Giải thể doanh nghiệp", "Đăng ký hoạt động chi nhánh"]],
        ["Hộ kinh doanh", "Sở Tài chính", "Xã", ["Đăng ký thành lập hộ kinh doanh", "Thay đổi nội dung đăng ký hộ kinh doanh", "Chấm dứt hoạt động hộ kinh doanh"]],
        ["Việc làm", "Sở Nội vụ", "Tỉnh", ["Cấp giấy phép lao động cho người nước ngoài", "Giải quyết hưởng trợ cấp thất nghiệp", "Cấp giấy phép hoạt động dịch vụ việc làm"]],
        ["Bảo trợ xã hội", "Sở Y tế", "Xã", ["Trợ cấp xã hội hàng tháng", "Hỗ trợ chi phí mai táng", "Xác định mức độ khuyết tật", "Tiếp nhận đối tượng vào cơ sở trợ giúp xã hội"]],
        ["Người có công", "Sở Nội vụ", "Tỉnh, Xã", ["Công nhận liệt sĩ", "Giải quyết chế độ trợ cấp người có công", "Cấp giấy chứng nhận thân nhân liệt sĩ", "Hỗ trợ cải thiện nhà ở người có công"]],
        ["Văn hóa", "Sở Văn hóa, Thể thao và Du lịch", "Tỉnh", ["Cấp giấy phép tổ chức lễ hội", "Cấp phép tổ chức biểu diễn nghệ thuật", "Công nhận danh hiệu gia đình văn hóa"]],
        ["Du lịch", "Sở Văn hóa, Thể thao và Du lịch", "Tỉnh", ["Cấp thẻ hướng dẫn viên du lịch", "Công nhận hạng cơ sở lưu trú du lịch", "Cấp giấy phép kinh doanh lữ hành nội địa"]],
        ["Thi đua, khen thưởng", "Sở Nội vụ", "Tỉnh, Xã", ["Tặng bằng khen của Chủ tịch UBND tỉnh", "Tặng danh hiệu Chiến sĩ thi đua", "Tặng giấy khen"]],
        ["Nội bộ hành chính", "Văn phòng UBND tỉnh", "Tỉnh", ["Thẩm định đề án vị trí việc làm", "Phê duyệt kế hoạch cải cách hành chính", "Thẩm định dự thảo văn bản quy phạm pháp luật"]]
    ];
    const BIEN_THE = ["", " (cấp lại)", " (điều chỉnh)"];

    const today = new Date();
    const fmt = (d) => String(d.getDate()).padStart(2, "0") + "/" + String(d.getMonth() + 1).padStart(2, "0") + "/" + d.getFullYear();
    const rows = [];
    const usedCodes = new Set();

    LINH_VUC.forEach(([linhVuc, coQuan, capMacDinh, tenList]) => {
        tenList.forEach((ten) => {
            BIEN_THE.forEach((bienThe, i) => {
                if (i > 0 && rnd() < 0.45) return; // không phải thủ tục nào cũng có biến thể
                let code;
                do { code = pick(["1", "1", "2", "3"]) + "." + String(Math.floor(rnd() * 13000)).padStart(6, "0"); } while (usedCodes.has(code));
                usedCodes.add(code);

                const laNoiBo = linhVuc === "Nội bộ hành chính";
                const ngay = new Date(today);
                // ~1/3 số thủ tục biến động trong 4 tháng gần đây, phần còn lại rải trong ~3 năm
                ngay.setDate(ngay.getDate() - (rnd() < 0.33 ? Math.floor(rnd() * 120) : Math.floor(rnd() * 1100)));

                rows.push({
                    "Mã TTHC": code,
                    "Tên thủ tục": ten + bienThe,
                    "Lĩnh vực": linhVuc,
                    "Cơ quan công bố": coQuan,
                    "Cấp thực hiện": capMacDinh === "Tỉnh, Xã" ? weighted([["Tỉnh", 0.35], ["Xã", 0.25], ["Tỉnh, Xã", 0.4]]) : capMacDinh,
                    "Mức độ DVC": laNoiBo ? "Chưa cung cấp DVC" : weighted([["Toàn trình", 0.46], ["Một phần", 0.44], ["Chưa cung cấp DVC", 0.1]]),
                    "Loại TTHC": laNoiBo ? "Nội bộ" : weighted([["Tiêu chuẩn", 0.86], ["Đặc thù", 0.07], ["Liên thông", 0.07]]),
                    "Có phí": rnd() < 0.42 ? "Có" : "Không",
                    "Ngày biến động": fmt(ngay),
                    "Loại biến động": weighted([["Ban hành mới", 0.55], ["Sửa đổi, bổ sung", 0.33], ["Bãi bỏ", 0.12]])
                });
            });
        });
    });

    window.DU_LIEU_MAU = rows;
})();
