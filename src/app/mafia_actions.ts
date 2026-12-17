'use server';

import { createClient } from '@/utils/supabase/server';
import {
  MAFIA_CREATOR_TAG,
  MAFIA_MIN_PLAYERS,
  MAFIA_MAX_PLAYERS,
  MAFIA_NIGHT_SECONDS,
  MAFIA_VOTE_SECONDS,
  MafiaRole,
  MafiaPhase,
  MafiaWinner,
  assignMafiaRoles,
} from '@/app/mafia_constants';

export interface MafiaPoliceFinding {
  round: number;
  targetId: string;
  targetName: string;
  isMafia: boolean;
}

export interface MafiaChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  channel: 'public' | 'mafia' | 'ghost' | 'system';
  createdAt: number;
}

export interface MafiaPlayerInternal {
  id?: string;
  room_id: string;
  student_id: string;
  student_name: string;
  joinOrder: number;
  role: MafiaRole | null;
  isAlive: boolean;
  nightTarget: string | null;
  nightActed: boolean;
  voteTarget: string | null;
  policeFindings: MafiaPoliceFinding[];
}

export interface MafiaPlayerPublic {
  student_id: string;
  student_name: string;
  joinOrder: number;
  isHost: boolean;
  role: MafiaRole | 'unknown' | null;
  isAlive: boolean;
  nightActed: boolean;
  hasVoted: boolean;
  voteTarget: string | null; // day_vote 종료 후 결과나 본인이 선택한 대상 확인용
}

export interface MafiaRoomMetaInternal {
  phase: MafiaPhase;
  round: number;
  nextJoinOrder: number;
  discussSeconds: number;
  phaseEndsAt: number | null;
  winner: MafiaWinner;
  lastAnnouncement: string;
  chats: MafiaChatMessage[];
}

export interface MafiaRoomPublic {
  id: string;
  room_code: string;
  status: 'waiting' | 'playing' | 'ended';
  created_at?: string;
  phase: MafiaPhase;
  round: number;
  discussSeconds: number;
  phaseEndsAt: number | null;
  serverNow: number;
  hostStudentId: string | null;
  winner: MafiaWinner;
  lastAnnouncement: string;
  players: MafiaPlayerPublic[];
  myRole: MafiaRole | null;
  myNightTarget: string | null;
  myVoteTarget: string | null;
  myPoliceFindings: MafiaPoliceFinding[];
  chats: MafiaChatMessage[];
}

function createInitialMeta(discussSeconds: number = 90): MafiaRoomMetaInternal {
  return {
    phase: 'waiting',
    round: 0,
    nextJoinOrder: 1,
    discussSeconds,
    phaseEndsAt: null,
    winner: null,
    lastAnnouncement: '대기실입니다. 참가자들이 모두 모이면 방장이 게임을 시작해 주세요!',
    chats: [],
  };
}

function parseMeta(rawNumbers: unknown): MafiaRoomMetaInternal {
  const raw = Array.isArray(rawNumbers) ? rawNumbers[0] : rawNumbers;
  if (raw && typeof raw === 'object' && 'phase' in raw) {
    return raw as MafiaRoomMetaInternal;
  }
  return createInitialMeta();
}

function parsePlayerRow(row: {
  id?: string;
  room_id: string;
  student_id: string;
  student_name: string;
  board: unknown;
}): MafiaPlayerInternal {
  const raw = Array.isArray(row.board) ? row.board[0] : row.board;
  const data = raw && typeof raw === 'object' ? (raw as Partial<MafiaPlayerInternal>) : {};
  return {
    id: row.id,
    room_id: row.room_id,
    student_id: row.student_id,
    student_name: row.student_name,
    joinOrder: typeof data.joinOrder === 'number' ? data.joinOrder : 999999,
    role: data.role ?? null,
    isAlive: typeof data.isAlive === 'boolean' ? data.isAlive : true,
    nightTarget: data.nightTarget ?? null,
    nightActed: Boolean(data.nightActed),
    voteTarget: data.voteTarget ?? null,
    policeFindings: Array.isArray(data.policeFindings) ? data.policeFindings : [],
  };
}

function sortByJoinOrder(players: MafiaPlayerInternal[]): MafiaPlayerInternal[] {
  return [...players].sort((a, b) => a.joinOrder - b.joinOrder);
}

function makeChat(
  senderId: string,
  senderName: string,
  text: string,
  channel: MafiaChatMessage['channel'] = 'public'
): MafiaChatMessage {
  return {
    id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    senderId,
    senderName,
    text,
    channel,
    createdAt: Date.now(),
  };
}

async function savePlayerState(player: MafiaPlayerInternal) {
  const supabase = await createClient();
  const payload = {
    joinOrder: player.joinOrder,
    role: player.role,
    isAlive: player.isAlive,
    nightTarget: player.nightTarget,
    nightActed: player.nightActed,
    voteTarget: player.voteTarget,
    policeFindings: player.policeFindings,
  };
  await supabase
    .from('streams_players')
    .update({
      student_name: player.student_name,
      board: [payload],
      updated_at: new Date().toISOString(),
    })
    .eq('room_id', player.room_id)
    .eq('student_id', player.student_id);
}

async function saveRoomMeta(
  roomId: string,
  meta: MafiaRoomMetaInternal,
  status?: 'waiting' | 'playing' | 'ended'
) {
  const supabase = await createClient();
  const trimmedChats = meta.chats.slice(-80);
  const payload: Record<string, unknown> = {
    numbers: [{ ...meta, chats: trimmedChats }],
  };
  if (status) payload.status = status;

  await supabase
    .from('streams_rooms')
    .update(payload)
    .eq('id', roomId)
    .eq('created_by', MAFIA_CREATOR_TAG);
}

async function loadRoomFull(roomId: string): Promise<{
  roomRow: { id: string; room_code: string; status: string; created_at?: string; numbers: unknown };
  meta: MafiaRoomMetaInternal;
  players: MafiaPlayerInternal[];
} | null> {
  const supabase = await createClient();
  const { data: roomRow, error } = await supabase
    .from('streams_rooms')
    .select('*')
    .eq('id', roomId)
    .eq('created_by', MAFIA_CREATOR_TAG)
    .maybeSingle();

  if (error || !roomRow) return null;

  const { data: playerRows } = await supabase
    .from('streams_players')
    .select('*')
    .eq('room_id', roomRow.id);

  const players = sortByJoinOrder((playerRows || []).map(parsePlayerRow));
  const meta = parseMeta(roomRow.numbers);

  return { roomRow, meta, players };
}

function checkWinner(players: MafiaPlayerInternal[]): MafiaWinner {
  const aliveMafia = players.filter((p) => p.isAlive && p.role === 'mafia').length;
  const aliveCitizens = players.filter((p) => p.isAlive && p.role !== 'mafia').length;

  if (aliveMafia === 0 && players.length > 0) return 'citizen';
  if (aliveMafia > 0 && aliveMafia >= aliveCitizens) return 'mafia';
  return null;
}

function buildPublicRoom(
  roomRow: { id: string; room_code: string; status: string; created_at?: string },
  meta: MafiaRoomMetaInternal,
  players: MafiaPlayerInternal[],
  requesterId?: string
): MafiaRoomPublic {
  const sorted = sortByJoinOrder(players);
  const hostStudentId = sorted.length > 0 ? sorted[0].student_id : null;
  const me = requesterId ? sorted.find((p) => p.student_id === requesterId) : undefined;
  const isEnded = meta.phase === 'ended';

  const publicPlayers: MafiaPlayerPublic[] = sorted.map((p) => {
    const isMe = p.student_id === requesterId;
    const isFellowMafia = me?.role === 'mafia' && p.role === 'mafia';
    const visibleRole: MafiaRole | 'unknown' | null =
      meta.phase === 'waiting'
        ? null
        : isEnded || isMe || isFellowMafia
        ? p.role
        : 'unknown';

    return {
      student_id: p.student_id,
      student_name: p.student_name,
      joinOrder: p.joinOrder,
      isHost: p.student_id === hostStudentId,
      role: visibleRole,
      isAlive: p.isAlive,
      nightActed: p.nightActed,
      hasVoted: p.voteTarget !== null,
      voteTarget: isMe || isEnded ? p.voteTarget : null,
    };
  });

  // 채팅 필터링: 마피아 전용 채팅은 마피아와 종료 후에만, 유령 채팅은 사망자와 종료 후에만 공개
  const visibleChats = meta.chats.filter((c) => {
    if (isEnded) return true;
    if (c.channel === 'mafia') return me?.role === 'mafia';
    if (c.channel === 'ghost') return me ? !me.isAlive : false;
    return true;
  });

  return {
    id: roomRow.id,
    room_code: roomRow.room_code,
    status: roomRow.status as 'waiting' | 'playing' | 'ended',
    created_at: roomRow.created_at,
    phase: meta.phase,
    round: meta.round,
    discussSeconds: meta.discussSeconds,
    phaseEndsAt: meta.phaseEndsAt,
    serverNow: Date.now(),
    hostStudentId,
    winner: meta.winner,
    lastAnnouncement: meta.lastAnnouncement,
    players: publicPlayers,
    myRole: me?.role ?? null,
    myNightTarget: me?.nightTarget ?? null,
    myVoteTarget: me?.voteTarget ?? null,
    myPoliceFindings: me?.policeFindings ?? [],
    chats: visibleChats,
  };
}

// 밤 행동 결과 정산 -> 낮 토론 또는 게임 종료로 전환
async function resolveNightPhase(
  roomId: string,
  meta: MafiaRoomMetaInternal,
  players: MafiaPlayerInternal[]
) {
  const aliveMafia = players.filter((p) => p.isAlive && p.role === 'mafia' && p.nightTarget);
  const aliveDoctor = players.find((p) => p.isAlive && p.role === 'doctor' && p.nightTarget);

  // 마피아 타겟 집계 (다수 마피아일 경우 최다 지목, 동률 시 첫 번째 선택)
  let killTargetId: string | null = null;
  if (aliveMafia.length > 0) {
    const counts: Record<string, number> = {};
    for (const m of aliveMafia) {
      if (m.nightTarget) counts[m.nightTarget] = (counts[m.nightTarget] || 0) + 1;
    }
    killTargetId = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  }

  const healedTargetId = aliveDoctor?.nightTarget ?? null;
  let announcement = '';

  if (killTargetId && killTargetId === healedTargetId) {
    const targetPlayer = players.find((p) => p.student_id === killTargetId);
    announcement = `🌅 ${meta.round}일차 아침이 밝았습니다! 💉 의사의 극적인 치료로 [${targetPlayer?.student_name || '누군가'}] 님이 살아남았습니다!`;
  } else if (killTargetId) {
    const targetPlayer = players.find((p) => p.student_id === killTargetId);
    if (targetPlayer && targetPlayer.isAlive) {
      targetPlayer.isAlive = false;
      await savePlayerState(targetPlayer);
      announcement = `🌅 ${meta.round}일차 아침이 밝았습니다. 💀 간밤에 [${targetPlayer.student_name}] 님이 마피아에게 습격당해 사망했습니다.`;
    } else {
      announcement = `🌅 ${meta.round}일차 아침이 밝았습니다. 간밤에는 아무 일도 일어나지 않았습니다.`;
    }
  } else {
    announcement = `🌅 ${meta.round}일차 아침이 밝았습니다. 간밤에는 아무 일도 일어나지 않았습니다.`;
  }

  // 밤 행동 초기화
  for (const p of players) {
    if (p.nightTarget !== null || p.nightActed) {
      p.nightTarget = null;
      p.nightActed = false;
      await savePlayerState(p);
    }
  }

  const winner = checkWinner(players);
  if (winner) {
    const winMsg =
      winner === 'citizen'
        ? '🎉 모든 마피아를 물리쳤습니다! 시민 팀 승리!'
        : '🕶️ 마피아가 마을을 장악했습니다! 마피아 팀 승리!';
    const nextMeta: MafiaRoomMetaInternal = {
      ...meta,
      phase: 'ended',
      phaseEndsAt: null,
      winner,
      lastAnnouncement: `${announcement} → ${winMsg}`,
      chats: [...meta.chats, makeChat('system', '사회자', `${announcement} ${winMsg}`, 'system')],
    };
    await saveRoomMeta(roomId, nextMeta, 'ended');
    return;
  }

  const discussEnd =
    meta.discussSeconds > 0 ? Date.now() + meta.discussSeconds * 1000 : null;
  const nextMeta: MafiaRoomMetaInternal = {
    ...meta,
    phase: 'day_discuss',
    phaseEndsAt: discussEnd,
    lastAnnouncement: `${announcement} 이제 낮 토론 시간입니다!`,
    chats: [...meta.chats, makeChat('system', '사회자', announcement, 'system')],
  };
  await saveRoomMeta(roomId, nextMeta, 'playing');
}

// 낮 투표 결과 정산 -> 다음 밤 또는 게임 종료로 전환
async function resolveVotePhase(
  roomId: string,
  meta: MafiaRoomMetaInternal,
  players: MafiaPlayerInternal[]
) {
  const alivePlayers = players.filter((p) => p.isAlive);
  const tally: Record<string, number> = {};

  for (const p of alivePlayers) {
    if (p.voteTarget && p.voteTarget !== 'SKIP') {
      tally[p.voteTarget] = (tally[p.voteTarget] || 0) + 1;
    }
  }

  const entries = Object.entries(tally).sort((a, b) => b[1] - a[1]);
  let announcement = '';

  if (entries.length === 0) {
    announcement = `🗳️ 투표 결과: 모두 기권하여 아무도 처형되지 않았습니다.`;
  } else if (entries.length >= 2 && entries[0][1] === entries[1][1]) {
    announcement = `🗳️ 투표 결과: 최다 득표 동률(${entries[0][1]}표)이 발생해 아무도 처형되지 않았습니다.`;
  } else {
    const executedId = entries[0][0];
    const votes = entries[0][1];
    const executedPlayer = players.find((p) => p.student_id === executedId);
    if (executedPlayer) {
      executedPlayer.isAlive = false;
      await savePlayerState(executedPlayer);
      announcement = `⚖️ 투표 결과: [${executedPlayer.student_name}] 님이 ${votes}표로 처형되었습니다!`;
    }
  }

  // 투표값 초기화
  for (const p of players) {
    if (p.voteTarget !== null) {
      p.voteTarget = null;
      await savePlayerState(p);
    }
  }

  const winner = checkWinner(players);
  if (winner) {
    const winMsg =
      winner === 'citizen'
        ? '🎉 모든 마피아를 찾아냈습니다! 시민 팀 승리!'
        : '🕶️ 마피아 수와 시민 수가 같아졌습니다! 마피아 팀 승리!';
    const nextMeta: MafiaRoomMetaInternal = {
      ...meta,
      phase: 'ended',
      phaseEndsAt: null,
      winner,
      lastAnnouncement: `${announcement} → ${winMsg}`,
      chats: [...meta.chats, makeChat('system', '사회자', `${announcement} ${winMsg}`, 'system')],
    };
    await saveRoomMeta(roomId, nextMeta, 'ended');
    return;
  }

  const nextRound = meta.round + 1;
  const nextMeta: MafiaRoomMetaInternal = {
    ...meta,
    phase: 'night',
    round: nextRound,
    phaseEndsAt: Date.now() + MAFIA_NIGHT_SECONDS * 1000,
    lastAnnouncement: `${announcement} 🌙 ${nextRound}일차 밤이 되었습니다. 마피아·경찰·의사는 행동을 선택해 주세요.`,
    chats: [
      ...meta.chats,
      makeChat('system', '사회자', `${announcement} 🌙 ${nextRound}일차 밤이 되었습니다.`, 'system'),
    ],
  };
  await saveRoomMeta(roomId, nextMeta, 'playing');
}

// ── 1. 방 생성 (누구나 생성 가능, 생성자가 1번 입장으로 방장) ──
export async function createMafiaRoomAction(
  creatorId: string,
  creatorName: string,
  discussSeconds: number = 90
): Promise<{ success: boolean; room?: MafiaRoomPublic; error?: string }> {
  try {
    const supabase = await createClient();
    const cleanName = creatorName.trim() || '방장';
    const initialMeta = createInitialMeta(discussSeconds);
    initialMeta.nextJoinOrder = 2;
    initialMeta.chats = [
      makeChat('system', '사회자', `☕ [${cleanName}] 님이 마피아 게임 방을 만들었습니다! (방장: ${cleanName})`, 'system'),
    ];

    for (let attempt = 0; attempt < 5; attempt++) {
      const roomCode = Math.floor(1000 + Math.random() * 9000).toString();
      const { data: roomData, error: roomErr } = await supabase
        .from('streams_rooms')
        .insert([
          {
            room_code: roomCode,
            created_by: MAFIA_CREATOR_TAG,
            numbers: [initialMeta],
            status: 'waiting',
          },
        ])
        .select()
        .single();

      if (!roomErr && roomData) {
        const hostData = {
          joinOrder: 1,
          role: null,
          isAlive: true,
          nightTarget: null,
          nightActed: false,
          voteTarget: null,
          policeFindings: [],
        };
        await supabase.from('streams_players').insert([
          {
            room_id: roomData.id,
            student_id: creatorId,
            student_name: cleanName,
            board: [hostData],
            score: 0,
          },
        ]);

        const full = await loadRoomFull(roomData.id);
        if (!full) return { success: false, error: '방 로드 실패' };
        return {
          success: true,
          room: buildPublicRoom(full.roomRow, full.meta, full.players, creatorId),
        };
      }
    }

    return { success: false, error: '방 코드 생성에 실패했습니다. 다시 시도해 주세요.' };
  } catch (e) {
    console.error('createMafiaRoomAction error:', e);
    return { success: false, error: '방 생성 중 오류가 발생했습니다.' };
  }
}

// ── 2. 열려 있는 쉬는시간 마피아 방 목록 조회 ──
export async function getOpenMafiaRoomsAction(): Promise<{
  success: boolean;
  rooms?: { id: string; room_code: string; status: string; playerCount: number; hostName: string; created_at?: string }[];
  error?: string;
}> {
  try {
    const supabase = await createClient();
    const { data: rooms, error } = await supabase
      .from('streams_rooms')
      .select('*')
      .eq('created_by', MAFIA_CREATOR_TAG)
      .order('created_at', { ascending: false })
      .limit(20);

    if (error) return { success: false, error: error.message };

    const result: {
      id: string;
      room_code: string;
      status: string;
      playerCount: number;
      hostName: string;
      created_at?: string;
    }[] = [];

    for (const r of rooms || []) {
      const { data: playerRows } = await supabase
        .from('streams_players')
        .select('*')
        .eq('room_id', r.id);

      const players = sortByJoinOrder((playerRows || []).map(parsePlayerRow));
      if (players.length === 0) continue; // 빈 방 제외

      result.push({
        id: r.id,
        room_code: r.room_code,
        status: r.status,
        playerCount: players.length,
        hostName: players[0].student_name,
        created_at: r.created_at,
      });
    }

    return { success: true, rooms: result };
  } catch (e) {
    console.error('getOpenMafiaRoomsAction error:', e);
    return { success: false, error: '방 목록 조회 실패' };
  }
}

// ── 3. 방 입장 ──
export async function joinMafiaRoomAction(
  roomCode: string,
  studentId: string,
  studentName: string
): Promise<{ success: boolean; room?: MafiaRoomPublic; error?: string }> {
  try {
    const supabase = await createClient();
    const cleanName = studentName.trim() || '학생';

    const { data: roomRow, error: roomErr } = await supabase
      .from('streams_rooms')
      .select('*')
      .eq('room_code', roomCode.trim())
      .eq('created_by', MAFIA_CREATOR_TAG)
      .maybeSingle();

    if (roomErr || !roomRow) {
      return { success: false, error: '존재하지 않는 마피아 방 코드입니다.' };
    }

    const full = await loadRoomFull(roomRow.id);
    if (!full) return { success: false, error: '방 정보를 불러올 수 없습니다.' };

    const existing = full.players.find((p) => p.student_id === studentId);
    if (existing) {
      existing.student_name = cleanName;
      await savePlayerState(existing);
      const refreshed = await loadRoomFull(roomRow.id);
      return {
        success: true,
        room: buildPublicRoom(refreshed!.roomRow, refreshed!.meta, refreshed!.players, studentId),
      };
    }

    if (full.meta.phase !== 'waiting') {
      return { success: false, error: '이미 게임이 진행 중인 방입니다! 다음 판을 기다려 주세요.' };
    }

    if (full.players.length >= MAFIA_MAX_PLAYERS) {
      return { success: false, error: `최대 인원(${MAFIA_MAX_PLAYERS}명)이 가득 찼습니다!` };
    }

    const assignOrder = full.meta.nextJoinOrder;
    full.meta.nextJoinOrder = assignOrder + 1;
    full.meta.chats = [
      ...full.meta.chats,
      makeChat('system', '사회자', `👋 [${cleanName}] 님이 방에 입장했습니다.`, 'system'),
    ];
    await saveRoomMeta(roomRow.id, full.meta);

    const newPlayerData = {
      joinOrder: assignOrder,
      role: null,
      isAlive: true,
      nightTarget: null,
      nightActed: false,
      voteTarget: null,
      policeFindings: [],
    };

    await supabase.from('streams_players').insert([
      {
        room_id: roomRow.id,
        student_id: studentId,
        student_name: cleanName,
        board: [newPlayerData],
        score: 0,
      },
    ]);

    const refreshed = await loadRoomFull(roomRow.id);
    return {
      success: true,
      room: buildPublicRoom(refreshed!.roomRow, refreshed!.meta, refreshed!.players, studentId),
    };
  } catch (e) {
    console.error('joinMafiaRoomAction error:', e);
    return { success: false, error: '방 입장 중 오류가 발생했습니다.' };
  }
}

// ── 4. 방 상태 조회 (+ 시간 만료 시 자동 단계 전환) ──
export async function getMafiaRoomAction(
  roomCode: string,
  requesterId?: string
): Promise<{ success: boolean; room?: MafiaRoomPublic; error?: string }> {
  try {
    const supabase = await createClient();
    const { data: roomRow } = await supabase
      .from('streams_rooms')
      .select('id')
      .eq('room_code', roomCode.trim())
      .eq('created_by', MAFIA_CREATOR_TAG)
      .maybeSingle();

    if (!roomRow) {
      return { success: false, error: '존재하지 않거나 종료된 방입니다.' };
    }

    let full = await loadRoomFull(roomRow.id);
    if (!full) return { success: false, error: '방 데이터를 불러올 수 없습니다.' };

    // 타이머 자동 만료 체크 (방장이 우선 처리하고, 방장이 느리면 1.5초 뒤 다른 클라이언트 요청도 처리)
    const hostId = full.players.length > 0 ? full.players[0].student_id : null;
    const graceMs = requesterId === hostId ? 0 : 1500;

    if (full.meta.phaseEndsAt && Date.now() >= full.meta.phaseEndsAt + graceMs) {
      if (full.meta.phase === 'night') {
        await resolveNightPhase(full.roomRow.id, full.meta, full.players);
        full = (await loadRoomFull(roomRow.id))!;
      } else if (full.meta.phase === 'day_discuss') {
        const nextMeta: MafiaRoomMetaInternal = {
          ...full.meta,
          phase: 'day_vote',
          phaseEndsAt: Date.now() + MAFIA_VOTE_SECONDS * 1000,
          lastAnnouncement: '🗳️ 토론 시간이 종료되었습니다! 마피아로 의심되는 사람에게 투표하세요.',
          chats: [
            ...full.meta.chats,
            makeChat('system', '사회자', '🗳️ 투표가 시작되었습니다! 의심되는 참가자를 선택해 주세요.', 'system'),
          ],
        };
        await saveRoomMeta(full.roomRow.id, nextMeta, 'playing');
        full = (await loadRoomFull(roomRow.id))!;
      } else if (full.meta.phase === 'day_vote') {
        await resolveVotePhase(full.roomRow.id, full.meta, full.players);
        full = (await loadRoomFull(roomRow.id))!;
      }
    }

    return {
      success: true,
      room: buildPublicRoom(full.roomRow, full.meta, full.players, requesterId),
    };
  } catch (e) {
    console.error('getMafiaRoomAction error:', e);
    return { success: false, error: '방 조회 오류' };
  }
}

// ── 5. 방 나가기 (남아있는 인원 중 가장 먼저 들어온 사람이 자동으로 방장 승계!) ──
export async function leaveMafiaRoomAction(
  roomId: string,
  studentId: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = await createClient();
    const full = await loadRoomFull(roomId);
    if (!full) return { success: true };

    const leavingPlayer = full.players.find((p) => p.student_id === studentId);
    const prevHostId = full.players.length > 0 ? full.players[0].student_id : null;

    await supabase
      .from('streams_players')
      .delete()
      .eq('room_id', roomId)
      .eq('student_id', studentId);

    const remaining = full.players.filter((p) => p.student_id !== studentId);

    if (remaining.length === 0) {
      // 아무도 남지 않으면 방 삭제
      await supabase
        .from('streams_rooms')
        .delete()
        .eq('id', roomId)
        .eq('created_by', MAFIA_CREATOR_TAG);
      return { success: true };
    }

    // 남은 인원 중 가장 먼저 들어온 인원(remaining[0])이 방장!
    const newHost = remaining[0];
    const msgs: MafiaChatMessage[] = [...full.meta.chats];

    if (leavingPlayer) {
      msgs.push(
        makeChat('system', '사회자', `🚪 [${leavingPlayer.student_name}] 님이 방을 나갔습니다.`, 'system')
      );
    }
    if (prevHostId === studentId) {
      msgs.push(
        makeChat(
          'system',
          '사회자',
          `👑 기존 방장이 나가서 가장 먼저 입장해 있던 [${newHost.student_name}] 님이 새로운 방장이 되었습니다!`,
          'system'
        )
      );
    }

    // 게임 진행 중에 나갔다면 승리 조건 재확인
    if (full.meta.phase !== 'waiting' && full.meta.phase !== 'ended') {
      const winner = checkWinner(remaining);
      if (winner) {
        const winMsg =
          winner === 'citizen'
            ? '🎉 마피아가 모두 떠나 시민 팀이 승리했습니다!'
            : '🕶️ 인원 변동으로 마피아 팀이 승리했습니다!';
        msgs.push(makeChat('system', '사회자', winMsg, 'system'));
        await saveRoomMeta(
          roomId,
          {
            ...full.meta,
            phase: 'ended',
            phaseEndsAt: null,
            winner,
            lastAnnouncement: winMsg,
            chats: msgs,
          },
          'ended'
        );
        return { success: true };
      }
    }

    await saveRoomMeta(roomId, { ...full.meta, chats: msgs });
    return { success: true };
  } catch (e) {
    console.error('leaveMafiaRoomAction error:', e);
    return { success: false, error: '방 나가기 처리 중 오류 발생' };
  }
}

// ── 6. 방장: 게임 시작 (직업 배분 + 1일차 밤 시작) ──
export async function startMafiaGameAction(
  roomId: string,
  requesterId: string,
  discussSeconds: number = 90
): Promise<{ success: boolean; room?: MafiaRoomPublic; error?: string }> {
  try {
    const full = await loadRoomFull(roomId);
    if (!full) return { success: false, error: '방을 찾을 수 없습니다.' };

    const hostId = full.players.length > 0 ? full.players[0].student_id : null;
    if (requesterId !== hostId) {
      return { success: false, error: '방장만 게임을 시작할 수 있습니다!' };
    }

    if (full.players.length < MAFIA_MIN_PLAYERS) {
      return {
        success: false,
        error: `최소 ${MAFIA_MIN_PLAYERS}명 이상 모여야 게임을 시작할 수 있습니다! (현재 ${full.players.length}명)`,
      };
    }

    const assignedRoles = assignMafiaRoles(full.players.length);
    for (let i = 0; i < full.players.length; i++) {
      const p = full.players[i];
      p.role = assignedRoles[i];
      p.isAlive = true;
      p.nightTarget = null;
      p.nightActed = false;
      p.voteTarget = null;
      p.policeFindings = [];
      await savePlayerState(p);
    }

    const nextMeta: MafiaRoomMetaInternal = {
      ...full.meta,
      phase: 'night',
      round: 1,
      discussSeconds,
      phaseEndsAt: Date.now() + MAFIA_NIGHT_SECONDS * 1000,
      winner: null,
      lastAnnouncement:
        '🌙 1일차 밤이 되었습니다! 자신의 역할을 확인하고, 마피아·경찰·의사는 행동을 선택해 주세요.',
      chats: [
        ...full.meta.chats,
        makeChat('system', '사회자', '🎮 마피아 게임이 시작되었습니다! 🌙 1일차 밤입니다.', 'system'),
      ],
    };

    await saveRoomMeta(roomId, nextMeta, 'playing');

    const updated = await loadRoomFull(roomId);
    return {
      success: true,
      room: buildPublicRoom(updated!.roomRow, updated!.meta, updated!.players, requesterId),
    };
  } catch (e) {
    console.error('startMafiaGameAction error:', e);
    return { success: false, error: '게임 시작 실패' };
  }
}

// ── 7. 밤 행동 제출 (마피아 살해 / 경찰 조사 / 의사 치료) ──
export async function submitMafiaNightAction(
  roomId: string,
  studentId: string,
  targetStudentId: string
): Promise<{ success: boolean; room?: MafiaRoomPublic; error?: string }> {
  try {
    const full = await loadRoomFull(roomId);
    if (!full) return { success: false, error: '방을 찾을 수 없습니다.' };
    if (full.meta.phase !== 'night') {
      return { success: false, error: '현재 밤 행동 단계가 아닙니다.' };
    }

    const actor = full.players.find((p) => p.student_id === studentId);
    if (!actor || !actor.isAlive) {
      return { success: false, error: '생존한 참가자만 행동할 수 있습니다.' };
    }
    if (actor.role === 'citizen') {
      return { success: false, error: '시민은 밤에 특별한 행동이 없습니다.' };
    }

    const target = full.players.find((p) => p.student_id === targetStudentId && p.isAlive);
    if (!target) {
      return { success: false, error: '유효한 생존 대상을 선택해 주세요.' };
    }

    if (actor.role === 'police') {
      if (actor.nightActed) {
        return { success: false, error: '이번 밤에 이미 조사를 완료했습니다!' };
      }
      actor.nightTarget = targetStudentId;
      actor.nightActed = true;
      actor.policeFindings = [
        ...actor.policeFindings,
        {
          round: full.meta.round,
          targetId: target.student_id,
          targetName: target.student_name,
          isMafia: target.role === 'mafia',
        },
      ];
      await savePlayerState(actor);
    } else {
      // 마피아 / 의사
      actor.nightTarget = targetStudentId;
      actor.nightActed = true;
      await savePlayerState(actor);
    }

    // 모든 살아있는 특수 직업(마피아, 경찰, 의사)이 행동을 완료했는지 체크
    const refreshed = await loadRoomFull(roomId);
    if (!refreshed) return { success: false, error: '동기화 오류' };

    const activeRoles = refreshed.players.filter(
      (p) => p.isAlive && (p.role === 'mafia' || p.role === 'police' || p.role === 'doctor')
    );
    const allActed = activeRoles.length > 0 && activeRoles.every((p) => p.nightActed);

    if (allActed) {
      await resolveNightPhase(refreshed.roomRow.id, refreshed.meta, refreshed.players);
    }

    const finalFull = await loadRoomFull(roomId);
    return {
      success: true,
      room: buildPublicRoom(finalFull!.roomRow, finalFull!.meta, finalFull!.players, studentId),
    };
  } catch (e) {
    console.error('submitMafiaNightAction error:', e);
    return { success: false, error: '밤 행동 처리 실패' };
  }
}

// ── 8. 방장: 현재 단계 강제 진행 (밤 마감 / 투표 시작 / 투표 마감) ──
export async function advanceMafiaPhaseAction(
  roomId: string,
  requesterId: string
): Promise<{ success: boolean; room?: MafiaRoomPublic; error?: string }> {
  try {
    const full = await loadRoomFull(roomId);
    if (!full) return { success: false, error: '방을 찾을 수 없습니다.' };

    const hostId = full.players.length > 0 ? full.players[0].student_id : null;
    if (requesterId !== hostId) {
      return { success: false, error: '방장만 단계를 넘길 수 있습니다!' };
    }

    if (full.meta.phase === 'night') {
      await resolveNightPhase(full.roomRow.id, full.meta, full.players);
    } else if (full.meta.phase === 'day_discuss') {
      const nextMeta: MafiaRoomMetaInternal = {
        ...full.meta,
        phase: 'day_vote',
        phaseEndsAt: Date.now() + MAFIA_VOTE_SECONDS * 1000,
        lastAnnouncement: '🗳️ 방장이 투표를 시작했습니다! 마피아로 의심되는 사람에게 투표하세요.',
        chats: [
          ...full.meta.chats,
          makeChat('system', '사회자', '🗳️ 낮 투표가 시작되었습니다!', 'system'),
        ],
      };
      await saveRoomMeta(full.roomRow.id, nextMeta, 'playing');
    } else if (full.meta.phase === 'day_vote') {
      await resolveVotePhase(full.roomRow.id, full.meta, full.players);
    }

    const updated = await loadRoomFull(roomId);
    return {
      success: true,
      room: buildPublicRoom(updated!.roomRow, updated!.meta, updated!.players, requesterId),
    };
  } catch (e) {
    console.error('advanceMafiaPhaseAction error:', e);
    return { success: false, error: '단계 전환 실패' };
  }
}

// ── 9. 낮 투표 제출 ──
export async function submitMafiaVoteAction(
  roomId: string,
  studentId: string,
  targetStudentId: string | 'SKIP'
): Promise<{ success: boolean; room?: MafiaRoomPublic; error?: string }> {
  try {
    const full = await loadRoomFull(roomId);
    if (!full) return { success: false, error: '방을 찾을 수 없습니다.' };
    if (full.meta.phase !== 'day_vote') {
      return { success: false, error: '현재 투표 시간이 아닙니다.' };
    }

    const voter = full.players.find((p) => p.student_id === studentId);
    if (!voter || !voter.isAlive) {
      return { success: false, error: '생존한 참가자만 투표할 수 있습니다.' };
    }

    if (targetStudentId !== 'SKIP') {
      const target = full.players.find((p) => p.student_id === targetStudentId && p.isAlive);
      if (!target) return { success: false, error: '유효한 생존 대상을 선택해 주세요.' };
    }

    voter.voteTarget = targetStudentId;
    await savePlayerState(voter);

    const refreshed = await loadRoomFull(roomId);
    if (!refreshed) return { success: false, error: '동기화 오류' };

    const alivePlayers = refreshed.players.filter((p) => p.isAlive);
    const allVoted = alivePlayers.length > 0 && alivePlayers.every((p) => p.voteTarget !== null);

    if (allVoted) {
      await resolveVotePhase(refreshed.roomRow.id, refreshed.meta, refreshed.players);
    }

    const finalFull = await loadRoomFull(roomId);
    return {
      success: true,
      room: buildPublicRoom(finalFull!.roomRow, finalFull!.meta, finalFull!.players, studentId),
    };
  } catch (e) {
    console.error('submitMafiaVoteAction error:', e);
    return { success: false, error: '투표 처리 실패' };
  }
}

// ── 10. 실시간 채팅 전송 ──
export async function sendMafiaChatAction(
  roomId: string,
  studentId: string,
  text: string
): Promise<{ success: boolean; room?: MafiaRoomPublic; error?: string }> {
  try {
    const cleanText = text.trim();
    if (!cleanText) return { success: false, error: '메시지를 입력해 주세요.' };

    const full = await loadRoomFull(roomId);
    if (!full) return { success: false, error: '방을 찾을 수 없습니다.' };

    const sender = full.players.find((p) => p.student_id === studentId);
    if (!sender) return { success: false, error: '방 참가자만 채팅할 수 있습니다.' };

    let channel: MafiaChatMessage['channel'] = 'public';
    if (full.meta.phase !== 'waiting' && full.meta.phase !== 'ended') {
      if (!sender.isAlive) {
        channel = 'ghost';
      } else if (full.meta.phase === 'night') {
        if (sender.role === 'mafia') {
          channel = 'mafia';
        } else {
          return { success: false, error: '밤에는 마피아만 비밀 채팅을 할 수 있습니다!' };
        }
      }
    }

    const nextMeta: MafiaRoomMetaInternal = {
      ...full.meta,
      chats: [...full.meta.chats, makeChat(sender.student_id, sender.student_name, cleanText, channel)],
    };
    await saveRoomMeta(roomId, nextMeta);

    const updated = await loadRoomFull(roomId);
    return {
      success: true,
      room: buildPublicRoom(updated!.roomRow, updated!.meta, updated!.players, studentId),
    };
  } catch (e) {
    console.error('sendMafiaChatAction error:', e);
    return { success: false, error: '채팅 전송 실패' };
  }
}

// ── 11. 방장: 대기실로 돌아가기 (기존 인원 & 방장 순서 유지) ──
export async function resetMafiaRoomAction(
  roomId: string,
  requesterId: string
): Promise<{ success: boolean; room?: MafiaRoomPublic; error?: string }> {
  try {
    const full = await loadRoomFull(roomId);
    if (!full) return { success: false, error: '방을 찾을 수 없습니다.' };

    const hostId = full.players.length > 0 ? full.players[0].student_id : null;
    if (requesterId !== hostId && requesterId !== '10000') {
      return { success: false, error: '방장만 게임을 리셋할 수 있습니다!' };
    }

    for (const p of full.players) {
      p.role = null;
      p.isAlive = true;
      p.nightTarget = null;
      p.nightActed = false;
      p.voteTarget = null;
      p.policeFindings = [];
      await savePlayerState(p);
    }

    const nextMeta: MafiaRoomMetaInternal = {
      ...full.meta,
      phase: 'waiting',
      round: 0,
      phaseEndsAt: null,
      winner: null,
      lastAnnouncement: '새 게임을 준비하고 있습니다! 방장이 게임을 시작해 주세요.',
      chats: [
        ...full.meta.chats,
        makeChat('system', '사회자', '🔄 대기실로 돌아왔습니다. 새 게임을 준비하세요!', 'system'),
      ],
    };
    await saveRoomMeta(roomId, nextMeta, 'waiting');

    const updated = await loadRoomFull(roomId);
    return {
      success: true,
      room: buildPublicRoom(updated!.roomRow, updated!.meta, updated!.players, requesterId),
    };
  } catch (e) {
    console.error('resetMafiaRoomAction error:', e);
    return { success: false, error: '리셋 실패' };
  }
}

// ── 12. 관리자/방장 방 삭제 ──
export async function deleteMafiaRoomAction(
  roomId: string,
  requesterId: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = await createClient();
    const full = await loadRoomFull(roomId);
    if (!full) return { success: true };

    const hostId = full.players.length > 0 ? full.players[0].student_id : null;
    if (requesterId !== '10000' && requesterId !== hostId) {
      return { success: false, error: '방장 또는 관리자만 방을 삭제할 수 있습니다.' };
    }

    await supabase
      .from('streams_rooms')
      .delete()
      .eq('id', roomId)
      .eq('created_by', MAFIA_CREATOR_TAG);
    return { success: true };
  } catch (e) {
    console.error('deleteMafiaRoomAction error:', e);
    return { success: false, error: '방 삭제 실패' };
  }
}
