# Cờ Tỷ Phú dưới góc nhìn thiết kế trò chơi

Ngày khảo sát 18/12/2026. Tài liệu này phân tích các luật được công bố, những khác biệt giữa các ấn bản và nhu cầu chơi cùng bạn bè. Phạm vi gồm bản cờ bàn, một bộ Việt hóa và các chế độ của bản số. Các nguồn được liên kết dưới đây dùng để đối chiếu luật. Bố cục bàn, cảnh cảng, quân cờ và giao diện được thiết kế riêng cho Neon Arcade.

## Trước khi bắt đầu

Tên gọi Cờ Tỷ Phú ở Việt Nam bao gồm nhiều bộ luật. Ví dụ, [bản Classic G0009 của Hasbro](https://instructions.hasbro.com/en-us/instruction/monopoly-board-game-classic-game-with-storage-tray-and-larger-tokens-family-games-8) ghi 2–6 người, còn [bản Speed](https://instructions.hasbro.com/en-au/instruction/monopoly-speed-board-game-for-kids-ages-8-and-up) ghi 2–4. Giới hạn bốn người là yêu cầu của dự án arcade.

Người chơi thống nhất phiên bản, cách phân xử và điều kiện dừng trước khi chia vốn. Mỗi người có một quân và tài sản riêng. Ngân hàng phát tiền, quản lý giấy sở hữu, công trình và các khoản thu chi. Người kiêm ngân hàng phải giữ tài sản của mình riêng. Bàn cờ bổ sung hai nguồn bất định là quãng đường đi và biến cố lúc đến nơi. [Sách luật của Hasbro](https://www.hasbro.com/common/instruct/Monopoly.pdf)

## Những quyết định trong một ván

| Tình huống | Người chơi cần biết gì | Tác động chiến thuật |
| --- | --- | --- |
| Di chuyển | Xúc xắc quyết định nơi dừng. Đi qua mốc lương có thể làm thay đổi số tiền sẵn có. | Xem tuyến mà đối thủ sắp đi qua trước khi xây. |
| Đất chưa có chủ | Người đến được quyền mua trước. Khi họ từ chối, bản cổ điển mở đấu giá cho mọi người, kể cả người vừa từ chối. | Có thể chờ giá tốt hơn nhưng dễ mất mảnh quan trọng. |
| Đất có chủ | Tiền thuê tùy loại tài sản, quyền sở hữu theo nhóm và mức xây dựng. Tài sản đang thế chấp ngừng thu tiền thuê. | Tiền thuê chuyển sức mua trực tiếp giữa hai người. |
| Đủ nhóm | Các lô cùng nhóm có thể mở quyền xây. Luật xây đều hạn chế dồn vốn vào một lô. | Một lô cuối cùng có thể đáng giá hơn giá niêm yết. |
| Công trình | Xây dựng có giới hạn số lượng. Khi thiếu, có thể phải chờ hoặc đấu giá. | Hàng có hạn làm thay đổi thời điểm nâng cấp. |
| Ga, dịch vụ | Có loại tính theo số cơ sở cùng chủ và loại tính theo kết quả xúc xắc. | Cần so sánh thu nhập theo cả danh mục. |
| Giao dịch | Các bên thương lượng tài sản, tiền và quyền có thể chuyển nhượng. Công trình phải được xử lý trước khi chuyển đất trong nhóm đã xây. | Đề nghị có lợi cho cả hai vẫn có thể khiến người thứ ba vượt lên. |
| Lệ phí, thẻ và ô nghỉ | Một biến cố có thể đổi vị trí hoặc tạo ngay một khoản phải trả. Ô nghỉ miễn phí trong luật chuẩn không phát quỹ phạt. | Dự trữ tiền có giá trị ngay cả khi đang dẫn đầu. |
| Tạm ngừng di chuyển | Gieo đôi có thể cho thêm lượt, lặp quá nhiều lại bị giữ. Ghé thăm và bị giữ là hai trạng thái khác nhau. Người bị giữ vẫn có thể thu tiền và giao dịch. | Quyền di chuyển và quyền quản lý tài sản cần được phân biệt. |

Các quy tắc trên đối chiếu theo [luật cổ điển của Hasbro](https://www.hasbro.com/common/instruct/Monopoly.pdf) và [phần đấu giá, dịch vụ, xây dựng trong hướng dẫn của hãng](https://www.hasbro.com/common/documents/430e4f3f6bfd10148a8ef35124427085/D5C8066F50569047F5B2DB5AC4D7923B.pdf).

## Nhịp lượt và xác suất

Trong [luật bàn cổ điển](https://www.hasbro.com/common/instruct/Monopoly_Vintage.pdf), cần giải quyết ô vừa tới trước khi xác định có gieo tiếp hay chuyển lượt. Hai quân có thể ở cùng ô. Khi biến cố yêu cầu di chuyển, điểm đến mới có thể phát sinh giao dịch khác. Vị trí, quyền thu tiền và quyền đi tiếp vì thế thay đổi ở những thời điểm khác nhau.

Với hai xúc xắc sáu mặt công bằng, độc lập, có 36 kết quả đồng khả năng. Tổng 7 có 6 cách xuất hiện, còn tổng 2 và 12 chỉ có 1 cách mỗi tổng. Xác suất gieo đôi trong một lần là 6/36. Xác suất ba lần gieo độc lập đều ra đôi là 1/216. Đây là phép tính cho từng lần gieo, chưa tính hiệu ứng của ô đến, thẻ di chuyển, lượt bổ sung hoặc việc bị giữ. Chỉ dựa vào khoảng cách sẽ đánh giá sai tần suất ghé một khu đất trong cả ván.

## Chiến thuật khi chơi cùng bạn

- **Đầu ván** nên nhìn cả tiền còn lại sau khi mua và khả năng hoàn thành nhóm. Giữ một lô khiến người khác phải thương lượng cũng có giá trị, nhưng giữ quá nhiều lô lẻ có thể làm chậm việc xây.
- **Giữa ván** nên so giá của thỏa thuận với số tiền thuê tăng thêm cho từng bên. Trong bàn hai người, một khoản thuê 20 làm khoảng cách tiền mặt thay đổi 40. Ở bàn bốn người, hai người còn lại cũng có thể sắp đi qua lô vừa được nâng cấp.
- **Cuối ván** cần ước lượng khoản phải trả lớn nhất trên chặng trước mắt. Bán gấp tài sản đã xây thường làm giảm nguồn thu về sau. Trong ván tính tài sản khi hết giờ, phải phân biệt chi phí mua, giá bán lại và giá trị được tính điểm.

Các nhận xét trên là phân tích chiến thuật. Kết quả thực tế còn phụ thuộc vào phiên bản, thứ tự đi và cách thương lượng.

## Thiếu tiền, phá sản và kết thúc

Có nhiều tài sản vẫn có thể thiếu tiền mặt. Người mắc nợ phải huy động vốn, chẳng hạn bán công trình có chiết khấu, chuyển nhượng đất hoặc thế chấp. Chuộc tài sản có chi phí. Quyền sở hữu tài sản thế chấp và khả năng thu tiền thuê là hai việc riêng.

Khi vẫn thiếu tiền, cách xử lý phụ thuộc chủ nợ. Nợ người chơi khác có thể chuyển quyền sở hữu cho họ. Nợ ngân hàng đưa tài sản trở lại thị trường. Trong cách chơi cổ điển, ván kết thúc khi chỉ một người còn khả năng thanh toán. Một số bản rút gọn dừng sớm rồi định giá tài sản còn lại. [Quy tắc phá sản và biến thể ván ngắn](https://www.hasbro.com/common/instruct/Monopoly_Vintage.pdf) · [Bản giới hạn thời gian](https://www.hasbro.com/common/instruct/Monopoly_%281999%29.pdf)

## Các phiên bản dễ nhầm

- [Hướng dẫn Cờ Tỷ Phú Việt Nam của Foxi](https://foxi.vn/huong-dan-choi-co-ty-phu-viet-nam.html) dùng thành phố du lịch, có cách tính phí tiện ích riêng và yêu cầu quay lại lô để xây. Bộ này cũng nêu cách chơi nhanh. Nên đọc tờ hướng dẫn đúng hộp trước khi áp dụng một quy tắc.
- [ZingPlay](https://cotyphu.zingplay.com/) giới thiệu địa danh Việt Nam, biệt thự và kỹ năng nhân vật. Đây là các lựa chọn của bản số đó.
- [Marmalade](https://www.marmaladegamestudio.com/games/monopoly) cho chơi cùng thiết bị, đấu máy, chơi mạng, chọn luật nhà và chơi nhanh. [Phòng riêng](https://www.marmaladegamestudio.com/news/dont-cancel-halloween-how-to-throw-a-socially-distanced-trick-or-treat-party) dùng mã để mời bạn. Chuyền máy phù hợp khi mọi người ở cùng chỗ. Chơi mạng cần giải quyết thêm việc mất kết nối, trùng lệnh và người chơi bỏ dở.
- [Monopoly Speed](https://instructions.hasbro.com/en-au/instruction/monopoly-speed-board-game-for-kids-ages-8-and-up) dùng thời gian giới hạn cho các giai đoạn, cho phép nhiều người hành động đồng thời. Thay đổi nhịp ván có thể giảm thời gian chờ nhưng làm tăng áp lực đọc và ra quyết định.

## Luật nhà cần thống nhất trước khi mở bàn

| Câu hỏi | Mốc tham chiếu khi thảo luận |
| --- | --- |
| Từ chối mua thì có bỏ qua ô đó? | Luật chuẩn có đấu giá. Bỏ đấu giá có thể làm chậm thời điểm hình thành nhóm đất. |
| Tiền phạt có đem chia lại ở ô nghỉ? | Theo luật cổ điển, ô nghỉ không trả thưởng. Quỹ thưởng do nhóm tự đặt sẽ đưa tiền trở lại lưu thông. |
| Bị giữ có mất tiền cho thuê? | Vẫn được thu theo các điều kiện thông thường. Việc ngừng di chuyển có thể có lợi khi các tuyến phía trước đã phát triển mạnh. |
| Có thể vay tùy ý hoặc tự thêm công trình khi hết? | Ngân hàng có quy tắc thế chấp và nguồn công trình hữu hạn. Thay đổi hai điều này làm thay đổi rủi ro thiếu tiền và khả năng chặn xây. |
| Khi nào hết ván? | Thống nhất trước việc chơi đến khi còn một người, chốt theo điều kiện rút gọn của bản đang dùng hay tính tài sản vào một giờ hẹn. |

Các mốc trên dựa vào [luật Vintage và cách chơi ngắn của Hasbro](https://www.hasbro.com/common/instruct/Monopoly_Vintage.pdf). Đổi một luật có thể tác động đồng thời đến độ dài ván, giá trị của tiền mặt và mức độ chênh lệch giữa người chơi.

## Tham khảo thể loại cờ tỷ phú trực tuyến

Khảo sát ngày 18 và 22/12/2026 gồm mô tả trò chơi, hướng dẫn cộng đồng và hình ảnh công khai của các trò cờ tỷ phú cho 2–4 người. Hướng dẫn của người chơi có thể mô tả phiên bản cũ. Các mốc giá, thời gian và tỷ lệ bên dưới là của [Lantern Quays](../lantern-quays.md).

| Cơ chế thường gặp | Câu hỏi thiết kế | Lựa chọn cho Lantern Quays |
| --- | --- | --- |
| Nhiều cấp nhà, khách sạn giữ đất | Mua sớm được lợi gì, khi nào nên để dành tiền? | Mua đất hoặc xây ngay nhà 1, 2. Đi bộ qua Xuất phát mới mở nhà 3. Nâng nhà 3 lên khách sạn để giữ lô trước đối thủ. |
| Thắng bằng bộ sưu tập hoặc trọn một cạnh | Làm sao để người chơi thấy mình còn thiếu gì? | Mỗi phía có một bãi. Thanh tiến độ và sổ tài sản ghi số bãi đang giữ và số ô đã hoàn thành của dãy gần thắng nhất. |
| Mua lại khi dừng trên đất đối thủ | Một người giữ hai bãi, người khác giữ hai bãi thì sao? | Bãi vẫn đổi chủ được. Người mua trả tiền thuê và ba lần giá bãi. Với thành phố, họ trả tiền thuê và hai lần vốn đã xây. |
| Du lịch có điểm đến tự chọn | Khi chỉ thiếu một ô, có thể làm gì ngoài chờ xúc xắc? | Đặt vé ở sân bay hoặc đổi vận may lấy quyền bay. Được nhắm cả tài sản đối thủ trừ khách sạn. Ai đang giữ lô lúc đến thì nhận tiền. |
| Chọn nơi tăng tiền thuê | Người cần xây nốt một nhà có làm gì được ở ô lễ hội? | Nhận thưởng, tổ chức lễ hội để tăng tiền thuê, hoặc trả phí đưa thuyền thợ tới nâng một cấp nhà ở dãy mình đã có bãi. |
| Thiếu tiền, bán tài sản, phá sản | Người thua sớm phải chờ các bạn bao lâu? | Thu về 75% vốn, bán ít lô nhất đủ trả. Hết tài sản vẫn được tiếp tục, có thể gây dựng lại nhờ lương qua đích. |

### Vì sao bỏ mốc 12 vòng

Ở bản đầu, trong 25.000 ván máy cho mỗi số ghế, tỷ lệ thắng bằng trọn một cạnh chỉ khoảng 0,10–0,12%. Hầu hết các ván dừng để đếm tiền trước khi người chơi có cơ hội hoàn thành dãy.

Bản thử có bốn bãi và ba cấp nhà vẫn cho phép thắng bằng ba nhóm màu. Máy kết thúc theo đích này ở khoảng 55% ván hai người, 64% ván ba người và 66% ván bốn người. Vì vậy bản hiện tại chỉ có **hai cách thắng trên bàn**.

- **Bốn bãi biển** cần đồng thời giữ Hạ Long, Vịnh Ngọc, Nice và Rio. Mỗi bên bàn có đúng một bãi và bãi không xây nhà.
- **Trọn một dãy** cần bãi và ít nhất nhà 1 ở tất cả các thành phố cùng cạnh. Đất chưa xây không được tính. Đủ nhóm màu vẫn giúp thu gấp đôi tiền thuê.

Ví dụ, nếu đã có Vịnh Ngọc, nhà ở Bali, Manila, Kobe và một lô trống ở Tokyo, người chơi cần xây nhà ở Tokyo. Họ có thể đi bộ tới đó, đặt vé bay, hoặc gọi thuyền thợ khi gặp lễ hội. Nếu đang giữ ba bãi và đủ tiền mua lại bãi thứ tư thì chuyến bay tới bãi đối thủ có thể kết thúc ván nhanh hơn.

### Giá đất, nhịp chơi và thời gian chờ

Bàn có 32 ô, gồm 18 thành phố, bốn bãi, bốn ô cơ hội, hai ô thuế, Xuất phát, sân bay, đảo và lễ hội. Mỗi người có 2.000.000 lúc bắt đầu. Cùng một lô giá 150.000 có chi phí và tiền thuê như sau, trước khi tính nhóm màu và lễ hội.

| Cấp | Tổng vốn | Tiền thuê |
| --- | ---: | ---: |
| Đất | 150.000 | 50.000 |
| Nhà 1 | 300.000 | 150.000 |
| Nhà 2 | 450.000 | 250.000 |
| Nhà 3 | 600.000 | 400.000 |
| Khách sạn | 900.000 | 650.000 |

Chỉ phải trả phần vốn tăng thêm khi nâng cấp. Đi bộ qua Xuất phát nhận 500.000. Bay mất 50.000 và không tính là qua đích. Nút ở ô Cơ hội cho xem trước khoản được hoặc mất để cân nhắc đặt vé. Bãi giá 200.000, tiền thuê mỗi bãi tăng từ 50.000 lên 100.000 và 200.000 khi giữ lần lượt một, hai và ba bãi.

Một lượt luôn có hai thao tác, gieo rồi quyết định. Mỗi vòng đổi người mở lượt. Quân nhảy từng ô trong lượt di chuyển dài 2,35 giây, bao gồm 0,75 giây tung xúc xắc. Giao dịch hiện trong 1,15 giây. Khi chơi chung máy, máy đánh dấu quyết định trong 0,85 giây để người xem kịp đọc.

- **Chung máy** chơi tới khi đạt một trong hai đích. Sau 20 phút chơi và khi vòng đầu đã xong, người chơi có thêm lựa chọn chốt sổ theo tài sản trước một lần gieo. Có thể bỏ qua và tiếp tục. Thời gian xem sổ, xem hướng dẫn hoặc tạm dừng không tính vào 20 phút.
- **Phòng riêng** cho 20 giây để gieo và 20 giây để quyết định. Máy đi thay khi hết hạn. Phòng giữ giới hạn 20 phút để quản lý chi phí máy chủ. Máy quyết định nốt nếu vừa gieo. Nếu chưa ai đạt đích, người giàu nhất thắng, kể cả đồng hạng. Mốc 720 thao tác chỉ để giới hạn lịch sử phát lại trên mạng. [Giao thức phòng](../online-tables.md#lantern-quays-private-rooms) ghi rõ cách nối lại ván.

### Kết quả chơi thử bằng máy ngày 25/12/2026 (luật v3)

Chạy `cargo run --release -p core-wasm --example quays_balance` với 25.000 hạt giống từ 1 đến 25.000 cho từng số ghế. Các ghế dùng cùng chiến thuật máy trong `crates/quays`. Một vòng gồm một lượt của mỗi ghế. Cột 90% cho biết số vòng mà 90% số ván đã kết thúc.

| Số ghế | Bốn bãi | Trọn dãy | Chạm 720 thao tác | Số vòng trung vị | Mốc 90% |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 2 | 67,04% | 32,96% | 0,00% | 29 | 52 |
| 3 | 55,80% | 44,19% | 0,00% | 31 | 51 |
| 4 | 50,62% | 49,24% | 0,14% | 31 | 51 |

| Số ghế | Ghế 1 | Ghế 2 | Ghế 3 | Ghế 4 | Số chuyến bay mỗi ván | Số lần mua lại mỗi ván |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 2 | 50,11% | 49,89% | | | 6,50 | 1,66 |
| 3 | 34,28% | 33,90% | 31,83% | | 10,10 | 3,38 |
| 4 | 25,19% | 26,34% | 24,64% | 23,83% | 13,41 | 6,45 |

Mỗi ván đóng góp một phần thắng, chia đều nếu có đồng hạng. Ở bàn ba người, ghế đầu hơn ghế cuối 2,45 điểm phần trăm. Ở bàn bốn người, trung bình mỗi ván có 4,07 khách sạn mới và chỉ 0,08 chuyến thuyền thợ. Cần theo dõi thêm lợi thế ghế và mức độ dễ nhận ra lựa chọn thuyền thợ.

Mô phỏng đếm lượt, không chạy đồng hồ 20 phút và không đo thời gian suy nghĩ của người thật. Một ván bốn người đi đủ 32 vòng có 128 lượt. Nếu mỗi lượt mất 10 giây thì ván đó mất 21 phút 20 giây, nên một phòng có bốn người thật vẫn có thể phải chốt theo tài sản. Tỷ lệ chạm 720 thao tác không cho biết tỷ lệ hết giờ.
