<p align="center"><img src="public/icon.svg" width="96" alt="SaiFah DL"></p>

<h1 align="center">SaiFah DL ⚡ สายฟ้า</h1>

<p align="center">
โปรแกรมช่วยดาวน์โหลดฟรีสำหรับ Windows และ Mac: โหลดไฟล์แบบหลายการเชื่อมต่อ โหลดวิดีโอจาก YouTube และเว็บอื่นๆ และมีปุ่ม “ดาวน์โหลดวิดีโอนี้” บนทุกวิดีโอ<br>
A free download manager for Windows and macOS: multi-connection downloads, YouTube & video-site downloads, and a “download this video” button on every video.
</p>

<p align="center"><a href="#english">English</a> · <a href="LICENSE">MIT License</a></p>

---

## ความสามารถ

| | |
|---|---|
| ⚡ **โหลดเร็วด้วยหลายการเชื่อมต่อ** | แบ่งไฟล์เป็นส่วนๆ โหลดพร้อมกันสูงสุด 32 การเชื่อมต่อ ส่วนไหนเสร็จก่อนจะแบ่งงานจากส่วนที่ยังเหลือเยอะมาช่วยโหลด |
| ⏯️ **หยุด/ทำต่อได้** | โหลดต่อจากจุดเดิมได้แม้ปิดเครื่องไปแล้ว ถ้าเน็ตหลุดจะลองใหม่ให้เอง |
| 🎬 **YouTube และเว็บวิดีโอ** | YouTube, Facebook, TikTok, X, Vimeo ฯลฯ เลือกความละเอียดได้ถึง 4K หรือโหลดเฉพาะเสียงเป็น MP3 (ใช้ [yt-dlp](https://github.com/yt-dlp/yt-dlp)) |
| 🟢 **ปุ่มบนวิดีโอ** | ส่วนขยายสำหรับ Edge/Chrome แสดงปุ่ม “ดาวน์โหลดวิดีโอนี้” บนวิดีโอทุกเว็บ พร้อมรายการความละเอียดให้เลือก |
| 📺 **สตรีม HLS (.m3u8)** | โหลดวิดีโอแบบสตรีม รวมถึงแบบเข้ารหัส AES-128 แล้วรวมเป็นไฟล์ MP4 ไฟล์เดียว |
| 🧲 **ดักการดาวน์โหลด** | กดดาวน์โหลดในเบราว์เซอร์แล้วไฟล์มาเข้าแอปเอง ส่งคุกกี้มาด้วย จึงโหลดไฟล์ที่ต้องล็อกอินได้ |
| 📺 **เว็บวิดีโอ** | บันทึกเว็บวิดีโอหรือช่อง YouTube ไว้เป็นแท็บ (สูงสุด 10 เว็บ) เปิดแล้วเห็นคลิปล่าสุดเป็นภาพพร้อมชื่อ คลิปใหม่มีป้าย **ใหม่** คลิปที่เคยโหลดมีป้าย **✓ โหลดแล้ว** กดโหลดได้จากการ์ดเลย |
| 🌐 **ดึงไฟล์จากหน้าเว็บ** | ใส่ลิงก์หน้าเว็บ โปรแกรมจะแสดงไฟล์ทั้งหมดในหน้านั้น (วิดีโอ เพลง รูป เอกสาร ไฟล์บีบอัด โปรแกรม) ติ๊กเลือกแล้วโหลดทีเดียว |
| 🚫 **ไม่แสดงโฆษณา** | กรองรูปโฆษณา แบนเนอร์ และวิดีโอโฆษณาออกจากรายการเว็บวิดีโอ ดึงจากเว็บ และปุ่มบนวิดีโอ |
| 🗂️ **จัดหมวดหมู่อัตโนมัติ** | แยกโฟลเดอร์วิดีโอ / เพลง / เอกสาร / โปรแกรม … มีคิว และจำกัดความเร็วได้ |

## ติดตั้งบน Windows

ต้องมี **Windows 10/11** และ **[Node.js](https://nodejs.org) 20 ขึ้นไป** (`winget install OpenJS.NodeJS.LTS`)

1. กดปุ่มเขียว **Code → Download ZIP** แล้วแตกไฟล์ไว้ในโฟลเดอร์ที่ต้องการ (หรือใช้ `git clone`)
2. ดับเบิลคลิก **`install.cmd`**
   - ดาวน์โหลด yt-dlp และติดตั้ง ffmpeg ให้อัตโนมัติ
   - สร้างไอคอนบนเดสก์ท็อปและในเมนู Start
   - ตั้งให้เปิดเองเบื้องหลังตอนเปิดเครื่อง (ไม่ต้องการ: รัน `install.cmd -NoStartup`)
3. เปิด **SaiFah DL** จากไอคอน

## ติดตั้งบน Mac (MacBook / iMac)

ต้องมี **macOS 11 ขึ้นไป** (ใช้ได้ทั้งชิป Apple M1–M4 และ Intel)

1. กดปุ่มเขียว **Code → Download ZIP** แล้วดับเบิลคลิกไฟล์ zip ให้แตกออก ย้ายโฟลเดอร์ไปไว้ที่ที่จะไม่ลบทิ้ง (เช่น โฟลเดอร์ Documents)
2. ในโฟลเดอร์นั้น **คลิกขวาที่ `install.command` → Open → Open** (ครั้งแรกต้องคลิกขวา เพราะ Mac จะเตือนว่าไฟล์มาจากอินเทอร์เน็ต)
   - ถ้ายังไม่มี Node.js ตัวติดตั้งจะเปิดหน้า nodejs.org ให้ ติดตั้งตัว LTS แล้วทำข้อ 2 อีกครั้ง
   - ดาวน์โหลด yt-dlp และ ffmpeg ให้อัตโนมัติ
   - สร้างแอป **SaiFah DL** ใน Launchpad และตั้งให้เปิดเองเบื้องหลังตอนล็อกอิน (ไม่ต้องการ: `bash install.command --no-startup`)
3. เปิด **SaiFah DL** จาก Launchpad หรือ Spotlight (⌘ + Space แล้วพิมพ์ SaiFah)

ส่วนขยายใช้กับ **Chrome, Edge หรือ Brave** บน Mac ได้ (Safari ยังไม่รองรับ) · ถอนการติดตั้ง: ดับเบิลคลิก `uninstall.command`

### ติดตั้งส่วนขยายเบราว์เซอร์ (ปุ่ม “ดาวน์โหลดวิดีโอนี้”)
ในแอปกด **ตั้งค่า → ติดตั้งใน Edge / ติดตั้งใน Chrome** แอปจะเปิดหน้าส่วนขยายให้ จากนั้น:
1. เปิด **Developer mode / โหมดนักพัฒนา**
2. กด **Load unpacked** (ใน Edge ภาษาไทยชื่อปุ่ม “โหลดและแยกออก”)
3. เลือกโฟลเดอร์ **`extension`** ในโฟลเดอร์แอป

## วิธีใช้
- **เพิ่มลิงก์:** กด **เพิ่มลิงก์** หรือ `Ctrl+V` ในหน้าต่างแอป หรือลากลิงก์มาวาง ใส่ได้หลายลิงก์พร้อมกัน
- **เว็บวิดีโอ:** กด **เว็บวิดีโอ** ใส่ลิงก์หน้ารวมคลิป (เช่น หน้าคลิปใหม่ล่าสุด หรือช่อง YouTube) กด **โหลดรายการ** แล้วกด **☆ บันทึก** เป็นแท็บ ครั้งต่อไปกดแท็บหรือชื่อเว็บที่แถบซ้าย คลิปที่เพิ่มขึ้นจะอยู่บนสุดพร้อมป้าย **ใหม่**
- **ดึงจากเว็บ:** กด **ดึงจากเว็บ** (`Ctrl+G`) ใส่ลิงก์หน้าเว็บ กด **ค้นหาไฟล์** แล้วเลือกตามประเภทหรือติ๊ก **เลือกทั้งหมด** แล้วกด **ดาวน์โหลดที่เลือก** · กด **☆ บันทึก** เก็บเว็บที่เข้าบ่อยไว้ได้ 10 เว็บ กดชื่อเว็บเพื่อค้นหาไฟล์ทันที เว็บจะเปิดเป็นแท็บใหม่ใน Chrome ด้วย (กด **🌐 เปิดใน Chrome** ก็ได้)
- **YouTube:** วางลิงก์คลิปแล้วเลือกคุณภาพ หรือกดปุ่มเขียวบนวิดีโอในเบราว์เซอร์
- **ถ้า YouTube โหลดไม่ได้กะทันหัน:** กด **ตั้งค่า → อัปเดต yt-dlp** (YouTube เปลี่ยนระบบบ่อย)
- **ปุ่มลัด:** `Ctrl+N` เพิ่มลิงก์ · `Delete` ลบ · `Ctrl+A` เลือกทั้งหมด · ดับเบิลคลิกเพื่อเปิดไฟล์
- ไฟล์เก็บที่ `Downloads\SaiFahDL\<หมวด>` (เปลี่ยนได้ในตั้งค่า)
- ถอนการติดตั้ง: Windows: Settings → Apps → SaiFah DL · Mac: `uninstall.command`

## อัปเดตเวอร์ชันใหม่
เมื่อมีเวอร์ชันใหม่ จะมีปุ่ม **อัปเดต** (มีจุดแดง) ขึ้นบนแถบเครื่องมือ กดแล้วกด **อัปเดตตอนนี้** โปรแกรมจะดาวน์โหลด ติดตั้ง และรีสตาร์ตเอง รายการที่โหลดค้างอยู่จะโหลดต่อให้
ตรวจเองได้ที่ **ตั้งค่า → ตรวจหาอัปเดต** ส่วนขยายในเบราว์เซอร์จะอัปเดตตามแอปให้อัตโนมัติ

### สำหรับผู้ดูแลโปรเจกต์: ปล่อยเวอร์ชันใหม่
```
.\release.ps1 1.3.0 "สิ่งที่เปลี่ยนในเวอร์ชันนี้"
```
สคริปต์จะเปลี่ยนเลขเวอร์ชัน รันชุดทดสอบ คอมมิต ติดแท็ก push และสร้าง GitHub Release ให้ ผู้ใช้ทุกคนจะเห็นปุ่มอัปเดตภายในประมาณ 12 ชั่วโมง

## ข้อจำกัด
- เว็บที่ป้องกันด้วย DRM (Netflix, Disney+, Prime Video ฯลฯ) โหลดไม่ได้ และจะไม่รองรับ
- วิดีโอถ่ายทอดสด (live) ยังไม่รองรับ
- รองรับ Windows และ macOS (ส่วนขยายใช้ได้กับ Chrome/Edge/Brave ไม่รองรับ Safari)

## ⚖️ การใช้งานอย่างรับผิดชอบ
โปรแกรมนี้ทำมาเพื่อโหลดไฟล์ที่คุณมีสิทธิ์ใช้งาน เช่น ไฟล์สาธารณะ ผลงานของคุณเอง หรือคลิปที่เจ้าของอนุญาตให้ดาวน์โหลด
การโหลดวิดีโอจาก YouTube อาจขัดกับข้อกำหนดการใช้งานของ YouTube โปรดเคารพลิขสิทธิ์ของผู้สร้างผลงาน และอย่านำไฟล์ไปเผยแพร่ต่อโดยไม่ได้รับอนุญาต
ผู้พัฒนาไม่รับผิดชอบต่อการนำไปใช้ในทางที่ผิด

---

<a id="english"></a>

## English

**SaiFah DL** (“lightning” in Thai) is a free, open-source download manager for Windows and macOS, built with plain Node.js (no npm dependencies).

**Features**
- Multi-connection segmented downloads (up to 32), with dynamic splitting: free connections take over half of the largest remaining part
- Pause/resume, which survives restarts; automatic retries; queue; global speed limit; files sorted into folders by type
- YouTube and 1000+ video sites via [yt-dlp](https://github.com/yt-dlp/yt-dlp): pick 4K/1080p/720p/… or audio-only MP3
- HLS (`.m3u8`) streams, including AES-128-encrypted ones, merged into a single file (remuxed to MP4 when ffmpeg is present)
- Video sites: save up to 10 video sites or YouTube channels as tabs; see their latest clips as cards with thumbnails, new clips flagged "ใหม่" and already-downloaded ones flagged "✓ โหลดแล้ว"
- Grab from a web page (Ctrl+G): list every file a page links to, filter by type, tick and download them all at once
- Edge/Chrome extension: catches browser downloads (with cookies) and puts a floating **download this video** button with a quality menu on every video

**Install**
1. Install [Node.js](https://nodejs.org) 20+.
2. Download this repo (Code → Download ZIP) and extract it.
3. Double-click `install.cmd`. It fetches yt-dlp (official release) and ffmpeg (via winget), then creates Start menu and desktop shortcuts plus a start-with-Windows entry (skip that entry with `-NoStartup`).
   **macOS:** extract the ZIP, then right-click `install.command` → Open. It installs Node.js (via Homebrew, or points you to nodejs.org), yt-dlp and ffmpeg, adds **SaiFah DL** to ~/Applications and a login item (skip with `bash install.command --no-startup`). Remove with `uninstall.command`.
4. To get the browser extension: in the app, open Settings → *Install in Edge / Chrome*, turn on Developer mode, click **Load unpacked** and choose the `extension` folder.

**Updates:** the app checks this repo's GitHub Releases and shows an **อัปเดต (Update)** button when a newer version exists; one click downloads, installs and restarts. The browser extension reloads itself to match. Maintainers publish with `.\release.ps1 1.3.0 "notes"`.

**Limitations:** DRM-protected services (Netflix, Disney+, …) are not supported, and live streams are not supported yet. Windows and macOS (the extension works in Chrome, Edge and Brave; Safari is not supported).

**Responsible use:** only download content you have the right to download. Downloading from YouTube may violate YouTube’s Terms of Service. Respect creators’ copyright.

### Development
```
npm start          # run the app (opens the window)
node test/e2e.js           # end-to-end tests: segmented download, pause/resume, SHA-256, HLS + AES-128, security checks
node test/update-test.js   # self-update against a fake GitHub release
```
Layout: `src/engine.js` download engine · `src/tools.js` yt-dlp/ffmpeg helpers · `src/server.js` local API on `127.0.0.1:9615` (only the app page and browser extensions are allowed to call it) · `public/` app UI · `extension/` browser extension.

License: [MIT](LICENSE)
