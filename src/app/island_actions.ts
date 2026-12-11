'use server';

import { createClient } from '@/utils/supabase/server';
import {
  IslandTile,
  IslandEventMode,
  ISLAND_CREATOR_TAG,
  ISLAND_MAX_PLAYERS,
  ISLAND_TOTAL_ROUNDS,
  ISLAND_TILE_MOVE_DURATION_MS,
  generateIslandSequence,
  evaluateIslandBoard,
} from '@/app/island_constants';

export interface IslandRoomMetaInternal {
  currentRound: number; // 0 ~ 12
  sequence: number[]; // length 12
  goldenRound: number | null;
  tileMoveRound: number | null;
  tileMoveEndsAt: number | null;
  pausedRemainingMs: number | null;
  isPaused: boolean;
  eventMode: IslandEventMode;
}

export interface IslandRoomPublic {
  id: string;
  room_code: string;
  status: 'waiting' | 'playing' | 'ended';
  created_at?: string;
  currentRound: number;
  revealedNumbers: number[]; // 0 ~ currentRound 까지만 공개
  goldenRound: number | null; // 현재 라운드 이전 또는 현재 라운드에 발생했을 때만 공개!
  tileMoveRound: number | null; // 현재 라운드 이전 또는 현재 라운드에 발생했을 때만 공개!
  tileMoveEndsAt: number | null;
  pausedRemainingMs: number | null;
  isPaused: boolean;
  eventMode: IslandEventMode;
  serverNow: number;
}

export interface IslandPlayer {
  id?: string;
  room_id: string;
  student_id: string;
  student_name: string;
  tiles: (IslandTile | null)[]; // 16 slots
  placedRounds: number[];
  tileMoveDoneRound: number | null;
  score: number;
  updated_at?: string;
}

function createInitialMeta(eventMode: IslandEventMode = 'random'): IslandRoomMetaInternal {
  return {
    currentRound: 0,
    sequence: [],
    goldenRound: null,
    tileMoveRound: null,
    tileMoveEndsAt: null,
    pausedRemainingMs: null,
    isPaused: false,
    eventMode,
  };
}

function parseMeta(rawNumbers: unknown): IslandRoomMetaInternal {
  const raw = Array.isArray(rawNumbers) ? rawNumbers[0] : rawNumbers;
  if (raw && typeof raw === 'object' && 'currentRound' in raw) {
    return raw as IslandRoomMetaInternal;
  }
  return createInitialMeta();
}

function parsePlayerRow(row: {
  id?: string;
  room_id: string;
  student_id: string;
  student_name: string;
  board: unknown;
  score?: number;
  updated_at?: string;
}): IslandPlayer {
  const rawBoard = Array.isArray(row.board) ? row.board[0] : row.board;
  let tiles: (IslandTile | null)[] = Array(16).fill(null);
  let placedRounds: number[] = [];
  let tileMoveDoneRound: number | null = null;

  if (rawBoard && typeof rawBoard === 'object' && Array.isArray((rawBoard as { tiles?: unknown }).tiles)) {
    const parsed = rawBoard as {
      tiles: (IslandTile | null)[];
      placedRounds?: number[];
      tileMoveDoneRound?: number | null;
    };
    tiles = parsed.tiles.length === 16 ? parsed.tiles : Array(16).fill(null);
    placedRounds = Array.isArray(parsed.placedRounds) ? parsed.placedRounds : [];
    tileMoveDoneRound = parsed.tileMoveDoneRound ?? null;
  }

  return {
    id: row.id,
    room_id: row.room_id,
    student_id: row.student_id,
    student_name: row.student_name,
    tiles,
    placedRounds,
    tileMoveDoneRound,
    score: row.score ?? 0,
    updated_at: row.updated_at,
  };
}

function toPublicRoom(
  roomRow: {
    id: string;
    room_code: string;
    status: string;
    created_at?: string;
    numbers: unknown;
  },
  isAdmin: boolean = false
): IslandRoomPublic {
  const meta = parseMeta(roomRow.numbers);
  const revealedNumbers = meta.sequence.slice(0, meta.currentRound);

  // 미래 라운드에 예정된 이벤트는 게임 종료 전까지 비공개 (현재/과거 라운드 이벤트만 노출)
  const isFinished = roomRow.status === 'ended';
  const showGolden =
    isAdmin || isFinished || (meta.goldenRound !== null && meta.currentRound >= meta.goldenRound);
  const showTileMove =
    isAdmin || isFinished || (meta.tileMoveRound !== null && meta.currentRound >= meta.tileMoveRound);

  return {
    id: roomRow.id,
    room_code: roomRow.room_code,
    status: roomRow.status as 'waiting' | 'playing' | 'ended',
    created_at: roomRow.created_at,
    currentRound: meta.currentRound,
    revealedNumbers,
    goldenRound: showGolden ? meta.goldenRound : null,
    tileMoveRound: showTileMove ? meta.tileMoveRound : null,
    tileMoveEndsAt: meta.tileMoveEndsAt,
    pausedRemainingMs: meta.pausedRemainingMs,
    isPaused: meta.isPaused,
    eventMode: meta.eventMode,
    serverNow: Date.now(),
  };
}

async function saveRoomMeta(
  roomId: string,
  meta: IslandRoomMetaInternal,
  status?: 'waiting' | 'playing' | 'ended'
) {
  const supabase = await createClient();
  const payload: Record<string, unknown> = {
    numbers: [meta],
  };
  if (status) payload.status = status;

  const { data, error } = await supabase
    .from('streams_rooms')
    .update(payload)
    .eq('id', roomId)
    .eq('created_by', ISLAND_CREATOR_TAG)
    .select()
    .single();

  return { data, error };
}

// ── 1. 방 생성 (관리자 전용) ──
export async function createIslandRoomAction(
  creatorId: string,
  eventMode: IslandEventMode = 'random'
): Promise<{ success: boolean; room?: IslandRoomPublic; error?: string }> {
  if (creatorId.trim() !== '10000') {
    return { success: false, error: '관리자(선생님)만 방을 생성할 수 있습니다.' };
  }

  try {
    const supabase = await createClient();
    const initialMeta = createInitialMeta(eventMode);

    // 방 코드 중복 방지 최대 5회 시도
    for (let attempt = 0; attempt < 5; attempt++) {
      const roomCode = Math.floor(1000 + Math.random() * 9000).toString();
      const { data, error } = await supabase
        .from('streams_rooms')
        .insert([
          {
            room_code: roomCode,
            created_by: ISLAND_CREATOR_TAG,
            numbers: [initialMeta],
            status: 'waiting',
          },
        ])
        .select()
        .single();

      if (!error && data) {
        return { success: true, room: toPublicRoom(data, true) };
      }
    }

    return { success: false, error: '방 코드 생성에 실패했습니다. 다시 시도해 주세요.' };
  } catch (e) {
    console.error('createIslandRoomAction error:', e);
    return { success: false, error: '방 생성 중 오류가 발생했습니다.' };
  }
}

// ── 2. 방 상태 및 참가자 목록 조회 ──
export async function getIslandRoomAction(
  roomCode: string,
  requesterId?: string
): Promise<{ success: boolean; room?: IslandRoomPublic; players?: IslandPlayer[]; error?: string }> {
  try {
    const supabase = await createClient();
    const { data: room, error: roomErr } = await supabase
      .from('streams_rooms')
      .select('*')
      .eq('room_code', roomCode.trim())
      .eq('created_by', ISLAND_CREATOR_TAG)
      .maybeSingle();

    if (roomErr || !room) {
      return { success: false, error: '존재하지 않거나 종료된 넘버 아일랜드 방입니다.' };
    }

    const { data: playerRows } = await supabase
      .from('streams_players')
      .select('*')
      .eq('room_id', room.id);

    const isAdmin = requesterId?.trim() === '10000';
    const players = (playerRows || []).map(parsePlayerRow);

    return {
      success: true,
      room: toPublicRoom(room, isAdmin),
      players,
    };
  } catch (e) {
    console.error('getIslandRoomAction error:', e);
    return { success: false, error: '방 정보 조회 오류' };
  }
}

// ── 3. 관리자 전용 전체 방 목록 조회 ──
export async function getAllIslandRoomsAction(
  creatorId: string
): Promise<{ success: boolean; rooms?: IslandRoomPublic[]; error?: string }> {
  if (creatorId.trim() !== '10000') {
    return { success: false, error: '관리자 권한이 없습니다.' };
  }
  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from('streams_rooms')
      .select('*')
      .eq('created_by', ISLAND_CREATOR_TAG)
      .order('created_at', { ascending: false });

    if (error) return { success: false, error: error.message };
    const rooms = (data || []).map((r) => toPublicRoom(r, true));
    return { success: true, rooms };
  } catch (e) {
    console.error('getAllIslandRoomsAction error:', e);
    return { success: false, error: '방 목록 조회 오류' };
  }
}

// ── 4. 관리자 전용 방 삭제 ──
export async function deleteIslandRoomAction(
  creatorId: string,
  roomId: string
): Promise<{ success: boolean; error?: string }> {
  if (creatorId.trim() !== '10000') {
    return { success: false, error: '관리자 권한이 없습니다.' };
  }
  try {
    const supabase = await createClient();
    const { error } = await supabase
      .from('streams_rooms')
      .delete()
      .eq('id', roomId)
      .eq('created_by', ISLAND_CREATOR_TAG);

    if (error) return { success: false, error: error.message };
    return { success: true };
  } catch (e) {
    console.error('deleteIslandRoomAction error:', e);
    return { success: false, error: '방 삭제 오류' };
  }
}

// ── 5. 학생/참가자 방 참가 (최대 25명 제한, 게임 시작 후 신규 학생 제한) ──
export async function joinIslandPlayerAction(
  roomId: string,
  studentId: string,
  studentName: string
): Promise<{ success: boolean; player?: IslandPlayer; room?: IslandRoomPublic; error?: string }> {
  try {
    const supabase = await createClient();
    const isAdmin = studentId.trim() === '10000';

    const { data: room, error: roomErr } = await supabase
      .from('streams_rooms')
      .select('*')
      .eq('id', roomId)
      .eq('created_by', ISLAND_CREATOR_TAG)
      .single();

    if (roomErr || !room) {
      return { success: false, error: '존재하지 않는 방입니다.' };
    }

    // 관리자는 플레이어 목록에 추가하지 않고 방 상태만 반환 (진행자 전용)
    if (isAdmin) {
      return { success: true, room: toPublicRoom(room, true) };
    }

    const { data: existing } = await supabase
      .from('streams_players')
      .select('*')
      .eq('room_id', roomId)
      .eq('student_id', studentId)
      .maybeSingle();

    if (!existing && room.status !== 'waiting') {
      return {
        success: false,
        error: '선생님이 이미 게임을 시작하셨습니다! 더 이상 참가할 수 없습니다.',
      };
    }

    if (existing) {
      const { data: updated, error: updateErr } = await supabase
        .from('streams_players')
        .update({ student_name: studentName.trim(), updated_at: new Date().toISOString() })
        .eq('id', existing.id)
        .select()
        .single();

      if (updateErr || !updated) {
        return { success: false, error: updateErr?.message || '참가 업데이트 실패' };
      }

      return {
        success: true,
        player: parsePlayerRow(updated),
        room: toPublicRoom(room, false),
      };
    }

    // 최대 참가 인원(25명) 확인
    const { count } = await supabase
      .from('streams_players')
      .select('id', { count: 'exact', head: true })
      .eq('room_id', roomId);

    if ((count || 0) >= ISLAND_MAX_PLAYERS) {
      return {
        success: false,
        error: `최대 참가 인원(${ISLAND_MAX_PLAYERS}명)이 가득 찼습니다!`,
      };
    }

    const emptyPlayerData = {
      tiles: Array(16).fill(null),
      placedRounds: [],
      tileMoveDoneRound: null,
    };

    const { data: created, error: insertErr } = await supabase
      .from('streams_players')
      .insert([
        {
          room_id: roomId,
          student_id: studentId,
          student_name: studentName.trim(),
          board: [emptyPlayerData],
          score: 0,
        },
      ])
      .select()
      .single();

    if (insertErr || !created) {
      return { success: false, error: insertErr?.message || '방 입장 실패' };
    }

    return {
      success: true,
      player: parsePlayerRow(created),
      room: toPublicRoom(room, false),
    };
  } catch (e) {
    console.error('joinIslandPlayerAction error:', e);
    return { success: false, error: '방 입장 중 오류가 발생했습니다.' };
  }
}

// ── 6. 관리자: 게임 시작 (12개 숫자 생성 + 이벤트 스케줄링 + 1라운드 시작) ──
export async function startIslandGameAction(
  roomId: string,
  eventModeOverride?: IslandEventMode
): Promise<{ success: boolean; room?: IslandRoomPublic; error?: string }> {
  try {
    const supabase = await createClient();
    const { data: room, error: roomErr } = await supabase
      .from('streams_rooms')
      .select('*')
      .eq('id', roomId)
      .eq('created_by', ISLAND_CREATOR_TAG)
      .single();

    if (roomErr || !room) {
      return { success: false, error: '방 정보를 찾을 수 없습니다.' };
    }

    const prevMeta = parseMeta(room.numbers);
    const eventMode = eventModeOverride || prevMeta.eventMode || 'random';
    const sequence = generateIslandSequence();

    // 황금섬 이벤트 라운드 결정 (2~11라운드 중 최대 1회)
    let goldenRound: number | null = null;
    const shouldHaveGolden = eventMode === 'guaranteed' || Math.random() < 0.75;
    if (shouldHaveGolden) {
      goldenRound = Math.floor(Math.random() * 10) + 2; // 2..11
    }

    // 타일 이동 이벤트 라운드 결정 (4~11라운드 중 최대 1회, 황금섬과 겹치지 않음)
    let tileMoveRound: number | null = null;
    const shouldHaveTileMove = eventMode === 'guaranteed' || Math.random() < 0.75;
    if (shouldHaveTileMove) {
      const candidates = [4, 5, 6, 7, 8, 9, 10, 11].filter((r) => r !== goldenRound);
      tileMoveRound = candidates[Math.floor(Math.random() * candidates.length)];
    }

    const nextMeta: IslandRoomMetaInternal = {
      currentRound: 1,
      sequence,
      goldenRound,
      tileMoveRound,
      tileMoveEndsAt: null, // 1라운드에서는 타일 이동이 발생하지 않음
      pausedRemainingMs: null,
      isPaused: false,
      eventMode,
    };

    const { data: updated, error: updateErr } = await saveRoomMeta(roomId, nextMeta, 'playing');
    if (updateErr || !updated) {
      return { success: false, error: updateErr?.message || '게임 시작 실패' };
    }

    return { success: true, room: toPublicRoom(updated, true) };
  } catch (e) {
    console.error('startIslandGameAction error:', e);
    return { success: false, error: '게임 시작 중 오류 발생' };
  }
}

// ── 7. 관리자: 다음 라운드 진행 (12라운드 완료 후 종료 및 순위 공개) ──
export async function nextIslandRoundAction(
  roomId: string
): Promise<{ success: boolean; room?: IslandRoomPublic; error?: string }> {
  try {
    const supabase = await createClient();
    const { data: room, error: roomErr } = await supabase
      .from('streams_rooms')
      .select('*')
      .eq('id', roomId)
      .eq('created_by', ISLAND_CREATOR_TAG)
      .single();

    if (roomErr || !room) {
      return { success: false, error: '방 정보를 찾을 수 없습니다.' };
    }

    const meta = parseMeta(room.numbers);
    if (meta.currentRound >= ISLAND_TOTAL_ROUNDS) {
      // 12라운드 완료 -> 게임 종료
      const endMeta: IslandRoomMetaInternal = {
        ...meta,
        tileMoveEndsAt: null,
        pausedRemainingMs: null,
        isPaused: false,
      };
      const { data: updated, error: updErr } = await saveRoomMeta(roomId, endMeta, 'ended');
      if (updErr || !updated) return { success: false, error: updErr?.message || '게임 종료 실패' };
      return { success: true, room: toPublicRoom(updated, true) };
    }

    const nextRound = meta.currentRound + 1;
    const isTileMoveNow = meta.tileMoveRound === nextRound;

    const nextMeta: IslandRoomMetaInternal = {
      ...meta,
      currentRound: nextRound,
      tileMoveEndsAt: isTileMoveNow ? Date.now() + ISLAND_TILE_MOVE_DURATION_MS : null,
      pausedRemainingMs: null,
      isPaused: false,
    };

    const { data: updated, error: updateErr } = await saveRoomMeta(roomId, nextMeta, 'playing');
    if (updateErr || !updated) {
      return { success: false, error: updateErr?.message || '다음 라운드 진행 실패' };
    }

    return { success: true, room: toPublicRoom(updated, true) };
  } catch (e) {
    console.error('nextIslandRoundAction error:', e);
    return { success: false, error: '다음 라운드 진행 오류' };
  }
}

// ── 8. 관리자: 일시정지 / 재개 ──
export async function togglePauseIslandRoomAction(
  roomId: string
): Promise<{ success: boolean; room?: IslandRoomPublic; error?: string }> {
  try {
    const supabase = await createClient();
    const { data: room, error: roomErr } = await supabase
      .from('streams_rooms')
      .select('*')
      .eq('id', roomId)
      .eq('created_by', ISLAND_CREATOR_TAG)
      .single();

    if (roomErr || !room) return { success: false, error: '방을 찾을 수 없습니다.' };

    const meta = parseMeta(room.numbers);
    let nextMeta: IslandRoomMetaInternal;

    if (!meta.isPaused) {
      // 일시정지: 남은 타일 이동 타이머가 있으면 보존
      const remaining =
        meta.tileMoveEndsAt && meta.tileMoveEndsAt > Date.now()
          ? meta.tileMoveEndsAt - Date.now()
          : null;
      nextMeta = {
        ...meta,
        isPaused: true,
        pausedRemainingMs: remaining,
        tileMoveEndsAt: null,
      };
    } else {
      // 재개: 보존된 남은 시간 복원
      nextMeta = {
        ...meta,
        isPaused: false,
        tileMoveEndsAt:
          meta.pausedRemainingMs !== null ? Date.now() + meta.pausedRemainingMs : null,
        pausedRemainingMs: null,
      };
    }

    const { data: updated, error: updateErr } = await saveRoomMeta(roomId, nextMeta);
    if (updateErr || !updated) {
      return { success: false, error: updateErr?.message || '상태 변경 실패' };
    }

    return { success: true, room: toPublicRoom(updated, true) };
  } catch (e) {
    console.error('togglePauseIslandRoomAction error:', e);
    return { success: false, error: '일시정지 전환 오류' };
  }
}

// ── 9. 학생: 현재 라운드 숫자 타일 배치 ──
export async function placeIslandTileAction(
  roomId: string,
  studentId: string,
  slotIndex: number
): Promise<{ success: boolean; player?: IslandPlayer; error?: string }> {
  try {
    if (slotIndex < 0 || slotIndex > 15) {
      return { success: false, error: '올바르지 않은 칸 번호입니다.' };
    }

    const supabase = await createClient();
    const { data: room, error: roomErr } = await supabase
      .from('streams_rooms')
      .select('*')
      .eq('id', roomId)
      .eq('created_by', ISLAND_CREATOR_TAG)
      .single();

    if (roomErr || !room) return { success: false, error: '방 정보를 찾을 수 없습니다.' };
    if (room.status !== 'playing') {
      return { success: false, error: '현재 게임을 진행 중인 상태가 아닙니다.' };
    }

    const meta = parseMeta(room.numbers);
    if (meta.isPaused) {
      return { success: false, error: '선생님이 게임을 일시정지 중입니다.' };
    }
    if (meta.currentRound < 1 || meta.currentRound > ISLAND_TOTAL_ROUNDS) {
      return { success: false, error: '진행 중인 라운드가 아닙니다.' };
    }

    const { data: playerRow, error: playerErr } = await supabase
      .from('streams_players')
      .select('*')
      .eq('room_id', roomId)
      .eq('student_id', studentId)
      .single();

    if (playerErr || !playerRow) {
      return { success: false, error: '참가자 정보를 찾을 수 없습니다.' };
    }

    const player = parsePlayerRow(playerRow);

    if (player.placedRounds.includes(meta.currentRound)) {
      return {
        success: false,
        error: `이미 ${meta.currentRound}라운드 숫자를 배치했습니다! 다음 라운드를 기다려 주세요.`,
      };
    }

    if (player.tiles[slotIndex] !== null && player.tiles[slotIndex] !== undefined) {
      return { success: false, error: '이미 숫자가 놓인 칸입니다. 빈칸을 선택해 주세요.' };
    }

    const currentValue = meta.sequence[meta.currentRound - 1];
    const isGolden = meta.goldenRound === meta.currentRound;

    const nextTiles = [...player.tiles];
    nextTiles[slotIndex] = {
      value: currentValue,
      isGolden,
      round: meta.currentRound,
    };

    const nextPlacedRounds = [...player.placedRounds, meta.currentRound];
    const breakdown = evaluateIslandBoard(nextTiles);

    const nextBoardData = {
      tiles: nextTiles,
      placedRounds: nextPlacedRounds,
      tileMoveDoneRound: player.tileMoveDoneRound,
    };

    const { data: updated, error: updErr } = await supabase
      .from('streams_players')
      .update({
        board: [nextBoardData],
        score: breakdown.totalScore,
        updated_at: new Date().toISOString(),
      })
      .eq('id', playerRow.id)
      .select()
      .single();

    if (updErr || !updated) {
      return { success: false, error: updErr?.message || '타일 배치 저장 실패' };
    }

    return { success: true, player: parsePlayerRow(updated) };
  } catch (e) {
    console.error('placeIslandTileAction error:', e);
    return { success: false, error: '타일 배치 중 오류가 발생했습니다.' };
  }
}

// ── 10. 학생: 타일 이동 이벤트 (20초 이내 기존 타일 1개 -> 빈칸 이동) ──
export async function moveIslandTileAction(
  roomId: string,
  studentId: string,
  fromIndex: number,
  toIndex: number
): Promise<{ success: boolean; player?: IslandPlayer; error?: string }> {
  try {
    if (fromIndex < 0 || fromIndex > 15 || toIndex < 0 || toIndex > 15 || fromIndex === toIndex) {
      return { success: false, error: '이동할 타일과 빈칸을 올바르게 선택해 주세요.' };
    }

    const supabase = await createClient();
    const { data: room, error: roomErr } = await supabase
      .from('streams_rooms')
      .select('*')
      .eq('id', roomId)
      .eq('created_by', ISLAND_CREATOR_TAG)
      .single();

    if (roomErr || !room) return { success: false, error: '방 정보를 찾을 수 없습니다.' };

    const meta = parseMeta(room.numbers);
    if (meta.isPaused) {
      return { success: false, error: '선생님이 게임을 일시정지 중입니다.' };
    }
    if (meta.tileMoveRound !== meta.currentRound) {
      return { success: false, error: '현재 라운드는 타일 이동 이벤트 라운드가 아닙니다.' };
    }
    // 네트워크 지연을 감안하여 서버 기준 +2초 여유 허용
    if (meta.tileMoveEndsAt && Date.now() > meta.tileMoveEndsAt + 2000) {
      return { success: false, error: '타일 이동 선택 시간(20초)이 종료되었습니다!' };
    }

    const { data: playerRow, error: playerErr } = await supabase
      .from('streams_players')
      .select('*')
      .eq('room_id', roomId)
      .eq('student_id', studentId)
      .single();

    if (playerErr || !playerRow) {
      return { success: false, error: '참가자 정보를 찾을 수 없습니다.' };
    }

    const player = parsePlayerRow(playerRow);
    if (player.tileMoveDoneRound === meta.currentRound) {
      return { success: false, error: '이번 이벤트에서 이미 타일 이동을 완료했습니다.' };
    }

    const sourceTile = player.tiles[fromIndex];
    const targetTile = player.tiles[toIndex];

    if (!sourceTile) {
      return { success: false, error: '이동할 위치에 배치된 숫자 타일이 없습니다.' };
    }
    if (targetTile !== null && targetTile !== undefined) {
      return { success: false, error: '이동할 목적지는 반드시 빈칸이어야 합니다.' };
    }

    const nextTiles = [...player.tiles];
    nextTiles[toIndex] = sourceTile;
    nextTiles[fromIndex] = null;

    const breakdown = evaluateIslandBoard(nextTiles);
    const nextBoardData = {
      tiles: nextTiles,
      placedRounds: player.placedRounds,
      tileMoveDoneRound: meta.currentRound,
    };

    const { data: updated, error: updErr } = await supabase
      .from('streams_players')
      .update({
        board: [nextBoardData],
        score: breakdown.totalScore,
        updated_at: new Date().toISOString(),
      })
      .eq('id', playerRow.id)
      .select()
      .single();

    if (updErr || !updated) {
      return { success: false, error: updErr?.message || '타일 이동 저장 실패' };
    }

    return { success: true, player: parsePlayerRow(updated) };
  } catch (e) {
    console.error('moveIslandTileAction error:', e);
    return { success: false, error: '타일 이동 중 오류 발생' };
  }
}

// ── 11. 학생: 타일 이동 이벤트 건너뛰기 ──
export async function skipIslandTileMoveAction(
  roomId: string,
  studentId: string
): Promise<{ success: boolean; player?: IslandPlayer; error?: string }> {
  try {
    const supabase = await createClient();
    const { data: room } = await supabase
      .from('streams_rooms')
      .select('*')
      .eq('id', roomId)
      .eq('created_by', ISLAND_CREATOR_TAG)
      .single();

    if (!room) return { success: false, error: '방을 찾을 수 없습니다.' };
    const meta = parseMeta(room.numbers);

    const { data: playerRow } = await supabase
      .from('streams_players')
      .select('*')
      .eq('room_id', roomId)
      .eq('student_id', studentId)
      .single();

    if (!playerRow) return { success: false, error: '참가자를 찾을 수 없습니다.' };
    const player = parsePlayerRow(playerRow);

    const nextBoardData = {
      tiles: player.tiles,
      placedRounds: player.placedRounds,
      tileMoveDoneRound: meta.currentRound,
    };

    const { data: updated, error: updErr } = await supabase
      .from('streams_players')
      .update({
        board: [nextBoardData],
        updated_at: new Date().toISOString(),
      })
      .eq('id', playerRow.id)
      .select()
      .single();

    if (updErr || !updated) return { success: false, error: '건너뛰기 실패' };
    return { success: true, player: parsePlayerRow(updated) };
  } catch (e) {
    console.error('skipIslandTileMoveAction error:', e);
    return { success: false, error: '건너뛰기 오류' };
  }
}

// ── 12. 관리자: 게임 리셋 (대기실로 초기화) ──
export async function resetIslandRoomAction(
  roomId: string
): Promise<{ success: boolean; room?: IslandRoomPublic; error?: string }> {
  try {
    const supabase = await createClient();
    const { data: room } = await supabase
      .from('streams_rooms')
      .select('*')
      .eq('id', roomId)
      .eq('created_by', ISLAND_CREATOR_TAG)
      .single();

    if (!room) return { success: false, error: '방을 찾을 수 없습니다.' };

    const prevMeta = parseMeta(room.numbers);
    const resetMeta = createInitialMeta(prevMeta.eventMode);

    const { data: updated, error } = await saveRoomMeta(roomId, resetMeta, 'waiting');
    if (error || !updated) return { success: false, error: error?.message || '리셋 실패' };

    const emptyBoardData = {
      tiles: Array(16).fill(null),
      placedRounds: [],
      tileMoveDoneRound: null,
    };

    await supabase
      .from('streams_players')
      .update({
        board: [emptyBoardData],
        score: 0,
        updated_at: new Date().toISOString(),
      })
      .eq('room_id', roomId);

    return { success: true, room: toPublicRoom(updated, true) };
  } catch (e) {
    console.error('resetIslandRoomAction error:', e);
    return { success: false, error: '게임 리셋 실패' };
  }
}

