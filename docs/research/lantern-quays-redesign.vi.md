# Lantern Quays · Kế hoạch ngày 25/12/2026

## Mục tiêu

Bạn mới vào phòng có thể tự tìm luật, biết mình đang chờ ai, so sánh số tiền trả ngay với tiền thuê trong tương lai và hiểu vì sao ván kết thúc. Ưu tiên nhóm bạn chơi trên điện thoại theo lựa chọn của chủ sản phẩm. Cần kiểm chứng với người chơi thật.

Phạm vi gồm trải nghiệm chung máy và phòng riêng. Giữ nguyên hai đường thắng, giá đất, điểm, giới hạn thời gian của phòng và chế độ giảm chuyển động. Đổi sang luật v3 vì bán ít lô nhất có thể làm thay đổi kết quả phát lại. Không thêm theo dõi người chơi.

## Bằng chứng và tiêu chí nghiệm thu

Mốc so sánh là [PR 220](https://github.com/KaneNguyen03/retro-wasm-arcade/pull/220) tại `53c642a`, ảnh Chromium, hai bài review của chủ repo và bản tích hợp với `b35837e` (494.208 byte gzip). Những nhận xét về mức độ dễ hiểu là giả thuyết cho đến khi có người chơi thử.

| Thứ tự | Người phụ trách | Vấn đề và điều kiện qua bước |
| --- | --- | --- |
| 1 | Kỹ thuật | Gộp thay đổi của cả hai game, sinh lại giao thức. Phòng vắng kết thúc sau thời gian quay lại. Mỗi ván giữ đủ chỗ cho mức ghi đã đo. Kiểm tra cả bàn bài với D1 cục bộ. |
| 2 | Thiết kế và client | Mở luật ở phòng chờ và trong ván. Hiện rõ lượt, thời gian thật và chi phí. Chốt sổ cần xác nhận, mặc định chơi tiếp. Nút từ 44 px, hai ngôn ngữ. |
| 3 | Mỹ thuật | Bưu thiếp du lịch ven vịnh. Kiểm tra hình khối đảo, thuyền và hướng đi ngay trên canvas. Màu người chơi có dấu hiệu phụ. Bỏ quầng sáng tốn tài nguyên. |
| 4 | QA | Kiểm tra vào phòng, mất kết nối, mua đất, xây, bay, bán bắt buộc, hai kiểu thắng và hết giờ. Đọc ảnh ở bốn cỡ. Kiểm tra kích thước dưới 520.000 byte gzip và 1.200.000 byte thô. |
| 5 | Review | Review code và bảo mật độc lập, xử lý phản hồi. Chỉ chủ repo phát hành đồng bộ client và Worker sau khi CI đúng commit đạt. |

## Chọn hình ảnh

**Đã chốt ngày 25/12/2026.** Chủ sản phẩm chọn duy nhất một phong cách là truyện tranh viền đậm dạng 3D, mã 01 trong [bảng so sánh 20 phong cách](lantern-quays-art.vi.md). Bản trước ghép thêm giấy cắt lớp và minh họa nhân vật đã bị bỏ.

| Quy ước | Cách áp dụng |
| --- | --- |
| Khối thật | Ô đất, nhà, quân cờ, đảo, mây, thuyền, xúc xắc và đồng xu đều là khối 3D, che khuất nhau theo chiều sâu. |
| Viền mực | Cùng một màu nâu đen. Đường bao ngoài đậm, cạnh gấp bên trong mảnh bằng một nửa. |
| Tô bóng | Ba mức sáng tách bạch, không chuyển màu. Đèn chiếu từ phía trên bên trái. |
| Bóng đổ | Mỗi vật đứng trên ô đổ một bóng cứng cùng hướng. |
| Màu | Tông chiều ấm: trời kem, nước xanh ngọc dịu, sàn gỗ, đá nâu xám. Màu đậm chỉ dành cho bốn quân, nút chính và ô đang đứng. |
| Chuyển cảnh | Máy quay xoay, hạ thấp và phóng tới quân trong 0,7 giây, rồi bay ngược khi về toàn cảnh. Chế độ giảm chuyển động thì cắt thẳng. |
| Nút và thẻ | Có cạnh dày bên dưới, cùng màu mực với bàn chơi. |

Bốn quân là ếch, mèo, bói cá và trâu để phân biệt bằng hình bóng, không chỉ bằng màu. Trời và mặt nước là nền phẳng. Mọi hình đều tự thiết kế và vẽ bằng code.

Ảnh mẫu đặt ba ô lớn trước vịnh nên ván đấu có hai góc nhìn. Khi quân đi và khi chọn giao dịch, màn hình bám theo quân ở cận cảnh. Khi đến lượt gieo, chọn ô để bay hay mở hội, hoặc bấm nút bản đồ, màn hình hiện cả bàn 32 ô.

Trước đó đã cân nhắc bản đồ tuyến tàu, mô hình gỗ, bưu thiếp du lịch, họa tiết gốm ven biển, vé phà, tranh lụa và bảng hiệu chợ cá. Bản thử đầu dùng bưu thiếp vì mảng màu lớn dễ vẽ bằng hình học, tách tầng nhìn được ở cỡ nhỏ và có chỗ cho tên địa danh. Rủi ro chính là chữ chìm trên nước sáng và đảo lẫn vào các ô. Đọc ảnh khi bàn đông quân và khi tắt chuyển động để kiểm chứng.

## Thử với người chơi trước phát hành

Mời năm người chưa biết luật, chia đều giữa hai hướng màn hình nếu có thể. Đưa máy ở màn chọn chỗ, không gợi ý. Ghi riêng lần đầu tìm luật, dự đoán số dư sau khi mua, nhận biết khi nào đến lượt và cách xem ai thắng. Mục tiêu đề xuất là ít nhất bốn người tự hoàn tất từng việc và không ai vô tình chốt sổ. Ghi nhận từng chỗ phải trợ giúp. Không suy ra kết quả này từ các lượt bot.

Nếu phát sinh lỗi, giữ bản cũ đồng bộ ở cả hai phía. [Quy trình phát hành và khôi phục](../online-tables.md#lantern-quays-private-rooms) áp dụng cả khi chỉ một phía có lỗi.
