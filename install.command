#!/bin/bash
# SaiFah DL installer for macOS.
# Double-click this file in Finder (first time: right-click > Open), or run:  bash install.command
#   --no-startup   don't start SaiFah DL automatically when you log in
set -u
cd "$(dirname "$0")" || exit 1
APP_DIR="$(pwd)"
STARTUP=1
[ "${1:-}" = "--no-startup" ] && STARTUP=0
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

say() { printf '\n\033[1;32m%s\033[0m\n' "$1"; }
warn() { printf '\033[1;33m%s\033[0m\n' "$1"; }

say "ติดตั้ง SaiFah DL ⚡ สำหรับ Mac"
# files downloaded from the internet are marked "quarantined"; clear that for the app folder
xattr -dr com.apple.quarantine "$APP_DIR" 2>/dev/null

# 1) Node.js
NODE="$(command -v node || true)"
if [ -z "$NODE" ] && command -v brew >/dev/null; then
  say "กำลังติดตั้ง Node.js ด้วย Homebrew..."
  brew install node && NODE="$(command -v node || true)"
fi
if [ -z "$NODE" ]; then
  warn "ต้องติดตั้ง Node.js ก่อน: เปิดหน้า nodejs.org ให้แล้ว ดาวน์โหลดตัว LTS ติดตั้ง แล้วดับเบิลคลิก install.command อีกครั้ง"
  open "https://nodejs.org/en/download"
  read -r -p "กด Enter เพื่อปิด" _; exit 1
fi
echo "Node.js: $("$NODE" --version) ($NODE)"

# 2) yt-dlp (for YouTube and other video sites)
mkdir -p bin
if [ ! -x bin/yt-dlp ]; then
  say "กำลังดาวน์โหลด yt-dlp..."
  if curl -fL --progress-bar -o bin/yt-dlp.tmp "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos"; then
    mv bin/yt-dlp.tmp bin/yt-dlp && chmod +x bin/yt-dlp
  else
    rm -f bin/yt-dlp.tmp; warn "ดาวน์โหลด yt-dlp ไม่สำเร็จ (โหลดไฟล์ทั่วไปได้ แต่โหลดจาก YouTube ไม่ได้) ลองรันตัวติดตั้งใหม่ภายหลัง"
  fi
fi
[ -x bin/yt-dlp ] && echo "yt-dlp: $(bin/yt-dlp --version 2>/dev/null)"

# 3) ffmpeg (joins video + audio for HD YouTube, converts to MP3)
if ! command -v ffmpeg >/dev/null && [ ! -x bin/ffmpeg ]; then
  if command -v brew >/dev/null; then
    say "กำลังติดตั้ง ffmpeg ด้วย Homebrew..."
    brew install ffmpeg
  else
    say "กำลังดาวน์โหลด ffmpeg..."
    ARCH="$(uname -m)"; [ "$ARCH" = "arm64" ] || ARCH="amd64"
    TMP="$(mktemp -d)"
    if curl -fL --progress-bar -o "$TMP/ffmpeg.zip" "https://ffmpeg.martin-riedl.de/redirect/latest/macos/$ARCH/release/ffmpeg.zip" \
       && unzip -q -o "$TMP/ffmpeg.zip" -d "$TMP" && [ -f "$TMP/ffmpeg" ]; then
      mv "$TMP/ffmpeg" bin/ffmpeg && chmod +x bin/ffmpeg && xattr -d com.apple.quarantine bin/ffmpeg 2>/dev/null
    fi
    rm -rf "$TMP"
  fi
fi
if command -v ffmpeg >/dev/null || [ -x bin/ffmpeg ]; then echo "ffmpeg: พร้อมใช้"
else warn "ยังไม่มี ffmpeg: วิดีโอ YouTube จะได้ความละเอียดต่ำ ติดตั้งเองได้ด้วย Homebrew (brew install ffmpeg)"; fi

# 4) "SaiFah DL" app in ~/Applications (shows in Launchpad and Spotlight)
say "กำลังสร้างไอคอนแอป..."
APP="$HOME/Applications/SaiFah DL.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cat > "$APP/Contents/MacOS/SaiFahDL" <<EOF
#!/bin/bash
export PATH="/opt/homebrew/bin:/usr/local/bin:\$PATH"
cd "$APP_DIR"
nohup "$NODE" "$APP_DIR/src/server.js" --open >/dev/null 2>&1 &
EOF
chmod +x "$APP/Contents/MacOS/SaiFahDL"
VERSION="$("$NODE" -p "require('./package.json').version")"
cat > "$APP/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>SaiFah DL</string>
  <key>CFBundleDisplayName</key><string>SaiFah DL</string>
  <key>CFBundleIdentifier</key><string>io.github.saifah-dl.launcher</string>
  <key>CFBundleExecutable</key><string>SaiFahDL</string>
  <key>CFBundleIconFile</key><string>SaiFahDL</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>LSUIElement</key><true/>
</dict></plist>
EOF
# icon: build an .icns from the PNG
ICONSET="$(mktemp -d)/SaiFahDL.iconset"; mkdir -p "$ICONSET"
for s in 16 32 64 128 256 512; do sips -z $s $s public/icon128.png --out "$ICONSET/icon_${s}x${s}.png" >/dev/null 2>&1; done
cp "$ICONSET/icon_32x32.png" "$ICONSET/icon_16x16@2x.png" 2>/dev/null
cp "$ICONSET/icon_64x64.png" "$ICONSET/icon_32x32@2x.png" 2>/dev/null
cp "$ICONSET/icon_256x256.png" "$ICONSET/icon_128x128@2x.png" 2>/dev/null
rm -f "$ICONSET/icon_64x64.png"
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/SaiFahDL.icns" 2>/dev/null
rm -rf "$(dirname "$ICONSET")"
touch "$APP"

# 5) start in the background at login
AGENT="$HOME/Library/LaunchAgents/io.github.saifah-dl.plist"
launchctl unload "$AGENT" 2>/dev/null
rm -f "$AGENT"
if [ $STARTUP = 1 ]; then
  mkdir -p "$HOME/Library/LaunchAgents"
  cat > "$AGENT" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>io.github.saifah-dl</string>
  <key>ProgramArguments</key><array><string>$NODE</string><string>$APP_DIR/src/server.js</string></array>
  <key>WorkingDirectory</key><string>$APP_DIR</string>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string></dict>
  <key>RunAtLoad</key><true/>
  <key>AbandonProcessGroup</key><true/>
</dict></plist>
EOF
  launchctl load -w "$AGENT" 2>/dev/null
  echo "เปิดเองเบื้องหลังตอนล็อกอิน: เปิดใช้"
fi

say "ติดตั้งเสร็จแล้ว ✓"
echo "เปิด SaiFah DL ได้จาก Launchpad / Spotlight หรือโฟลเดอร์ ~/Applications"
echo "ติดตั้งส่วนขยาย Chrome/Edge: ในแอปกด ตั้งค่า > ติดตั้งใน Chrome แล้ว Load unpacked โฟลเดอร์ extension"
sleep 1
open "$APP"
