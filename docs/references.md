# 레퍼런스 조사 — 스택 게임 비주얼 비교

조사일: 2026-12-08. 브라우저(헤드리스 Chrome)로 직접 접속해 스크린샷을 찍고 비교했다.
스크린샷: `assets/ref-dropplay.png`, `assets/ref-parkour.png`.

## 방문 결과

| 사이트 | 상태 | 관찰 | 시사점 |
|---|---|---|---|
| [DropPlay Stack](https://www.dropplay.games/en/stack) | 방문, 플레이 가능 | 거의 검정 공백 배경, 단색 플랫 블록, 모노스페이스 HUD, 장식 0 | 배경 소음을 전부 지워도 블록이的唯一 색상원이면 화면이-clean하게 읽힌다. 우리는 반대 극단(오로라+비네트+글로우 과잉) |
| [Parkour Block 3D](https://parkourblock3d.com/stack) | 방문(포털 목록) | 3D 복셀 스택, 밝은 환경, 선명한 채도 | "입체감 + 채도"가 프리미엄 인상을 만든다. 우리 블록은 평면 그라디언트라 깊이 감각이 부족 |
| [yaw.gg — Ketchapp](https://yaw.gg/developer/ketchapp) | Cloudflare 차단 | 미확인 | — |
| [MobyGames — Stack(2016)](https://www.mobygames.com/game/77852/stack/screenshots/) | Cloudflare 차단 | 미확인 | — |
| Ketchapp *Stack*(오리지널) | 미방문(차단 우회 못 함) | 잘 알려진 계보: 아이소메트릭 깊이, 단면 채도 높은 블록, Soft 그라디언트 하늘, 부드러운 그림자 | 아래 방향성의 "깊이" 항목에 계보 수준으로 반영 |

## 비교 요약

다른 사이트들이 가지고 있고 우리에게 **부족한 것**:

1. **블록의 깊이감** — 윗면/옆면 명도 차이, 블록 사이 접지 그림자(AO), 무버가 탑 위에 던지는 그림자.
2. **고요한 배경** — 소품(오로라 blob) 대신 별·지평선 글로우 같은 정적인 깊이 단서. 배경은塔的 색을 죽이지 않아야 한다.
3. **Shadow 기반 무게감** — 탑 아래 받침대 처리, 블록 하단 darkest edge.

우리에게 **과한 것** (이번 패스에서 감량):

1. 파티클 과잉 — 배치당 spark 10~16개 + gold 8개 + dust + ring 동시 발사, 팝업이 같은 자리에 겹 쌓임.
2. 풀스크린 플래시 0.16 alpha, 화면 흔들림 7px.
3. 떠다니는 오로라 blob 2개 + 비네트 0.42 — 배경이 계속 움직여 시きが分散.
4. 무버 glow shadowBlur 14.

## 결론

배경은 "고요한 우주 + 별 + 지평선 글로우"로 정리하고, budgets를 줄인 뒤,
그 대신 **블록 자체에 깊이(베벨·AO·그림자)** 를 넣는 방향이 레퍼런스 비교의 공통 결론이다.
구현 방향성은 `direction.md`.