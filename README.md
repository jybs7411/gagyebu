# 우리집 가계부

Windows·Android용 개인 가계부입니다. 은행 파일 가져오기, Enable Banking 자동 연결, 구글 드라이브 동기화를 지원합니다. 거래 내역과 키는 이 저장소에 없고 각자의 기기에만 저장됩니다.

## 설치
[최신 릴리스](https://github.com/jybs7411/gagyebu/releases/latest)에서 받습니다. 한 번 설치하면 다음 버전부터는 앱이 스스로 찾아 알려 줍니다.
- Windows: `Gagyebu-Setup-….exe` (서명이 없어 경고가 뜨면 "추가 정보 → 실행")
- Android: `Gagyebu-….apk`

## 새 버전 내기
`package.json`의 `version`을 올려 `main`에 푸시합니다. GitHub Actions가 두 앱을 만들어 릴리스로 올립니다. 버전이 그대로이면 아무것도 올리지 않습니다.

처음 한 번, 저장소 Settings → Secrets and variables → Actions에 `ANDROID_SIGNING`을 넣어야 합니다. 값은 `비밀번호:서명키(base64)`입니다. **이 키를 잃으면 휴대폰 앱을 덮어써 업데이트할 수 없으니** 따로 보관하세요.

## 구조
- `web/page.html` 화면 · `src/` 기기 연결, 은행, 동기화 · `build.py`가 둘을 합쳐 `www/`를 만듦
- `pc/` Electron · `android/` 네이티브 껍데기와 `build.sh`
- `test/unit.js` 동기화 시험 (`npm test`). `logic.js`와 `shell.js`는 로컬 시험용 데이터가 있어야 합니다.
