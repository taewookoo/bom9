# bom9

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

## Vercel 배포

GitHub 저장소를 Vercel에 Import한 뒤, Project Settings → Environment Variables에 `OPENAI_API_KEY`를 추가합니다. 선택적으로 `OPENAI_SUMMARY_MODEL`을 설정할 수 있습니다.
