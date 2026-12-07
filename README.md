# Stack Tower

블록이 좌우로 움직이는 순간 정확히 배치해서 타워를 쌓아가는 아케이드 게임.
Vite + TypeScript + HTML5 Canvas 기반으로 만들어졌고, 백엔드 없이 정적 호스팅만으로 동작합니다.

## 실행 방법

```bash
npm install
npm run dev        # 개발 서버 (기본 http://localhost:5173)
```

프로덕션 빌드와 미리보기:

```bash
npm run build      # tsc 타입 검사 + vite 빌드 → dist/
npm run preview    # 빌드 결과 로컬 미리보기 (기본 http://localhost:4173)
```

## 조작

| 입력 | 동작 |
| --- | --- |
| 탭 / 마우스 클릭 / `Space` / `Enter` | 블록 배치 (시작 · 재시작 포함) |
| `P` / `Esc` | 일시정지 · 해제 |
| `M` | 음소거 토글 |

## 규칙

- 블록이 좌우로 왕복 이동하며, 입력 순간 현재 위치에 블록이 배치됩니다.
- 아래 블록과 **겹치는 부분만** 남고, 잘려나간 조각은 떨어지는 애니메이션과 함께 사라집니다.
- 겹치는 부분이 없으면 **게임 오버** — 떨어지는 블록과 함께 즉시 재시작할 수 있습니다.
- **Perfect**: 아래 블록과 중심 오차가 ±3 유닛 이내(얇은 블록일수록 비례 축소)면 콤보 보너스 점수를 받고
  블록 폭이 +3유닛 회복됩니다(기초 폭 캡). 연속 Perfect 점수: 1회 +2, 2회 +3, 3회부터 +5 (보너스 +3 캡).
- 일반 배치는 +1점, 절단 배치는 콤보를 초기화합니다.
- 최고 기록은 `localStorage`(`stack-tower.best`)에 저장되며, 갱신 시 NEW RECORD 배지가 표시됩니다.

## 테스트

```bash
npm test           # vitest — 블록 충돌/절단, Perfect 판정, 점수·콤보, 난이도 곡선, 일시정지/재시작
npm run typecheck  # tsc --noEmit
```

## 구조

```
src/
  main.ts          # 입력, 게임 루프, HUD/화면 전환 배선
  style.css        # UI 스타일 (모바일 세로 우선, 세이프 에어리어 대응)
  game/
    core.ts        # 순수 게임 로직 (DOM 없음 — 단위 테스트 대상)
    core.test.ts   # 충돌/점수/콤보/난이도 테스트
    renderer.ts    # Canvas 렌더링: 카메라, 파티클, 파편, 팝업, 배경
    audio.ts       # Web Audio API 효과음 (합성음, 에셋 없음)
    storage.ts     # localStorage 안전 래퍼 (사생활 모드 대응)
```