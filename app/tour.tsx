"use client";

import { useEffect, useState } from "react";

export type TourStep = {
  target: string;
  title: string;
  body: string;
  screen: "home" | "detail" | "transcript";
};

export const TOUR_STEPS: TourStep[] = [
  { target: "cards", screen: "home", title: "회의가 카드로 쌓여요", body: "녹음한 회의는 날짜, 한 줄 요점, Notion 연동 상태와 함께 카드로 정리돼요. 지금 보이는 건 샘플 회의예요." },
  { target: "search", screen: "home", title: "무엇이든 찾아요", body: "제목, 키워드, 원문, 담당자, 메모까지 한 번에 검색해요." },
  { target: "tabs", screen: "home", title: "회의록, To-do, 캘린더", body: "회의에서 나온 할 일은 To-do 리스트로, 회의 날짜와 정리된 일정·마감일은 캘린더 탭으로 모여요. 캘린더 탭에서 ‘캘린더에 추가’를 누르면 Google·Outlook·iPhone 캘린더에 넣을 수 있어요." },
  { target: "setup", screen: "home", title: "마이크를 누르면 시작", body: "회의 유형(회의록·원온원·유저 인터뷰·세일즈·아이디어 회의)과 참석자를 고르고 마이크를 누르면 녹음과 실시간 자막이 시작돼요. 녹음 중에는 버튼이 빨간 완료 버튼으로 바뀌고, ★ 중요를 누르면 그 순간이 표시돼 정리할 때 우선 반영돼요. 참석자와 인식 용어를 넣으면 이름을 더 정확하게 받아 적어요." },
  { target: "detail-head", screen: "detail", title: "끝나면 요점이 정리돼요", body: "녹음을 마치면 Claude가 원문을 읽고 고른 유형에 맞춰 요약과 키워드를 뽑아 Notion에 바로 기록해요. 윗줄에 유형과 참석자가 보이고, 키워드를 누르면 비슷한 회의를 찾아요." },
  { target: "tools", screen: "detail", title: "유형을 바꾸고, 내보내고", body: "같은 녹음을 다른 유형으로 다시 분석할 수 있어요. 내보내기에서 Markdown 복사, .md 파일, PDF 저장을 골라요." },
  { target: "actions", screen: "detail", title: "누가 무엇을 할지까지", body: "업무 현황, 일정, 담당자별 액션 아이템, 결론이 Notion 페이지와 같은 순서로 정리돼요. 액션 아이템은 To-do 리스트에 자동으로 들어가고, 체크하면 Notion 진행 상태도 바뀌어요." },
  { target: "dock", screen: "detail", title: "자세한 건 필요할 때만", body: "실시간 메모와 원문·녹음은 아래 도크에서 꺼내 봐요. Notion 열기로 정리된 페이지로 바로 이동해요." },
  { target: "sheet", screen: "transcript", title: "시간이 붙은 원문", body: "문단마다 녹음 시간이 붙어요. 시간을 누르면 그 부분부터 다시 듣고, 잘못 인식된 단어는 편집으로 고친 뒤 다시 분석할 수 있어요." },
];

type Rect = { top: number; left: number; width: number; height: number };

export function Tour({ index, onMove, onClose }: { index: number; onMove: (next: number) => void; onClose: () => void }) {
  const step = TOUR_STEPS[index];
  const [rect, setRect] = useState<Rect | null>(null);

  useEffect(() => {
    let frame = 0;
    let scrolled = false;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const element = document.querySelector(`[data-tour="${step.target}"]`);
        if (!element) {
          setRect(null);
          return;
        }
        if (!scrolled) {
          scrolled = true;
          element.scrollIntoView({ block: "center", behavior: "smooth" });
        }
        const box = element.getBoundingClientRect();
        setRect({ top: box.top, left: box.left, width: box.width, height: box.height });
      });
    };
    // The screen for the step renders on the same tick, so measure after it paints.
    const settle = window.setTimeout(measure, 60);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(settle);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [step.target, index]);

  const last = index === TOUR_STEPS.length - 1;
  const cardAtTop = rect ? rect.top + rect.height / 2 > window.innerHeight / 2 : false;

  return (
    <div className="tour" role="dialog" aria-modal="true" aria-labelledby="tour-title">
      <div className="tour-shield" onClick={(event) => event.stopPropagation()} />
      {rect && <div className="tour-spot" style={{ top: rect.top - 8, left: rect.left - 8, width: rect.width + 16, height: rect.height + 16 }} />}
      {!rect && <div className="tour-dim" />}
      <div className={`tour-card${cardAtTop ? " is-top" : ""}`}>
        <span className="tour-count">{index + 1} / {TOUR_STEPS.length}</span>
        <h2 id="tour-title">{step.title}</h2>
        <p>{step.body}</p>
        <div className="tour-actions">
          <button type="button" className="tour-skip" onClick={onClose}>건너뛰기</button>
          <div>
            {index > 0 && <button type="button" className="tour-back" onClick={() => onMove(index - 1)}>이전</button>}
            <button type="button" className="tour-next" onClick={() => last ? onClose() : onMove(index + 1)}>{last ? "직접 시작하기" : "다음"}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
