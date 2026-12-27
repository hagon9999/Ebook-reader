# Chính sách quyền riêng tư / Privacy Policy — Máy đọc ebook

*Cập nhật lần cuối: 26/12/2026*

## Tiếng Việt

**Máy đọc ebook** tôn trọng quyền riêng tư của người dùng và hoạt động ưu tiên cục bộ (local-first) ngay trên trình duyệt của bạn.

1. **Dữ liệu lưu cục bộ**
   - Sách đã mở, vị trí đọc, đánh dấu trang, từ vựng đã lưu, tùy chọn giao diện, cache bản dịch và các model giọng đọc Piper (`.onnx`) đều được lưu cục bộ trong `chrome.storage` và `IndexedDB` trên thiết bị của bạn.
   - Tác giả không vận hành máy chủ riêng để thu thập, theo dõi hay lưu trữ sách hoặc lịch sử đọc của bạn.

2. **Quyền của tiện ích mở rộng**
   - `storage`: lưu cài đặt, tủ sách cục bộ, từ vựng và tiến độ đọc.
   - `contextMenus`: tạo mục chuột phải *"Đọc đoạn này trong Máy đọc ebook"* để gửi đoạn văn bạn tự chọn sang tab đọc sách.

3. **Kết nối mạng tùy chọn (chỉ chạy khi bạn chủ động bật/sử dụng)**
   - **Tải giọng đọc Piper** (`huggingface.co`): chỉ kết nối khi bạn bấm tải giọng đọc tiếng Việt miễn phí về máy để dùng offline.
   - **Dịch văn bản** (`translate.googleapis.com`, `api.mymemory.translated.net`): chỉ gửi đoạn văn bản cần dịch khi bạn bật chế độ dịch hoặc bấm đúp tra từ.
   - **API AI / TTS tùy chỉnh** (ví dụ OpenAI, endpoint tương thích OpenAI, hoặc Ollama cục bộ): chỉ gửi văn bản tới địa chỉ API do chính bạn nhập và cấu hình cùng API key của bạn.
   - **Phông chữ giao diện** (`fonts.googleapis.com` / `fonts.gstatic.com`): tải CSS/phông chữ hiển thị.

4. **Ủng hộ tự nguyện**
   - Các thông tin MoMo / PayPal trong mục *Ủng hộ* hoàn toàn mang tính tự nguyện, không bắt buộc để mở khóa bất kỳ tính năng nào.

5. **Liên hệ**
   - Mọi thắc mắc về quyền riêng tư, vui lòng liên hệ qua repo GitHub của dự án: `https://github.com/hagon9999/Ebook-reader`

---

## English

**Máy đọc ebook** is a local-first ebook reader Chrome extension that respects user privacy.

1. **Local Data Storage**
   - Opened books, reading positions, bookmarks, saved vocabulary, reader settings, translation cache, and downloaded Piper voice models (`.onnx`) are stored locally on your device via `chrome.storage` and `IndexedDB`.
   - The developer does not operate any server to collect, track, or store your books or reading activity.

2. **Permissions**
   - `storage`: saves your settings, local library, bookmarks, vocabulary, and reading progress.
   - `contextMenus`: adds a right-click menu item (*"Đọc đoạn này trong Máy đọc ebook"*) to send user-selected text to the reader tab.

3. **Optional Network Requests (user-initiated only)**
   - **Voice Model Downloads** (`huggingface.co`): contacted only when you choose to download a Piper voice model for offline TTS.
   - **Translation** (`translate.googleapis.com`, `api.mymemory.translated.net`): sends only the text being translated when you enable translation or double-click a word to look it up.
   - **Custom AI / TTS APIs** (e.g., OpenAI-compatible endpoints or local Ollama): sends text strictly to the endpoint and API key that you explicitly configure.
   - **Web Fonts** (`fonts.googleapis.com` / `fonts.gstatic.com`): loads UI typography stylesheets.

4. **Voluntary Donations**
   - Donation options (MoMo / PayPal) are strictly voluntary and are not required to unlock any features.

5. **Contact**
   - For privacy questions, please open an issue on the project repository: `https://github.com/hagon9999/Ebook-reader`
