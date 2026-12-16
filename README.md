# Pivot

Meeting Intelligent Platform. (구 bom9)

회의를 녹음하거나 음성 파일을 올리면 한국어 원문과 구조화된 회의록을 만듭니다. 회의록은 현재 사용 중인 브라우저의 Local Storage에 저장하고 Markdown으로 내려받을 수 있습니다.

## 시작하기

1. Node.js 22 이상을 설치합니다.
2. `.env.example`을 `.env.local`로 복사합니다.
3. `.env.local`에 `OPENAI_API_KEY`를 설정합니다. 이 값은 서버에서만 사용되며 브라우저에 노출되지 않습니다.
4. 의존성을 설치하고 개발 서버를 실행합니다.

```bash
npm install
npm run dev
```

`http://localhost:3000`에서 열 수 있습니다.

## 제한과 개인정보

- 음성 파일은 OpenAI 전사 API 처리 후 애플리케이션 서버에 저장하지 않습니다.
- API는 현재 최대 25MB의 `mp3`, `m4a`, `wav`, `webm`, `ogg`, `mp4` 음성 파일을 받습니다.
- 저장한 회의록과 원문은 현재 브라우저에만 저장됩니다. 다른 기기와 공유하거나 팀 기록으로 운영하려면 인증과 데이터베이스를 추가해야 합니다.
- 녹음 전에는 모든 참석자로부터 녹음·전사에 대한 동의를 받아야 합니다.

## Notion 자동 기록

회의록을 저장하면 설정된 Notion 데이터 소스에도 자동 기록할 수 있습니다. `일정`에는 회의 제목과 회의 날짜가 캘린더 항목으로 추가되고, 본문에는 요약·결정사항·논의·원문이 담깁니다. `★To-do 리스트 사항`에는 각 액션 아이템이 별도 항목으로 추가됩니다.

1. [Notion integrations](https://www.notion.so/my-integrations)에서 내부 통합을 만들고 콘텐츠 읽기·삽입·수정 권한을 허용합니다.
2. Notion에서 `일정`과 `★To-do 리스트 사항` 원본 데이터베이스를 각각 열어, 만든 통합을 연결합니다.
3. 각 데이터베이스의 `Manage data sources`에서 데이터 소스 ID를 복사합니다. 링크된 보기 ID가 아니라 **원본 데이터 소스 ID**여야 합니다.
4. Vercel 환경변수에 `NOTION_API_KEY`, `NOTION_MEETINGS_DATA_SOURCE_ID`, `NOTION_ACTIONS_DATA_SOURCE_ID`를 추가합니다.

날짜 속성은 각 데이터 소스에서 자동으로 찾아 기록합니다. 요약·결정사항·담당자처럼 속성명이 제각각인 정보는 페이지 본문에 안전하게 기록합니다.

## Vercel 배포

GitHub 저장소를 Vercel에 Import한 뒤, Project Settings → Environment Variables에 `OPENAI_API_KEY`를 추가합니다. 선택적으로 `OPENAI_SUMMARY_MODEL`을 설정할 수 있습니다.
