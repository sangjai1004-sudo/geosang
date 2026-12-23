/* ==========================================================================
   오사카 2027 — guide-data.js
   가이드북의 모든 기본 콘텐츠(DEFAULT_GUIDE_DATA).
   관리자 모드에서 고친 내용은 localStorage 'osaka_guide_content_v1' 에만 저장되며,
   이 기본값은 언제든 [기본값 복원] 으로 되돌릴 수 있습니다.
   텍스트의 **굵게** 표시는 앱이 <b> 로 안전하게(텍스트 노드만) 렌더링합니다.
   ========================================================================== */
window.DEFAULT_GUIDE_DATA = {
  v: 1,

  /* ---------- 히어로 · 기본 정보 ---------- */
  hero: {
    badge: '10인 가족 · 4박 5일',
    title: '오사카 가족여행',
    titleAccent: '가이드북',
    dates: '2027년 1월 16일(토) – 1월 20일(수)',
    route: '도톤보리 · 교토 프라이빗 투어 · 유니버셜 스튜디오',
    departDate: '2027-01-16',
    departTime: '15:05',
    endDate: '2027-01-20',
    departLabel: '2027.1.16(토) 인천 출발 · 파주팀 15:05'
  },

  /* ---------- 요약 카드 ---------- */
  stats: [
    { key: 't', label: '10명', sub: '파주 5 · 서울 3 · 부산 2' },
    { key: 'c', label: '4박 5일', sub: '1.16(토) – 1.20(수)' },
    { key: 'a', label: '약 879만 원', sub: '항공권 제외 예상 경비' }
  ],
  facts: [
    { k: '가는 편', v: '1.16(토) 인천 → 간사이 · 파주팀 15:05 / 부산팀 14:20' },
    { k: '숙소', v: '시타딘스 난바(2박) → 프리미어호텔 캐빈(2박)' },
    { k: '하이라이트', v: '1.17 자유 일정 · 1.18 교토 투어 · 1.19 유니버셜/우메다' }
  ],

  /* ---------- OVERVIEW: 항공과 숙소 ---------- */
  overview: {
    tag: 'OVERVIEW',
    title: '항공과 숙소',
    lede: '파주팀과 부산팀 출발 시각이 다릅니다. 간사이공항에서 만나 함께 숙소로 이동해요.',
    flights: [
      { when: '1.16(토)', text: '파주팀 에어부산 15:05 인천 출발 · 부산팀 에어부산 14:20 출발 · 간사이공항 오후 5시 도착' },
      { when: '1.20(수)', text: '파주팀 대한항공 10:30 간사이 출발 · 부산팀 에어부산 10:50 출발' }
    ],
    hotels: [
      {
        period: '1.16 – 1.18',
        name: '시타딘스 난바 오사카',
        rooms: '디럭스 트윈룸(3인) 4실 · 2박',
        desc: '난카이 난바역 도보 7분 · 조식 불포함 · 레지던스 라운지 취식 가능 · 잠옷 제공 · 층고 높음',
        mapUrl: 'https://maps.app.goo.gl/cRnDcRGBpWdG2t8N9'
      },
      {
        period: '1.18 – 1.20',
        name: '프리미어호텔 캐빈 프레지던트 오사카',
        rooms: '프리미어 디럭스 트윈룸(2인) 2실 · 패밀리 트윈룸(3인) 2실',
        desc: '미나미모리마치역 연결 · 조식 포함 · 라운지 이용 가능 · 객실 미니바 무료 · 잠옷 제공',
        mapUrl: 'https://maps.app.goo.gl/29ME4R5DKjKFUGGQ6'
      }
    ],
    note: {
      tone: 'y',
      text: '**숙소 이동은 1.18 아침**입니다. 08:30 체크아웃해 투어버스로 새 숙소에 짐을 맡기고 교토로 출발해요. 전날 밤 짐을 미리 싸 두세요. **공항 이동 변경 안내** — 기존 라피트 철도(입국)·공항 드랍(귀국)에서 **공항 왕복 공유 픽업·샌딩**으로 변경됐어요. 전세버스가 아니라 다른 관광객과 합승할 수 있지만, 금액이 줄고 숙소 앞까지 바로 연결돼 더 편해요.'
    }
  },

  /* ---------- 일정 (1.16 – 1.20) ---------- */
  days: [
    {
      id: 'd16', chip: '1.16', chipSub: '토', color: 'coral',
      tag: 'DAY 1', title: '1.16', subtitle: '(토) 도착하는 날',
      lede: '첫 이틀은 난바를 거점으로 가볍게 움직입니다.',
      mediaTop: [],
      timelines: [
        {
          heading: '',
          items: [
            { time: '17:00', title: '간사이공항 도착', desc: '입국 수속 후 집결' },
            { time: '18–19시', title: '숙소 이동 · 시타딘스 체크인', desc: '공항 공유 픽업 이용 (합승 가능 · 시타딘스 숙소 앞까지 연결)' },
            { time: '19:00–', title: '근처 저녁 식사', desc: '편의점도 가능해요' },
            { time: '저녁', title: '도톤보리 일대 자유 일정', desc: '숙소에서 도보 15분' }
          ]
        }
      ],
      mediaBottom: [],
      mapLinks: [ { label: '📍 도톤보리 지도', url: 'https://maps.app.goo.gl/bs9JoUAGH6yt4xNb6' } ],
      note: { tone: 'r', text: '첫날은 이동이 길어요. 저녁은 가볍게, 다음 날 아침 간식은 미리 사 두면 편합니다.' }
    },
    {
      id: 'd17', chip: '1.17', chipSub: '일', color: 'amber',
      tag: 'DAY 2', title: '1.17', subtitle: '(일) 오사카 자유 일정',
      lede: '각자 가고 싶은 곳으로. 저녁 집결 시간만 맞춰 주세요.',
      mediaTop: [ { layout: 'single', photos: [1] } ],
      timelines: [
        {
          heading: '',
          items: [
            { time: '08:00', title: '아침 식사', desc: '근처 식당 또는 편의점 (조식 불포함)' },
            { time: '09:00–', title: '오사카 자유 일정', desc: '도톤보리·난바 관광과 쇼핑, 오사카 명소, 시내 온천 등' },
            { time: '18:00–', title: '저녁 식사 및 자유 일정', desc: '돈키호테 도보 5분, 쓰텐카쿠 전망대 도보 15분' }
          ]
        }
      ],
      mediaBottom: [],
      mapLinks: [ { label: '📍 쓰텐카쿠 전망대 지도', url: 'https://maps.app.goo.gl/ZZosi5Q5cRfnHhQ5A' } ],
      note: { tone: 'g', text: '자유 일정 팁 — **지도** 탭의 저장 목록 ‘2027 오사카’(27곳)를 열어 가고 싶은 곳을 골라 보세요.' }
    },
    {
      id: 'd18', chip: '1.18', chipSub: '교토', color: 'green',
      tag: 'DAY 3 · KYOTO', title: '1.18', subtitle: '(월) 교토 프라이빗 투어',
      lede: '숙소를 옮기는 날입니다. 아침에 체크아웃하고 투어버스로 새 숙소에 짐을 맡긴 뒤 교토로 떠나요.',
      mediaTop: [ { layout: 'trio', photos: [2, 3, 4] } ],
      timelines: [
        {
          heading: '',
          items: [
            { time: '08:00', title: '아침 식사', desc: '조식 불포함 마지막 아침' },
            { time: '08:30', title: '체크아웃 · 짐 맡기기', desc: '투어버스로 새 숙소 이동' },
            { time: '09:00–17:30', title: '교토 투어', desc: '청수사 · 후시미이나리 신사 · 아라시야마 + 후후노유 온천' },
            { time: '18:00–', title: '저녁 식사 · 덴진바스지 상점가', desc: '새 숙소에서 도보 1분부터 시작' }
          ]
        }
      ],
      mediaBottom: [ { layout: 'single', photos: [5] } ],
      mapLinks: [ { label: '📍 덴진바스지 상점가 지도', url: 'https://maps.app.goo.gl/99EgCLkuYfNVoxyw7' } ],
      note: { tone: 'y', text: '**교토 투어 날 챙길 것** — 온천 갈아입을 옷과 작은 수건, 걷는 구간이 많으니 편한 신발. 저녁 복귀 후 객실 확인, 다음 날부터 호텔 조식 포함입니다.' }
    },
    {
      id: 'd19', chip: '1.19', chipSub: '팀별', color: 'violet',
      tag: 'DAY 4 · TEAM DAY', title: '1.19', subtitle: '(화) 팀별 일정',
      lede: '모두 호텔 조식으로 시작해요. 청소년 6명은 유니버셜, 부모 4명은 우메다에서 여유롭게 보냅니다.',
      mediaTop: [ { layout: 'duo', photos: [6, 7] } ],
      timelines: [
        {
          heading: '🎢 청소년팀 6명',
          items: [
            { time: '08:00', title: '호텔 조식', desc: '' },
            { time: '08:30–19:00', title: '유니버셜 스튜디오', desc: '티켓과 간식·이동비 포함 90만 원 산정' },
            { time: '저녁', title: '복귀 후 저녁 식사', desc: '복귀 시간에 맞춰 저녁 장소를 정해요' }
          ]
        },
        {
          heading: '☕ 부모팀 4명',
          items: [
            { time: '08:00', title: '호텔 조식 후 휴식', desc: '' },
            { time: '10:00–17:00', title: '우메다 관광·쇼핑', desc: '기타하마 카페, 나카노시마 공원 산책 등 무리하지 않는 여유 일정' }
          ]
        }
      ],
      mediaBottom: [],
      mapLinks: [ { label: '📍 나카노시마 공원 지도', url: 'https://maps.app.goo.gl/i8y8FZXjWQPQsVTp8' } ],
      note: { tone: 'r', text: '저녁은 청소년팀이 유니버셜에서 복귀한 뒤 함께 식사하고 도보권 자유 일정을 보냅니다. 나카노시마 공원은 숙소에서 도보 10분이에요. 복귀 시간과 저녁 장소를 아침에 정해 두세요.' }
    },
    {
      id: 'd20', chip: '1.20', chipSub: '귀국', color: 'sky',
      tag: 'DAY 5 · HOME', title: '1.20', subtitle: '(수) 귀국',
      lede: '아침 일찍 공항으로 이동합니다. 전날 밤 짐을 미리 싸 두세요.',
      mediaTop: [],
      timelines: [
        {
          heading: '',
          items: [
            { time: '06:30', title: '호텔 조식', desc: '' },
            { time: '07:00', title: '체크아웃 · 공항 이동', desc: '공항 공유 샌딩 이용 (합승 가능 · 숙소 앞 출발)' },
            { time: '08:00', title: '간사이공항 도착 · 탑승 준비', desc: '' },
            { time: '10:30 / 10:50', title: '파주팀 대한항공 10:30 · 부산팀 에어부산 10:50 출발', desc: '' }
          ]
        }
      ],
      mediaBottom: [],
      mapLinks: [],
      note: { tone: 'y', text: '귀국 전날 여권과 탑승 정보를 확인하고, 공유 샌딩 픽업 시간을 다시 확인하세요. 조식은 06:30, 출발은 07:00입니다.' }
    }
  ],

  /* ---------- 예상 경비와 분담 ---------- */
  budget: {
    tag: 'BUDGET',
    title: '예상 경비와 분담',
    lede: '항공권을 제외한 총 예상 경비는 약 8,790,000원, 1인당 약 88만 원입니다. 결제 전 항목은 환율과 예약 조건에 따라 달라질 수 있어요.',
    headcount: 10,
    items: [
      { name: '숙박', detail: '시타딘스 4실 2박 1,543,900원 · 프리미어 디럭스 2실 74,436엔(결제 전, 약 62만 원) · 패밀리 트윈룸 2실 777,054원', amount: 2940954 },
      { name: '투어·입장', detail: '교토 프라이빗 투어 110만 · 유니버셜 티켓·간식·이동 90만 · 기타 온천·입장 50만', amount: 2500000 },
      { name: '교통', detail: '시내 교통 · 공항 왕복 공유 픽업·샌딩 (합승 가능 · 숙소 앞 연결, 기존 대비 절감 예정)', amount: 550000 },
      { name: '식비·간식', detail: '식사 6끼와 마트·베이커리 등 200만 · 간식·카페 30만', amount: 2300000 },
      { name: '기타', detail: '숙박세·예비비 (1인 5만 × 10인)', amount: 500000 }
    ],
    splits: [
      { key: 't', team: '파주팀', amount: '450만 원', note: '88만 × 5인 기준 조정' },
      { key: 'c', team: '서울팀', amount: '264만 원', note: '88만 × 3인' },
      { key: 'a', team: '부산팀', amount: '166만 원', note: '88만 × 2인 기준 조정' }
    ],
    foot: '※ 항공권은 별도이며, 현장 결제·환율 변동에 따라 최종 금액이 달라질 수 있습니다.'
  },

  /* ---------- 지도 링크 모음 ---------- */
  maps: {
    tag: 'MAPS & CHECKLIST',
    title: '지도 링크 모음',
    lede: '눌러서 바로 길찾기를 여세요.',
    saved: {
      badge: '★ 저장 목록',
      title: '오사카 지도 저장 목록 ‘2027 오사카’',
      desc: '장소 27곳이 저장돼 있어요. 1.17 자유 일정에 가고 싶은 곳을 골라 보세요.',
      label: '🗺️ ‘2027 오사카’ 지도 열기 (27곳)',
      url: 'https://maps.app.goo.gl/xr5d49NCCH5oaa9M9'
    },
    placesTitle: '숙소 · 명소 6곳 원탭 길찾기',
    places: [
      { icon: '🏨', name: '시타딘스 난바 오사카', desc: '1.16–1.18 숙소 · 난바역 도보 7분', url: 'https://maps.app.goo.gl/cRnDcRGBpWdG2t8N9' },
      { icon: '🏨', name: '프리미어호텔 캐빈 프레지던트', desc: '1.18–1.20 숙소 · 미나미모리마치역 연결', url: 'https://maps.app.goo.gl/29ME4R5DKjKFUGGQ6' },
      { icon: '📍', name: '도톤보리', desc: '1.16 저녁 산책 · 숙소에서 도보 15분', url: 'https://maps.app.goo.gl/bs9JoUAGH6yt4xNb6' },
      { icon: '📍', name: '쓰텐카쿠 전망대', desc: '1.17 자유 일정 · 숙소에서 도보 15분', url: 'https://maps.app.goo.gl/ZZosi5Q5cRfnHhQ5A' },
      { icon: '📍', name: '덴진바스지 상점가', desc: '1.18 저녁 · 새 숙소에서 도보 1분', url: 'https://maps.app.goo.gl/99EgCLkuYfNVoxyw7' },
      { icon: '📍', name: '나카노시마 공원', desc: '1.19 부모팀 산책 · 숙소에서 도보 10분', url: 'https://maps.app.goo.gl/i8y8FZXjWQPQsVTp8' }
    ]
  }
};
