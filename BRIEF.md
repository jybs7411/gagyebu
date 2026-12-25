# BRIEF: 우리집 가계부 — PC·Android 앱
마지막 갱신: 2026-12-25 / Opus 5.6
## 목표
Claude 아티팩트 "우리집 가계부"를 Windows·Android 앱으로. PC는 PC의 AI, 폰은 Gemini 무료 API, 거래는 Enable Banking으로 자동 기록.
## 현재 상태
- 완료: 1.2.0, 가짜 은행으로 한 논리 테스트 44개, Linux에서 Electron 본체 테스트
- 남음(실물 확인): Windows 실행, 휴대폰 실행, 실제 은행 로그인, 카드사 지원 여부, PC AI 호출
- 1.3.0 / v24: 새 디자인. 글꼴 Pretendard(앱에는 넣어 둠), 분류 아이콘(Lucide), 이번 달 카드(monthCard), 폰 하단 + 버튼, 통계 탭(STAT), 접히는 설정(foldPanels, 제목으로 구분하므로 새 패널은 FOLDS에 한 줄 추가), 빠른 분류(quickCats)
- 새 스타일은 `<style id="v24-css">` 한 곳. 화면 수정은 `web/v22.html`과 `web/page.html`에 똑같이 한다
- `test/ui.js` 새 조작을 네 가지 폭에서 눌러 봄, `test/shoot.js` 전체 화면 찍기
## 구조
- `web/orig.html` 아티팩트 원본 → `build.py`가 일부만 고쳐 `www/`로. 화면 코드는 PC·폰 공용
- `src/shim.js` window.claude(db·sample·downloads)를 기기 저장소·AI로 대신함
- `src/gbx.js` 은행 연결·중복 판정(plan)·PC↔폰 3방향 병합(merge3)·화면
- `pc/main.js` Electron, `android/` Java 한 파일 + `build.sh`(aapt2·javac·dx·apksigner)
- `test/logic.js`, `test/shell.js`
- `src/gsync.js` 드라이브 동기화(세 앱 공용), `src/claude-drive.js` 아티팩트용 연결, `web/v22.html` 게시본 = orig-v21 + 이 둘
- 드라이브 폴더 "우리집 가계부 동기화": gagyebu-claude-<시각>/-pc/-phone .json.gz
- `test/unit.js` 무작위 수렴 시험

- GitHub `jybs7411/gagyebu`(공개): `package.json` 버전을 올려 main에 푸시하면 Actions가 릴리스. PC는 electron-updater, 폰은 releases/latest를 보고 PackageInstaller로 설치
- 공개본 화면은 `web/page.html`(개인 정보 뺀 것). 아티팩트용 `web/v22.html`은 올리지 않는다

## 결정사항 (바꾸지 말 것)
- 드라이브: 앱마다 자기 파일만 쓴다. 기록(거래·설정 항목)마다 바뀐 시각을 두고 늦은 쪽이 이긴다. 거래 30건·10% 넘게 지워지면 멈추고 묻는다
- PC는 자기 파일을 제자리에서 덮어쓴다(새로 만들면 파일 ID가 바뀌어 폰이 못 찾음). 폰은 고른 두 파일(pc, phone)만 봐서 Claude 쪽 변경은 PC를 거쳐 받는다
- 폰에서 드라이브를 켜면 와이파이 동기화는 키만 주고받는다
- 은행 개인 키와 Gemini 키는 드라이브에 올리지 않는다
- 금액 부호는 credit_debit_indicator로만 정한다 (C24에서 다른 앱이 지출을 수입으로 넣은 사례)
- BOOK 상태만 기록, 거래 id는 은행 참조로 만들어 두 기기가 따로 가져와도 하나
- 지운 은행 거래는 meta/bankseen 덕분에 다시 들어오지 않음
- keystore.jks를 잃으면 폰 앱을 덮어써 업데이트할 수 없다
## 빠진 것
- Gmail 영수증 자동 등록, 노션 허브 (Claude 안에서만 가능). 주간 할인은 드라이브로 전달됨
## 다음 단계
1. 사용자가 실물에서 써 본 결과로 수정. 다음 모델: Sonnet
