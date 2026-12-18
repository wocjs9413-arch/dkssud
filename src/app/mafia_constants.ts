export const MAFIA_CREATOR_TAG = 'mafia_10000';
export const MAFIA_MIN_PLAYERS = 3;
export const MAFIA_MAX_PLAYERS = 16;
export const MAFIA_NIGHT_SECONDS = 30;
export const MAFIA_VOTE_SECONDS = 30;

export type MafiaRole = 'mafia' | 'police' | 'doctor' | 'citizen';
export type MafiaPhase = 'waiting' | 'night' | 'day_discuss' | 'day_vote' | 'ended';
export type MafiaWinner = 'citizen' | 'mafia' | null;

export const ROLE_INFO: Record<
  MafiaRole | 'unknown',
  {
    label: string;
    emoji: string;
    team: '시민 팀' | '마피아 팀' | '미공개';
    description: string;
    badgeClass: string;
  }
> = {
  mafia: {
    label: '마피아',
    emoji: '🔫',
    team: '마피아 팀',
    description: '밤마다 시민 팀 1명을 지목해 제거합니다. 낮에는 정체를 숨기고 시민을 속이세요!',
    badgeClass: 'bg-rose-100 text-rose-700 border-rose-200',
  },
  police: {
    label: '경찰',
    emoji: '🕵️',
    team: '시민 팀',
    description: '밤마다 생존자 1명을 조사해 마피아인지 아닌지 즉시 확인할 수 있습니다.',
    badgeClass: 'bg-blue-100 text-blue-700 border-blue-200',
  },
  doctor: {
    label: '의사',
    emoji: '💉',
    team: '시민 팀',
    description: '밤마다 생존자 1명(자기 자신 포함)을 마피아의 공격으로부터 치료합니다.',
    badgeClass: 'bg-emerald-100 text-emerald-700 border-emerald-200',
  },
  citizen: {
    label: '시민',
    emoji: '🧑‍🌾',
    team: '시민 팀',
    description: '낮 토론과 투표를 통해 마피아를 추리하고 처형하세요!',
    badgeClass: 'bg-amber-100 text-amber-800 border-amber-200',
  },
  unknown: {
    label: '비밀',
    emoji: '❓',
    team: '미공개',
    description: '게임이 끝날 때까지 정체가 비공개입니다.',
    badgeClass: 'bg-gray-100 text-gray-500 border-gray-200',
  },
};

/**
 * 인원 수에 따른 직업 인원 수를 반환합니다.
 * 마피아, 경찰, 의사는 최소 1명 이상 배정됩니다.
 */
export function getMafiaRoleBreakdown(playerCount: number): {
  mafia: number;
  police: number;
  doctor: number;
  citizen: number;
} {
  let mafia = 1;
  if (playerCount >= 6 && playerCount <= 10) mafia = 2;
  else if (playerCount >= 11) mafia = 3;

  const police = 1;
  const doctor = 1;
  const citizen = Math.max(0, playerCount - mafia - police - doctor);

  return { mafia, police, doctor, citizen };
}

/**
 * 참가 인원 수에 맞춰 마피아/경찰/의사/시민 역할을 생성하고 무작위로 섞습니다.
 */
export function assignMafiaRoles(playerCount: number): MafiaRole[] {
  const { mafia, police, doctor, citizen } = getMafiaRoleBreakdown(playerCount);
  const roles: MafiaRole[] = [];

  for (let i = 0; i < mafia; i++) roles.push('mafia');
  for (let i = 0; i < police; i++) roles.push('police');
  for (let i = 0; i < doctor; i++) roles.push('doctor');
  for (let i = 0; i < citizen; i++) roles.push('citizen');

  // Fisher-Yates 셔플
  for (let i = roles.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [roles[i], roles[j]] = [roles[j], roles[i]];
  }

  return roles;
}
