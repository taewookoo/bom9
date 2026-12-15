export type MeetingType = "minutes" | "oneOnOne" | "interview" | "sales" | "brainstorm";

type MeetingTypeSpec = {
  label: string;
  hint: string;
  // Headings for the four fixed analysis sections: work updates, schedule, action items, conclusion.
  sections: [string, string, string, string];
  // Extra analysis guidance; the output schema stays the same for every type.
  guide: string;
};

export const MEETING_TYPES: Record<MeetingType, MeetingTypeSpec> = {
  minutes: {
    label: "회의록",
    hint: "업무 현황, 일정, 액션 아이템",
    sections: ["주요 업무 현황", "주요 일정", "차주 주요 액션 아이템", "회의 결론"],
    guide: "workUpdates는 업무·프로젝트별로 묶고 진행 현황을 정리하세요.",
  },
  oneOnOne: {
    label: "원온원",
    hint: "논의 주제, 피드백, 후속 조치",
    sections: ["논의 주제", "주요 일정", "합의한 후속 조치", "피드백과 결론"],
    guide: "1:1 면담입니다. workUpdates는 논의 주제별(진행 상황, 고민, 요청, 피드백)로 묶으세요. 개인 평가는 원문 그대로 중립적으로 옮기고 해석을 덧붙이지 마세요.",
  },
  interview: {
    label: "유저 인터뷰",
    hint: "발견한 점, 고객 발언, 인사이트",
    sections: ["주요 발견", "언급된 일정", "후속 액션", "인사이트 요약"],
    guide: "사용자 인터뷰입니다. workUpdates 제목은 발견한 주제로 쓰고, details에는 근거가 된 사용자 발언을 짧게 인용(\"…\")하거나 불편·요구 사항을 적으세요. conclusion에는 제품에 주는 시사점을 쓰세요.",
  },
  sales: {
    label: "세일즈 미팅",
    hint: "고객 니즈, 의사결정, 다음 단계",
    sections: ["고객 현황과 니즈", "주요 일정", "다음 단계", "딜 상태와 결론"],
    guide: "고객 영업 미팅입니다. workUpdates는 고객 니즈, 예산, 의사결정자, 도입 일정, 경쟁사, 우려 사항처럼 원문에 나온 항목별로 묶으세요. conclusion에는 현재 딜 상태를 쓰세요.",
  },
  brainstorm: {
    label: "아이디어 회의",
    hint: "아이디어, 장단점, 선정 결과",
    sections: ["나온 아이디어", "주요 일정", "실행 액션", "선정 결과"],
    guide: "아이디어 회의입니다. workUpdates 제목은 아이디어 이름으로, details에는 설명과 언급된 장단점을 쓰세요. decisions에는 채택·보류된 아이디어를 쓰세요.",
  },
};

export const MEETING_TYPE_KEYS = Object.keys(MEETING_TYPES) as MeetingType[];

export function meetingTypeOf(value?: string): MeetingType {
  return value && value in MEETING_TYPES ? value as MeetingType : "minutes";
}

export function parseNames(value: string) {
  return value.split(/[,，\n]/).map((name) => name.trim()).filter(Boolean).slice(0, 20);
}
