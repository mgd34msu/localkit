# Safari with a single tab
xcrun simctl terminate booted com.apple.mobilesafari 2>/dev/null; sleep 1
rm -f /Users/runner/Library/Developer/CoreSimulator/Devices/*/data/Library/Safari/BrowserState.db /Users/runner/Library/Developer/CoreSimulator/Devices/*/data/Library/Safari/BrowserState.db-wal /Users/runner/Library/Developer/CoreSimulator/Devices/*/data/Library/Safari/BrowserState.db-shm
sleep 1; xcrun simctl openurl booted "http://127.0.0.1:8319/#/"; sleep 5; curl -s http://127.0.0.1:9222/json | grep '"url"'
