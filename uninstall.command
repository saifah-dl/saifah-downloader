#!/bin/bash
# Remove SaiFah DL from macOS. Downloaded files are kept.
AGENT="$HOME/Library/LaunchAgents/io.github.saifah-dl.plist"
launchctl unload "$AGENT" 2>/dev/null
rm -f "$AGENT"
PID="$(lsof -ti tcp:9615 -sTCP:LISTEN 2>/dev/null)"
[ -n "$PID" ] && kill $PID 2>/dev/null
rm -rf "$HOME/Applications/SaiFah DL.app"
echo "ถอนการติดตั้ง SaiFah DL แล้ว (ไฟล์ที่ดาวน์โหลดไว้ยังอยู่ใน Downloads/SaiFahDL)"
echo "ลบโฟลเดอร์โปรแกรมนี้ทิ้งได้เลย ถ้าต้องการลบรายการดาวน์โหลดด้วย: ลบ ~/Library/Application Support/SaiFahDL"
