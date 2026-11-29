# yechat (영은 챗)

가족이 Claude에게 질문하는 채팅 앱. 대화 여러 개(대화당 질문 15번), 사진 첨부, 웹 검색과 출처 표시, 대화 요약 기억, 사용량·예산 확인. https://chat.yedhfamily.com (배포 전 — DESIGN.md 9장)

- 설계·운영·복구 문서: [DESIGN.md](DESIGN.md)
- 스택: Next.js 16 (App Router, standalone) · React 19 · Tailwind 4 · PostgreSQL 16 (`pg`) · NextAuth v4 (Google) · sharp · Claude API (`fetch` 직접 호출, 스트리밍)
- 개발: `.env.local` 작성 후 `npm run dev` (포트 3003). 검사 `npx tsc --noEmit -p .`, `npx eslint src`, `npm test`, 가짜 Claude API로 하는 스모크 테스트 `npm run smoke` (DESIGN.md 8.2)
- 배포: `main`에 push → GitHub Actions가 GHCR 이미지 빌드 → 집 서버 runner가 재시작. **서버 준비(DESIGN.md 9.1)가 끝난 뒤에 push한다.**
