/* =========================================================================
   CẤU HÌNH TRANG THỐNG KÊ
   -------------------------------------------------------------------------
   - Để trống SHEET_CSV_URL  → trang dùng dữ liệu mẫu (data-mau.js).
   - Dán link Google Sheets  → trang đọc dữ liệu thật.
     Cách lấy link: Google Sheets → Tệp → Chia sẻ → Công bố lên web
     → chọn trang tính → định dạng "Giá trị được phân tách bằng dấu phẩy (.csv)".

   Hàng đầu tiên của sheet là tên cột. Tên cột được nhận diện không phân biệt
   hoa thường / dấu, ví dụ:
     Mã TTHC | Tên thủ tục | Lĩnh vực | Cơ quan công bố | Cấp thực hiện
     Mức độ DVC | Loại TTHC | Có phí | Ngày biến động | Loại biến động
   ========================================================================= */
window.APP_CONFIG = {
    SHEET_CSV_URL: "",
    TEN_DON_VI: "Tỉnh Mẫu",
    SO_DONG_MOI_TRANG: 20
};
