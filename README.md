# Máy đọc ebook — Chrome Extension (v1.1.0)

Tiện ích mở rộng cho Chrome (Manifest V3) hỗ trợ đọc sách điện tử dạng sách mở hai trang, **dịch sang tiếng Việt** (song ngữ hoặc chỉ tiếng Việt) và **đọc to tiếng Việt** bằng giọng thiết bị, 8 giọng Piper offline miễn phí, hoặc API TTS tương thích OpenAI.

## Tính năng chính

- **Đọc đa định dạng**: EPUB, TXT, HTML, Markdown (mở tệp, kéo thả hoặc dán văn bản trực tiếp).
- **Trình bày dạng sách mở**: 2 trang trên màn hình rộng, 1 trang trên màn hình hẹp, mục lục, tự động nhớ vị trí đang đọc.
- **Dịch sang tiếng Việt (`Dịch VI`)**:
  - 3 nguồn dịch: **Google Dịch miễn phí** (tự nhận diện ngôn ngữ), **MyMemory miễn phí**, hoặc **API AI tương thích OpenAI** (`chat/completions`).
  - Hỗ trợ ngôn ngữ gốc: Anh, Nhật, Hàn, Trung (giản/phồn thể), Pháp, Đức, Tây Ban Nha, Nga.
  - 2 chế độ hiển thị: **Song ngữ (gốc + Việt)** hoặc **Chỉ tiếng Việt**.
  - Tùy chọn **Đọc to bản dịch tiếng Việt** (kết hợp trực tiếp với TTS tiếng Việt).
  - Bộ nhớ đệm RAM (tối đa 2.000 câu) giúp lật trang mượt và không gọi API lặp lại.
- **8 giọng đọc tiếng Việt miễn phí tải về máy (IndexedDB)**:
  - `rhasspy/piper-voices` (MIT): **Vais1000**, **25hours**, **Vivos**.
  - `CakeByVPBank/piper-pgl-v4-vi_VN-version39_epoch39` (MIT, tải 1 lần dùng chung): **Ngọc Lan** (nữ Bắc), **Minh Anh** (nữ Bắc), **Quang Huy** (nam Bắc), **Thu Hà** (nữ Bắc), **Yến Nhi** (nữ Nam).
  - Hỗ trợ thêm giọng Piper tùy chỉnh bằng đường dẫn `.onnx` và **API TTS tương thích OpenAI**.
- **Điều khiển tiện lợi**: hẹn giờ tắt, chỉnh cỡ chữ, tốc độ đọc (`0,6×` – `2,0×`), phím tắt (`Space` phát/tạm dừng, `←`/`→` lật trang, `Shift + ←`/`→` chuyển chương).

## Cài đặt trên Chrome

1. Mở `chrome://extensions`.
2. Bật **Developer mode** (Chế độ dành cho nhà phát triển) ở góc trên bên phải.
3. Bấm **Load unpacked** (Tải tiện ích đã giải nén).
4. Chọn thư mục `chrome-extension`.
5. Ghim biểu tượng **Máy đọc ebook** lên thanh công cụ Chrome.

## Thiết lập thư viện Piper offline (`lib/`)

Do chính sách bảo mật của Chrome Extension Manifest V3 chặn nạp script/Worker từ CDN ngoài, runtime ONNX Runtime Web và Piper WASM cần được đặt cục bộ trong thư mục `lib/`. Nếu thư mục `lib/` chưa có đủ 6 tệp, chạy PowerShell sau tại thư mục dự án:

```powershell
$lib = ".\lib"
New-Item -ItemType Directory -Force -Path $lib | Out-Null

$files = @(
  @{ url = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.18.0/dist/ort.min.js"; out = "ort.min.js" },
  @{ url = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.18.0/dist/ort-wasm.wasm"; out = "ort-wasm.wasm" },
  @{ url = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.18.0/dist/ort-wasm-simd.wasm"; out = "ort-wasm-simd.wasm" },
  @{ url = "https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize.js"; out = "piper_phonemize.js" },
  @{ url = "https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize.wasm"; out = "piper_phonemize.wasm" },
  @{ url = "https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize.data"; out = "piper_phonemize.data" }
)

foreach ($f in $files) {
  Invoke-WebRequest -Uri $f.url -OutFile (Join-Path $lib $f.out) -UseBasicParsing
}
```

## Cấu trúc dự án

- `manifest.json`: cấu hình Chrome Extension Manifest V3 (`v1.1.0`)
- `background.js`: mở tab đọc sách (hoặc chuyển về tab đang mở sẵn)
- `index.html`, `style.css`: giao diện đọc sách, mục lục, bảng tùy chỉnh giọng và dịch
- `app.js`: đọc EPUB/TXT/HTML/Markdown, chia trang, tích hợp dịch và đọc to
- `translate.js`: module dịch sang tiếng Việt (Google Dịch, MyMemory, OpenAI-compatible AI)
- `tts.js`: quản lý 8 giọng Piper tiếng Việt miễn phí (cache IndexedDB) và API TTS
- `piper-worker.js`: Web Worker cục bộ chạy ONNX Runtime Web và bộ phiên âm Piper
- `jszip.min.js`: giải nén EPUB
- `icons/`: biểu tượng tiện ích (16px, 48px, 128px)
- `lib/`: runtime ONNX Runtime Web & Piper WASM cục bộ
