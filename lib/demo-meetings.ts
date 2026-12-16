// Fictional sample records shown with `?demo`, for portfolio screenshots.
// They live only in memory: demo mode never reads or writes localStorage.

import type { MeetingType } from "./meeting-types";

type DemoMeeting = {
  id: string;
  title: string;
  meetingType: MeetingType;
  attendees: string[];
  meetingDate: string;
  meetingTime: string;
  createdAt: string;
  duration: number;
  summary: string;
  workUpdates: { title: string; details: string[] }[];
  scheduleItems: { date: string; content: string }[];
  actionItems: { task: string; owner: string; dueDate: string }[];
  decisions: string[];
  discussionPoints: string[];
  conclusion: string;
  notes: { id: string; elapsed: number; text: string; highlight?: boolean }[];
  transcript: string;
  notionState: "complete";
  notionUrl: string;
  keywords: string[];
  segments: { start: number; text: string }[];
};

const NOTION = "https://www.notion.so/";

// Spread the sample sentences over the meeting so the transcript shows times.
function timed(transcript: string, duration: number) {
  const sentences = transcript.split(/(?<=[.?!요다죠])\s+/).filter(Boolean);
  const step = Math.floor(duration / (sentences.length + 1));
  return sentences.map((text, index) => ({ start: 4 + index * step, text }));
}

const MEETINGS: Omit<DemoMeeting, "segments">[] = [
  {
    id: "demo-1",
    meetingType: "minutes",
    attendees: ["김민지", "박서준", "정우진", "이도윤", "최하은"],
    keywords: ["출시 범위", "온보딩", "녹음 안정성", "앱스토어 심사", "요금제 실험"],
    title: "12/15 주간 제품 회의",
    meetingDate: "2026-12-15",
    meetingTime: "10:00",
    createdAt: "2026-12-15T01:42:00.000Z",
    duration: 2520,
    summary: "1월 정식 출시 범위를 확정하고 온보딩 개선안을 검토함. 녹음 안정성 이슈는 출시 전 필수 과제로 올리고, 요금제 실험은 2월로 미루기로 함.",
    workUpdates: [
      { title: "출시 준비", details: ["정식 출시 범위 12개 중 10개 개발 완료", "결제 연동은 QA 2차 진행 중, 크리티컬 이슈 0건", "앱스토어 심사용 스크린샷과 설명 문구 초안 완료"] },
      { title: "온보딩 개선", details: ["첫 녹음까지 걸리는 시간 평균 3분 12초에서 1분 40초로 단축", "권한 요청 화면을 한 단계로 합친 시안 A/B 테스트 결과 전환율 18% 상승"] },
      { title: "품질", details: ["모바일 사파리에서 30분 이상 녹음 시 음성 인식이 끊기는 현상 재현", "자동 재시작 로직 적용 후 사내 테스트 20건 중 19건 정상"] },
    ],
    scheduleItems: [
      { date: "2026-12-18", content: "출시 범위 최종 동결" },
      { date: "2026-12-22", content: "앱스토어 심사 제출" },
      { date: "2027-01-12", content: "정식 출시" },
    ],
    actionItems: [
      { task: "모바일 사파리 장시간 녹음 재현 케이스 정리 및 수정", owner: "박서준", dueDate: "2026-12-17" },
      { task: "온보딩 B안 전체 사용자 적용", owner: "김민지", dueDate: "2026-12-18" },
      { task: "앱스토어 설명 문구 검수와 스크린샷 교체", owner: "최하은", dueDate: "2026-12-19" },
      { task: "출시 공지 메일과 블로그 글 초안", owner: "이도윤", dueDate: "2026-12-21" },
    ],
    decisions: ["요금제 실험은 출시 후 2월로 연기", "온보딩은 B안(권한 요청 1단계)으로 확정"],
    discussionPoints: [],
    conclusion: "출시일은 1월 12일로 유지하고, 그 전까지 녹음 안정성을 최우선으로 둔다. 범위 추가는 받지 않는다.",
    notes: [
      { id: "n1", elapsed: 312, text: "결제 QA는 금요일까지 마무리 가능" },
      { id: "n2", elapsed: 1185, text: "사파리 이슈, 재현 영상 공유 받기" },
      { id: "h1", elapsed: 1520, text: "앱스토어 심사는 12월 22일 제출로 확정, 결제 QA가 금요일까지 끝나는 게 조건", highlight: true },
      { id: "n3", elapsed: 2034, text: "요금제는 2월 실험으로" },
    ],
    transcript: "이번 주는 출시 범위를 확정하는 게 제일 중요합니다. 지금 열두 개 중에 열 개가 끝났고요, 결제 쪽은 QA 2차 돌고 있는데 크리티컬은 아직 없습니다. 온보딩은 B안이 전환율이 18퍼센트 정도 더 나와서 그걸로 가는 게 맞을 것 같고요. 걱정되는 건 사파리에서 30분 넘게 녹음하면 인식이 끊기는 건데, 자동 재시작 넣고 나서는 스무 번 중에 열아홉 번은 괜찮았습니다. 이건 출시 전에 꼭 잡고 가야 할 것 같아요. 요금제 실험은 출시하고 2월에 하는 걸로 하죠.",
    notionState: "complete",
    notionUrl: NOTION,
  },
  {
    id: "demo-2",
    meetingType: "minutes",
    attendees: ["최하은", "김민지", "정우진"],
    keywords: ["상세 화면", "플로팅 도크", "다크 테마", "디자인 시스템"],
    title: "12/12 디자인 리뷰",
    meetingDate: "2026-12-12",
    meetingTime: "15:00",
    createdAt: "2026-12-12T06:55:00.000Z",
    duration: 1860,
    summary: "회의 상세 화면과 플로팅 도크 시안을 리뷰함. 다크 테마를 기본으로 하고, 요점만 본문에 두고 원문과 메모는 도크에서 꺼내 보는 구조로 합의함.",
    workUpdates: [
      { title: "상세 화면", details: ["요약, 업무 현황, 일정, 액션 아이템, 결론 순서로 정리", "액션 아이템은 체크박스와 담당자를 한 줄에 표시"] },
      { title: "디자인 시스템", details: ["포인트 컬러를 그린 한 가지로 줄이고 나머지는 회색 단계로 구성", "카드 모서리 20px, 도크 높이 64px로 통일"] },
    ],
    scheduleItems: [
      { date: "2026-12-16", content: "수정 시안 공유" },
      { date: "2026-12-19", content: "개발 핸드오프" },
    ],
    actionItems: [
      { task: "도크 버튼 순서와 라벨 수정 시안", owner: "최하은", dueDate: "2026-12-16" },
      { task: "빈 상태와 오류 상태 화면 추가", owner: "최하은", dueDate: "2026-12-17" },
      { task: "모바일 도크 가로 스크롤 동작 확인", owner: "정우진", dueDate: "2026-12-18" },
    ],
    decisions: ["다크 테마를 기본값으로", "원문은 본문에서 빼고 도크의 시트로 이동"],
    discussionPoints: [],
    conclusion: "화면에는 요점만 남기고 나머지는 필요할 때 꺼내 보는 방향으로 간다. 다음 주 수정 시안으로 확정한다.",
    notes: [{ id: "n4", elapsed: 640, text: "원문은 시트로 빼기" }],
    transcript: "상세 화면은 위에서부터 요약, 업무 현황, 일정, 할 일, 결론 순서로 가면 노션 페이지랑 똑같이 읽혀서 좋을 것 같아요. 원문까지 본문에 다 있으면 너무 길어지니까 아래 도크에서 꺼내 보는 걸로 하고요. 색은 그린 하나만 쓰고 나머지는 회색으로 정리하겠습니다.",
    notionState: "complete",
    notionUrl: NOTION,
  },
  {
    id: "demo-3",
    meetingType: "interview",
    attendees: ["이도윤", "최하은", "김민지"],
    keywords: ["고객 인터뷰", "액션 아이템", "노션 연동", "인식 보조 용어"],
    title: "12/10 고객 인터뷰 회고",
    meetingDate: "2026-12-10",
    meetingTime: "11:00",
    createdAt: "2026-12-10T02:48:00.000Z",
    duration: 2280,
    summary: "고객 인터뷰 6건의 공통 패턴을 정리함. 회의록 작성 시간보다 '누가 무엇을 하기로 했는지' 찾는 데 시간이 더 든다는 의견이 많아 액션 아이템 추출을 핵심 가치로 삼기로 함.",
    workUpdates: [
      { title: "인터뷰 결과", details: ["6명 중 5명이 회의 후 할 일 정리를 가장 큰 불편으로 꼽음", "4명은 이미 노션에 회의록을 모으고 있어 노션 연동을 필수로 봄", "녹음 파일 자체를 다시 듣는 경우는 거의 없음"] },
      { title: "제품 방향", details: ["요약보다 액션 아이템과 담당자 정확도를 우선 개선", "고유명사 인식 보조 기능에 대한 수요 확인"] },
    ],
    scheduleItems: [{ date: "2026-12-14", content: "인터뷰 리포트 공유" }],
    actionItems: [
      { task: "인터뷰 리포트 정리와 공유", owner: "이도윤", dueDate: "2026-12-14" },
      { task: "액션 아이템 추출 정확도 측정 기준 정의", owner: "정우진", dueDate: "2026-12-16" },
    ],
    decisions: ["핵심 가치를 '할 일이 남는 회의록'으로 정의"],
    discussionPoints: [],
    conclusion: "회의록의 가치는 요약보다 실행에 있다. 액션 아이템과 담당자 정확도를 다음 분기 핵심 지표로 삼는다.",
    notes: [],
    transcript: "인터뷰 여섯 분 중에 다섯 분이 회의 끝나고 누가 뭘 하기로 했는지 다시 찾는 게 제일 귀찮다고 하셨어요. 녹음 파일을 다시 듣는 분은 거의 없었고요. 그래서 요약을 예쁘게 하는 것보다 할 일이랑 담당자를 정확하게 뽑는 게 더 중요할 것 같습니다.",
    notionState: "complete",
    notionUrl: NOTION,
  },
  {
    id: "demo-4",
    meetingType: "minutes",
    attendees: ["정우진", "박서준", "김민지"],
    keywords: ["스프린트", "구조화 출력", "노션 API", "실시간 자막"],
    title: "12/08 개발 스프린트 계획",
    meetingDate: "2026-12-08",
    meetingTime: "14:00",
    createdAt: "2026-12-08T05:40:00.000Z",
    duration: 2940,
    summary: "12월 2차 스프린트 목표를 정함. 노션 연동 안정화와 회의 분석 구조화 출력을 우선 과제로 두고, 음성 파일 업로드 분석은 다음 스프린트로 넘김.",
    workUpdates: [
      { title: "백엔드", details: ["노션 API 버전 업그레이드 완료", "회의 분석을 구조화 출력으로 바꿔 파싱 오류 제거 예정"] },
      { title: "프론트엔드", details: ["녹음 중 실시간 자막 3줄 표시 구현", "회의 카드 목록과 상세 화면 분리"] },
    ],
    scheduleItems: [
      { date: "2026-12-11", content: "중간 점검" },
      { date: "2026-12-19", content: "스프린트 리뷰" },
    ],
    actionItems: [
      { task: "분석 결과 구조화 출력 적용", owner: "정우진", dueDate: "2026-12-11" },
      { task: "노션 업로드 실패 시 다시 시도 버튼", owner: "박서준", dueDate: "2026-12-12" },
      { task: "실시간 자막 성능 측정", owner: "김민지", dueDate: "2026-12-15" },
    ],
    decisions: ["음성 파일 업로드 분석은 다음 스프린트로"],
    discussionPoints: [],
    conclusion: "이번 스프린트는 '저장이 실패하지 않는 회의록'에 집중한다.",
    notes: [{ id: "n5", elapsed: 1500, text: "업로드 분석은 1월로" }],
    transcript: "이번 스프린트 목표는 노션 저장이 절대 깨지지 않게 하는 겁니다. 분석 결과를 구조화 출력으로 받으면 파싱 문제는 거의 없어질 거고요, 실패했을 때 다시 시도할 수 있는 버튼도 같이 넣겠습니다.",
    notionState: "complete",
    notionUrl: NOTION,
  },
  {
    id: "demo-5",
    meetingType: "brainstorm",
    attendees: ["이도윤", "김민지"],
    keywords: ["출시 캠페인", "카피", "사전 신청", "커뮤니티"],
    title: "12/03 마케팅 협업 회의",
    meetingDate: "2026-12-03",
    meetingTime: "16:30",
    createdAt: "2026-12-03T08:20:00.000Z",
    duration: 1620,
    summary: "출시 캠페인 메시지와 채널을 논의함. '회의는 말로, 기록은 Pivot이'를 메인 카피 후보로 두고, 초기 사용자는 스타트업 커뮤니티 중심으로 모으기로 함.",
    workUpdates: [
      { title: "캠페인", details: ["메인 카피 후보 3종 중 1종으로 좁힘", "랜딩 페이지 시안 1차 완료"] },
      { title: "채널", details: ["스타트업 커뮤니티 3곳과 뉴스레터 2곳 협의 중"] },
    ],
    scheduleItems: [{ date: "2027-01-05", content: "사전 신청 페이지 오픈" }],
    actionItems: [
      { task: "랜딩 페이지 카피 확정", owner: "이도윤", dueDate: "2026-12-10" },
      { task: "커뮤니티 제휴 제안서 발송", owner: "이도윤", dueDate: "2026-12-12" },
    ],
    decisions: ["초기 채널은 스타트업 커뮤니티 중심"],
    discussionPoints: [],
    conclusion: "출시 전 사전 신청 500명을 목표로 커뮤니티 채널부터 시작한다.",
    notes: [],
    transcript: "카피는 '회의는 말로, 기록은 Pivot이' 이게 제일 반응이 좋았어요. 처음에는 광고보다 스타트업 커뮤니티에서 사전 신청을 모으는 게 효율적일 것 같습니다.",
    notionState: "complete",
    notionUrl: NOTION,
  },
  {
    id: "demo-6",
    meetingType: "minutes",
    attendees: ["김민지", "박서준", "정우진", "이도윤", "최하은"],
    keywords: ["OKR", "주간 활성 사용자", "저장 성공률"],
    title: "12/01 12월 OKR 킥오프",
    meetingDate: "2026-12-01",
    meetingTime: "09:30",
    createdAt: "2026-12-01T01:15:00.000Z",
    duration: 3300,
    summary: "12월 팀 OKR을 확정함. 정식 출시 준비, 주간 활성 사용자 300명, 회의록 저장 성공률 99%를 핵심 결과로 정함.",
    workUpdates: [
      { title: "목표", details: ["O1. 1월 정식 출시 준비 완료", "O2. 매주 쓰는 회의록 도구로 자리잡기"] },
      { title: "핵심 결과", details: ["KR1. 주간 활성 사용자 300명", "KR2. 회의록 저장 성공률 99%", "KR3. 액션 아이템 추출 만족도 4.5점"] },
    ],
    scheduleItems: [{ date: "2026-12-29", content: "12월 OKR 회고" }],
    actionItems: [
      { task: "OKR 대시보드 구성", owner: "김민지", dueDate: "2026-12-04" },
      { task: "저장 성공률 측정 로그 추가", owner: "박서준", dueDate: "2026-12-05" },
    ],
    decisions: ["OKR 점검은 매주 월요일 제품 회의에서"],
    discussionPoints: [],
    conclusion: "12월은 출시 준비와 신뢰도에 집중한다. 기능 추가보다 저장 성공률을 먼저 본다.",
    notes: [],
    transcript: "12월 목표는 두 가지로 가겠습니다. 하나는 1월 출시 준비를 끝내는 거고, 하나는 매주 쓰는 도구가 되는 겁니다. 숫자로는 주간 활성 사용자 300명, 저장 성공률 99퍼센트를 보겠습니다.",
    notionState: "complete",
    notionUrl: NOTION,
  },
];

export const DEMO_MEETINGS: DemoMeeting[] = MEETINGS.map((meeting) => ({ ...meeting, segments: timed(meeting.transcript, meeting.duration) }));
