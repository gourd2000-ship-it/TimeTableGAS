# 우리시간표 · Phase 1 시제품

PRD v0.3과 `docs/task.md`를 기준으로 개발 중인 Google Apps Script 웹앱입니다. 시험용 Google Sheets의 담임 시간표 조회·저장과 빈 원본의 기초자료 최초 등록 경로가 있습니다. 예약·교담 편성, 확정·게시 등은 아직 완성되지 않았으며 학교 계정과 실제 환경 검증 전까지 실자료를 넣지 마세요.

## 로컬 개발

Node.js 24 LTS와 npm이 필요합니다. 새 작업 폴더에서 다음을 실행합니다.

```sh
npm ci
npm run typecheck
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

`dist/`에는 GAS 서버 번들 `Code.js`, JS·CSS가 포함된 `Index.html`, 매니페스트만 생성됩니다. 브라우저 시험은 Google 서비스를 모의하며 실제 계정 권한을 증명하지 않습니다. 변경 결과와 미실행 항목은 [검증 기록](docs/acceptance.md)에 있습니다.

## 시험 환경 준비

1. 학교 정책과 관리자 승인을 확인하고 시험용 GAS 프로젝트, 빈 원본 스프레드시트, 비공개 출력 폴더를 만듭니다. 운영 환경에도 별도의 프로젝트·원본·폴더를 준비합니다. 실제 계정과 ID는 저장소에 기록하지 않습니다.
2. 시험 프로젝트의 스크립트 속성에 `TEST_SOURCE_ID`, `TEST_FOLDER_ID`, `PROD_SOURCE_ID`, `PROD_FOLDER_ID`를 지정합니다. 네 값 중 누락이나 중복이 있으면 초기화와 출력 생성은 중단됩니다. 운영 환경 ID가 아직 없다면 실제와 충돌하지 않을 별도의 시험용 빈 자원을 준비합니다.
3. 스크립트 속성 `ACCOUNTS_JSON`에 시험 계정만 등록합니다. 예: `[{"email":"admin@example.test","role":"admin","classIds":[],"active":true},{"email":"teacher@example.test","role":"teacher","classIds":["3-1"],"active":true}]`. 위 주소는 형식 예시이며 실제 계정으로 교체해야 합니다. GAS 편집 권한을 가진 사람만 이 설정을 다루도록 합니다.
4. `npx clasp login` 후 로컬에서만 `.clasp.json`을 만들고 `{"scriptId":"시험 프로젝트 ID","rootDir":"dist"}`를 입력합니다. `npm run build`와 `npx clasp push`를 실행합니다. `.clasp.json`과 계정 정보는 커밋하지 않습니다. Google Cloud 프로젝트에서 Sheets API를 활성화합니다.
5. GAS 편집기에서 `initializeTestSource`를 실행해 스키마를 초기화합니다. 기존 헤더가 다르면 변경하지 않고 중단합니다. `ENABLE_TEST_WRITES`를 `true`로 설정한 뒤 `seedTestSource`를 실행하면 빈 시험 원본에 가상 자료를 추가합니다. 최초 담당자 등록은 위의 비공개 스크립트 속성에서만 합니다.
6. 웹앱을 시험 배포하고 배포자 권한 실행 및 학교 정책에 맞는 접근 범위를 선택합니다. 학교 계정의 `Session.getActiveUser().getEmail()`이 빈 값이면 데이터 조회를 차단합니다. 배포자와 접속자 식별을 각각 기록하고 일반 사용자에게 원본이나 스크립트를 공유하지 않습니다.
7. 출력 폴더와 상위 폴더의 공유·상속 권한을 먼저 확인하고, 시험 계정으로 `createTestPrintSheet`를 GAS 편집기에서 실행합니다. 반환된 시험 시트에서 인쇄 대화상자의 현재 시트, A4 가로, 너비 1쪽을 선택해 5일 6교시와 한글을 검토합니다. PDF·XLSX 변환과 일반 사용자 접근 차단은 별도 수동 시험이 필요합니다.

이 시제품은 출력 폴더의 상속 권한을 자동 검증하거나 Google 시트의 A4 배율을 자동 설정하지 않습니다. 출력 시험은 가상 자료만 사용하세요. `createTestPrintSheet`는 매번 시험 파일을 새로 만듭니다.

## 운영 배포와 복귀

운영 프로젝트는 시험 프로젝트와 별도의 `.clasp.json`을 로컬에서 교체하여 명시적으로 선택합니다. 운영 배포는 학교 계정·권한·복구·인쇄 검증과 후속 기능이 완료되기 전까지 진행하지 않습니다. 배포 전 기존 배포 버전을 기록하고, 문제 발생 시 GAS 배포 관리에서 해당 배포를 이전에 검증된 버전으로 변경한 후 접근 및 화면을 재검증합니다. 원본 복원은 이 시제품에 포함되어 있지 않습니다.
