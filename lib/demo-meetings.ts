// Fictional sample records shown to visitors who have not signed in (and with `?demo`).
// They live only in memory: demo mode never reads or writes storage. Dates are counted
// from today so the list, the to-dos and the calendar always look current.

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
const KST = 9 * 3600 * 1000;

// Korea-time calendar day `offset` days from today, as YYYY-MM-DD.
function day(offset: number) {
  const now = new Date(Date.now() + KST);
  now.setUTCDate(now.getUTCDate() + offset);
  return now.toISOString().slice(0, 10);
}

function at(offset: number, time: string) {
  return new Date(`${day(offset)}T${time}:00+09:00`).toISOString();
}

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
    keywords: ["봄 시즌 신메뉴", "출시 일정", "원두 수급", "매장 교육", "SNS 캠페인"],
    title: "주간 팀 회의 · 봄 신메뉴 출시 준비",
    meetingDate: day(-1),
    meetingTime: "10:00",
    createdAt: at(-1, "10:42"),
    duration: 2520,
    summary: "봄 시즌 신메뉴 3종의 출시일을 확정하고 준비 현황을 점검함. 원두 수급 지연이 가장 큰 위험이라 대체 공급처를 함께 확보하기로 함.",
    workUpdates: [
      { title: "신메뉴 개발", details: ["벚꽃 라테·유자 콜드브루·딸기 크림 3종 레시피 확정", "사내 시음 42명 중 37명이 '재구매 의향 있음'"] },
      { title: "원두와 재료", details: ["싱글 오리진 원두 입고가 1주 늦어질 가능성", "딸기 퓌레는 2개 업체 견적 비교 중"] },
      { title: "매장 준비", details: ["직영 12개 매장 바리스타 교육 일정 확정", "메뉴판·POP 디자인 시안 2차 완료"] },
    ],
    scheduleItems: [
      { date: day(3), content: "메뉴판·POP 최종 시안 확정" },
      { date: day(8), content: "직영 매장 바리스타 교육" },
      { date: day(15), content: "봄 신메뉴 3종 출시" },
    ],
    actionItems: [
      { task: "대체 원두 공급처 2곳 견적 받기", owner: "박서준", dueDate: day(2) },
      { task: "메뉴판·POP 최종 시안 공유", owner: "최하은", dueDate: day(3) },
      { task: "바리스타 교육 자료와 레시피 카드 제작", owner: "정우진", dueDate: day(6) },
      { task: "출시 SNS 캠페인 일정표 작성", owner: "이도윤", dueDate: day(5) },
    ],
    decisions: ["출시일은 다음 달 셋째 주 월요일로 확정", "원두 지연에 대비해 대체 공급처를 미리 계약"],
    discussionPoints: [],
    conclusion: "출시일은 그대로 유지하고, 원두 수급을 이번 주 최우선 과제로 둔다. 메뉴 추가 요청은 여름 시즌으로 넘긴다.",
    notes: [
      { id: "n1", elapsed: 410, text: "시음 반응 좋음, 유자 콜드브루 1위" },
      { id: "h1", elapsed: 1320, text: "원두 입고 1주 지연 가능 — 대체 공급처를 이번 주 안에 확보해야 출시일 유지", highlight: true },
      { id: "n2", elapsed: 2050, text: "SNS는 출시 1주 전부터 티저" },
    ],
    transcript: "이번 주 안건은 봄 신메뉴 출시 준비 점검입니다. 레시피는 세 가지 모두 확정됐고요, 사내 시음에서 마흔두 명 중에 서른일곱 명이 다시 사 먹겠다고 했습니다. 제일 걱정되는 건 원두예요. 싱글 오리진 입고가 일주일 정도 늦어질 수 있다고 연락이 왔습니다. 그래서 대체 공급처를 이번 주 안에 두 군데 받아 보겠습니다. 매장 교육은 출시 일주일 전에 직영 열두 곳 모두 진행하고요. SNS는 출시 일주일 전부터 티저를 올리는 걸로 하죠. 출시일은 그대로 갑니다.",
    notionState: "complete",
    notionUrl: NOTION,
  },
  {
    id: "demo-2",
    meetingType: "sales",
    attendees: ["이도윤", "박서준", "한지수(그린오피스 총무팀)"],
    keywords: ["B2B 납품", "사무실 커피", "정기 구독", "견적", "시범 운영"],
    title: "그린오피스 사무실 커피 납품 미팅",
    meetingDate: day(-2),
    meetingTime: "14:00",
    createdAt: at(-2, "14:50"),
    duration: 2700,
    summary: "그린오피스 본사 3개 층(임직원 약 280명)에 원두와 콜드브루를 정기 납품하는 건을 논의함. 한 달 시범 운영 후 연간 계약을 검토하기로 함.",
    workUpdates: [
      { title: "고객 니즈", details: ["층마다 커피 머신은 있으나 원두 품질 불만이 많음", "오후 회의용 콜드브루 대용량 수요"] },
      { title: "예산과 의사결정", details: ["월 예산 350만 원 안팎", "최종 결정은 경영지원본부장, 총무팀이 추천"] },
      { title: "우려 사항", details: ["배송이 늦으면 대체가 어렵다는 점", "기존 업체 계약이 다음 달 말 종료"] },
    ],
    scheduleItems: [
      { date: day(4), content: "그린오피스 견적서 발송" },
      { date: day(12), content: "시범 납품 시작" },
    ],
    actionItems: [
      { task: "3개 층 기준 월 견적서와 구독 옵션 정리", owner: "이도윤", dueDate: day(4) },
      { task: "주 2회 배송 가능 여부 물류팀 확인", owner: "박서준", dueDate: day(3) },
      { task: "시음용 원두 3종 샘플 발송", owner: "이도윤", dueDate: day(1) },
    ],
    decisions: ["한 달 시범 운영 후 연간 계약 검토"],
    discussionPoints: [],
    conclusion: "딜 상태: 제안 단계. 고객 반응이 긍정적이고 기존 계약 종료 시점과 맞아, 견적과 배송 조건만 맞으면 시범 운영으로 이어질 가능성이 높다.",
    notes: [{ id: "n3", elapsed: 980, text: "결정권자: 경영지원본부장" }],
    transcript: "지금 층마다 머신은 있는데 원두가 별로라는 얘기가 계속 나와서요. 오후에 회의가 많아서 콜드브루를 대용량으로 받을 수 있으면 좋겠습니다. 예산은 한 달에 삼백오십만 원 정도로 보고 있어요. 결정은 경영지원본부장님이 하시고 저희 팀이 추천드리는 구조입니다. 기존 업체 계약이 다음 달 말에 끝나니까 그 전에 한 달 정도 시범으로 써 보고 싶어요. 배송만 늦지 않으면 됩니다.",
    notionState: "complete",
    notionUrl: NOTION,
  },
  {
    id: "demo-3",
    meetingType: "oneOnOne",
    attendees: ["김민지", "정우진"],
    keywords: ["성장 목표", "교육 담당", "업무 분담", "피드백"],
    title: "정우진 님 원온원",
    meetingDate: day(-4),
    meetingTime: "16:30",
    createdAt: at(-4, "17:05"),
    duration: 1800,
    summary: "매장 교육 업무가 늘어난 상황과 하반기 성장 목표를 이야기함. 교육 자료 제작을 함께 나눌 사람을 붙이고, 바리스타 트레이너 과정 지원을 검토하기로 함.",
    workUpdates: [
      { title: "진행 상황", details: ["신메뉴 교육 자료 70% 완성", "주 2회 매장 방문 교육이 부담"] },
      { title: "고민과 요청", details: ["교육 자료 디자인을 도와줄 사람이 필요", "바리스타 트레이너 자격 과정에 관심"] },
      { title: "피드백", details: ["매장 점장들의 교육 만족도가 높다는 의견 공유"] },
    ],
    scheduleItems: [{ date: day(10), content: "다음 원온원" }],
    actionItems: [
      { task: "교육 자료 디자인 지원 인력 배정", owner: "김민지", dueDate: day(2) },
      { task: "트레이너 과정 비용과 일정 알아보기", owner: "정우진", dueDate: day(7) },
    ],
    decisions: ["매장 방문 교육은 주 1회로 줄이고 영상 교육을 병행"],
    discussionPoints: [],
    conclusion: "교육 품질은 유지하되 혼자 감당하는 부분을 줄인다. 2주 뒤 원온원에서 트레이너 과정 지원 여부를 정한다.",
    notes: [],
    transcript: "요즘 교육 자료 만드는 것까지 혼자 하다 보니까 매장 방문이 좀 버거워요. 자료 디자인은 누가 같이 봐 주시면 좋겠습니다. 그리고 하반기에는 바리스타 트레이너 과정을 들어 보고 싶어요. 점장님들이 교육 좋다고 하셔서 그건 계속 잘하고 싶고요. 방문은 주 한 번으로 줄이고 영상으로 보완해 보면 어떨까 합니다.",
    notionState: "complete",
    notionUrl: NOTION,
  },
  {
    id: "demo-4",
    meetingType: "brainstorm",
    attendees: ["최하은", "이도윤", "김민지", "박서준"],
    keywords: ["멤버십", "스탬프", "구독 서비스", "텀블러 할인"],
    title: "단골 고객 멤버십 아이디어 회의",
    meetingDate: day(-6),
    meetingTime: "11:00",
    createdAt: at(-6, "11:55"),
    duration: 3000,
    summary: "재방문을 늘리기 위한 멤버십 아이디어 4가지를 검토함. 앱 없이 쓰는 디지털 스탬프와 월 정기 구독을 우선 실험하기로 함.",
    workUpdates: [
      { title: "디지털 스탬프", details: ["카카오톡 채널로 적립, 앱 설치 불필요", "도입 비용이 낮고 바로 시작 가능"] },
      { title: "월 정기 구독", details: ["월 3만9천 원에 하루 한 잔", "매출 예측이 쉬우나 원가 계산이 필요"] },
      { title: "텀블러 할인 확대", details: ["친환경 이미지에 좋지만 재방문 효과는 작음"] },
      { title: "등급제 멤버십", details: ["혜택 설계가 복잡해 이번 분기에는 보류"] },
    ],
    scheduleItems: [{ date: day(9), content: "디지털 스탬프 2개 매장 시범 운영" }],
    actionItems: [
      { task: "카카오톡 채널 스탬프 도구 비교", owner: "최하은", dueDate: day(3) },
      { task: "정기 구독 원가와 손익 계산", owner: "박서준", dueDate: day(5) },
    ],
    decisions: ["디지털 스탬프와 월 구독을 우선 실험", "등급제 멤버십은 보류"],
    discussionPoints: [],
    conclusion: "앱 없이 바로 시작할 수 있는 스탬프부터 2개 매장에서 실험하고, 구독은 손익을 본 뒤 결정한다.",
    notes: [{ id: "h2", elapsed: 1740, text: "구독은 하루 한 잔 기준 원가율 먼저 확인", highlight: true }],
    transcript: "앱을 새로 만드는 건 부담이 크니까 카카오톡 채널로 스탬프를 찍는 게 제일 현실적일 것 같아요. 정기 구독은 한 달에 삼만 구천 원에 하루 한 잔 정도로 생각해 봤는데, 원가부터 계산해 봐야 할 것 같습니다. 텀블러 할인은 이미지에는 좋지만 다시 오게 만드는 효과는 크지 않을 것 같고요. 등급제는 이번 분기에는 너무 복잡하니 미루죠.",
    notionState: "complete",
    notionUrl: NOTION,
  },
  {
    id: "demo-5",
    meetingType: "interview",
    attendees: ["최하은", "고객 인터뷰 참여자 3명"],
    keywords: ["주문 대기", "모바일 주문", "디저트", "좌석"],
    title: "매장 이용 고객 인터뷰",
    meetingDate: day(-8),
    meetingTime: "15:00",
    createdAt: at(-8, "16:10"),
    duration: 3600,
    summary: "평일 오전 단골 고객 3명을 인터뷰함. 출근 시간 주문 대기가 가장 큰 불편이었고, 미리 주문하고 바로 가져가는 방식에 대한 요구가 컸음.",
    workUpdates: [
      { title: "출근 시간 대기", details: ["\"8시 반에는 10분 넘게 기다려서 그냥 나간 적도 있어요\"", "3명 모두 대기 시간을 가장 큰 불편으로 꼽음"] },
      { title: "모바일 주문", details: ["\"미리 주문하고 들러서 가져가기만 하면 좋겠어요\"", "앱 설치보다는 카카오톡 주문을 선호"] },
      { title: "디저트", details: ["오후에는 디저트 종류가 적다는 의견"] },
    ],
    scheduleItems: [],
    actionItems: [
      { task: "출근 시간대 주문 대기 시간 측정", owner: "정우진", dueDate: day(-1) },
      { task: "카카오톡 주문 도입 사례 조사", owner: "최하은", dueDate: day(4) },
    ],
    decisions: [],
    discussionPoints: [],
    conclusion: "출근 시간 대기를 줄이는 미리 주문이 재방문에 가장 큰 영향을 줄 수 있다. 멤버십보다 먼저 검토할 가치가 있다.",
    notes: [],
    transcript: "아침에 출근하면서 들르는데 여덟 시 반쯤에는 십 분 넘게 기다려서 그냥 나간 적도 있어요. 미리 주문해 두고 가져가기만 하면 정말 좋겠어요. 앱을 또 까는 건 귀찮고 카카오톡으로 되면 좋겠고요. 오후에는 디저트가 좀 더 있었으면 해요.",
    notionState: "complete",
    notionUrl: NOTION,
  },
  {
    id: "demo-6",
    meetingType: "minutes",
    attendees: ["김민지", "박서준", "정우진", "이도윤", "최하은"],
    keywords: ["분기 목표", "재방문율", "B2B 매출", "OKR"],
    title: "1분기 목표 킥오프",
    meetingDate: day(-12),
    meetingTime: "09:30",
    createdAt: at(-12, "10:20"),
    duration: 3300,
    summary: "1분기 팀 목표를 확정함. 봄 신메뉴 성공 출시, 재방문율 35% 달성, B2B 정기 납품 고객 5곳 확보를 핵심 결과로 정함.",
    workUpdates: [
      { title: "목표", details: ["O1. 봄 시즌을 루미 커피의 대표 시즌으로 만들기", "O2. 단골 고객과 B2B 고객을 함께 늘리기"] },
      { title: "핵심 결과", details: ["KR1. 신메뉴 3종 출시 후 4주 판매 1만 잔", "KR2. 재방문율 28% → 35%", "KR3. B2B 정기 납품 고객 5곳"] },
    ],
    scheduleItems: [{ date: day(20), content: "1분기 중간 점검" }],
    actionItems: [
      { task: "목표 대시보드 만들기", owner: "김민지", dueDate: day(-6) },
      { task: "재방문율 측정 기준 정리", owner: "박서준", dueDate: day(-5) },
    ],
    decisions: ["목표 점검은 매주 월요일 팀 회의에서"],
    discussionPoints: [],
    conclusion: "1분기는 신메뉴 출시와 재방문에 집중한다. 숫자는 매주 같은 기준으로 본다.",
    notes: [],
    transcript: "1분기 목표는 두 가지로 가겠습니다. 하나는 봄 시즌을 우리 대표 시즌으로 만드는 거고, 하나는 단골이랑 B2B 고객을 같이 늘리는 겁니다. 숫자로는 신메뉴 4주 판매 만 잔, 재방문율 35퍼센트, B2B 정기 납품 다섯 곳을 보겠습니다.",
    notionState: "complete",
    notionUrl: NOTION,
  },
];

export const DEMO_MEETINGS: DemoMeeting[] = MEETINGS.map((meeting) => ({ ...meeting, segments: timed(meeting.transcript, meeting.duration) }));
