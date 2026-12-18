'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import {
  createIslandRoomAction,
  getIslandRoomAction,
  getAllIslandRoomsAction,
  deleteIslandRoomAction,
  joinIslandPlayerAction,
  startIslandGameAction,
  nextIslandRoundAction,
  togglePauseIslandRoomAction,
  placeIslandTileAction,
  moveIslandTileAction,
  skipIslandTileMoveAction,
  resetIslandRoomAction,
  IslandRoomPublic,
  IslandPlayer,
} from '@/app/island_actions';
import {
  IslandTile,
  IslandEventMode,
  ISLAND_MAX_PLAYERS,
  ISLAND_TOTAL_ROUNDS,
  evaluateIslandBoard,
  MAIN_RUN_SCORES,
} from '@/app/island_constants';
import { StudentUser } from '@/app/actions';
import {
  RefreshCw,
  Trophy,
  Sparkles,
  Lock,
  Plus,
  Users,
  ArrowLeft,
  Eye,
  AlertCircle,
  Check,
  Trash2,
  Settings,
  Play,
  Pause,
  BookOpen,
  X,
  ArrowRightLeft,
  Grid3X3,
  Clock,
  SkipForward,
  Star,
} from 'lucide-react';

interface NumberIslandGameProps {
  currentUser: StudentUser | null;
  onOpenAuth: () => void;
}

export default function NumberIslandGame({ currentUser }: NumberIslandGameProps) {
  const [roomCodeInput, setRoomCodeInput] = useState('');
  const [nicknameInput, setNicknameInput] = useState(currentUser?.name || '');
  const [eventModeOption, setEventModeOption] = useState<IslandEventMode>('random');

  const [currentRoom, setCurrentRoom] = useState<IslandRoomPublic | null>(null);
  const [players, setPlayers] = useState<IslandPlayer[]>([]);
  const [myPlayer, setMyPlayer] = useState<IslandPlayer | null>(null);

  // 일반 숫자 배치용 선택 칸
  const [selectedSlotIndex, setSelectedSlotIndex] = useState<number | null>(null);

  // 타일 이동 이벤트용 출발 타일 & 목적지 빈칸
  const [moveFromIndex, setMoveFromIndex] = useState<number | null>(null);
  const [moveToIndex, setMoveToIndex] = useState<number | null>(null);

  // 서버 시간 동기화 및 20초 카운트다운
  const [clockOffsetMs, setClockOffsetMs] = useState<number>(0);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);

  // 관리자 UI 상태
  const [adminRoomList, setAdminRoomList] = useState<IslandRoomPublic[]>([]);
  const [loadingRoomList, setLoadingRoomList] = useState(false);
  const [adminViewTab, setAdminViewTab] = useState<'status' | 'score'>('status');
  const [selectedPlayerForView, setSelectedPlayerForView] = useState<IslandPlayer | null>(null);

  const [showRuleModal, setShowRuleModal] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const lastMutationAtRef = useRef<number>(0);

  const isAdmin = currentUser?.student_id === '10000';

  useEffect(() => {
    if (currentUser?.name && !nicknameInput) {
      setNicknameInput(currentUser.name);
    }
  }, [currentUser, nicknameInput]);

  const getParticipantId = () => {
    if (currentUser) return currentUser.student_id;
    if (typeof window !== 'undefined') {
      let saved = localStorage.getItem('island_guest_id');
      if (!saved) {
        saved = `guest_${Math.floor(1000 + Math.random() * 9000)}`;
        localStorage.setItem('island_guest_id', saved);
      }
      return saved;
    }
    return 'guest_0000';
  };

  // 관리자 방 목록 불러오기
  const fetchAdminRoomList = async () => {
    if (!currentUser || !isAdmin) return;
    setLoadingRoomList(true);
    const res = await getAllIslandRoomsAction(currentUser.student_id);
    if (res.success && res.rooms) {
      setAdminRoomList(res.rooms);
    }
    setLoadingRoomList(false);
  };

  useEffect(() => {
    if (isAdmin && !currentRoom) {
      fetchAdminRoomList();
    }
  }, [isAdmin, currentRoom]);

  // 실시간 방 상태 폴링 (Route Handler로 비차단 동기화)
  useEffect(() => {
    if (!currentRoom?.room_code) return;
    const pid = getParticipantId();
    const roomCode = currentRoom.room_code;
    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;

    const fetchRoomState = async () => {
      const reqStartedAt = Date.now();
      try {
        const res = await fetch(
          `/api/game-poll?game=island&code=${encodeURIComponent(roomCode)}&playerId=${encodeURIComponent(pid)}`,
          { cache: 'no-store' }
        );
        const json = await res.json();
        if (cancelled) return;
        if (json.success && json.room && reqStartedAt >= lastMutationAtRef.current) {
          setCurrentRoom(json.room);
          setClockOffsetMs(json.room.serverNow - Date.now());

          if (json.players) {
            setPlayers(json.players);

            if (!isAdmin) {
              const mine = json.players.find((p: IslandPlayer) => p.student_id === pid);
              if (mine) setMyPlayer(mine);
            }

            setSelectedPlayerForView((prevView) => {
              if (!prevView) return null;
              return json.players?.find((p: IslandPlayer) => p.student_id === prevView.student_id) || prevView;
            });
          }
        }
      } catch {
        // ignore transient polling error
      } finally {
        if (!cancelled) {
          timerId = setTimeout(fetchRoomState, 1200);
        }
      }
    };

    timerId = setTimeout(fetchRoomState, 1200);
    return () => {
      cancelled = true;
      if (timerId) clearTimeout(timerId);
    };
  }, [currentRoom?.room_code, isAdmin]);

  // 타일 이동 20초 타이머 업데이트
  useEffect(() => {
    if (!currentRoom) {
      setRemainingSeconds(0);
      return;
    }

    const updateTimer = () => {
      if (currentRoom.isPaused && currentRoom.pausedRemainingMs !== null) {
        setRemainingSeconds(Math.ceil(currentRoom.pausedRemainingMs / 1000));
        return;
      }
      if (!currentRoom.tileMoveEndsAt) {
        setRemainingSeconds(0);
        return;
      }
      const diff = currentRoom.tileMoveEndsAt - (Date.now() + clockOffsetMs);
      setRemainingSeconds(diff > 0 ? Math.ceil(diff / 1000) : 0);
    };

    updateTimer();
    const timer = setInterval(updateTimer, 200);
    return () => clearInterval(timer);
  }, [
    currentRoom?.tileMoveEndsAt,
    currentRoom?.isPaused,
    currentRoom?.pausedRemainingMs,
    clockOffsetMs,
  ]);

  // 라운드가 바뀔 때 선택 상태 초기화
  useEffect(() => {
    setSelectedSlotIndex(null);
    setMoveFromIndex(null);
    setMoveToIndex(null);
    setErrorMsg('');
  }, [currentRoom?.currentRound]);

  // 관리자: 방 생성
  const handleCreateRoom = async () => {
    if (!currentUser || !isAdmin) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await createIslandRoomAction(currentUser.student_id, eventModeOption);
      if (res.success && res.room) {
        lastMutationAtRef.current = Date.now();
        setCurrentRoom(res.room);
        setPlayers([]);
        fetchAdminRoomList();
      } else {
        setErrorMsg(res.error || '방 생성에 실패했습니다.');
      }
    } catch {
      setErrorMsg('방 생성 중 오류가 발생했습니다.');
    } finally {
      setLoading(false);
    }
  };

  // 관리자: 방 삭제
  const handleDeleteRoom = async (roomId: string, roomCode: string) => {
    if (!currentUser || !isAdmin) return;
    if (!confirm(`넘버 아일랜드 방 [ ${roomCode} ]을(를) 삭제하시겠습니까?`)) return;
    setLoading(true);
    try {
      const res = await deleteIslandRoomAction(currentUser.student_id, roomId);
      if (res.success) {
        fetchAdminRoomList();
      } else {
        alert(res.error || '방 삭제 실패');
      }
    } finally {
      setLoading(false);
    }
  };

  // 관리자: 방 입장
  const handleAdminEnterRoom = async (roomCode: string) => {
    if (!currentUser || !isAdmin) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await getIslandRoomAction(roomCode, currentUser.student_id);
      if (res.success && res.room) {
        lastMutationAtRef.current = Date.now();
        setCurrentRoom(res.room);
        setPlayers(res.players || []);
      } else {
        setErrorMsg(res.error || '방 정보를 불러올 수 없습니다.');
      }
    } catch {
      setErrorMsg('방 입장 중 오류가 발생했습니다.');
    } finally {
      setLoading(false);
    }
  };

  // 학생: 방 참가
  const handleJoinRoom = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!roomCodeInput.trim()) {
      setErrorMsg('방 코드 4자리를 입력해 주세요.');
      return;
    }
    const nickname = nicknameInput.trim() || (currentUser ? currentUser.name : '');
    if (!nickname) {
      setErrorMsg('닉네임을 입력해 주세요.');
      return;
    }

    setLoading(true);
    setErrorMsg('');
    try {
      const pid = getParticipantId();
      const getRes = await getIslandRoomAction(roomCodeInput.trim(), pid);
      if (!getRes.success || !getRes.room) {
        setErrorMsg(getRes.error || '존재하지 않는 방 코드입니다.');
        return;
      }

      const joinRes = await joinIslandPlayerAction(getRes.room.id, pid, nickname);
      if (joinRes.success && joinRes.room) {
        lastMutationAtRef.current = Date.now();
        setCurrentRoom(joinRes.room);
        if (joinRes.player) setMyPlayer(joinRes.player);
        setPlayers(getRes.players || []);
      } else {
        setErrorMsg(joinRes.error || '방 참가에 실패했습니다.');
      }
    } catch {
      setErrorMsg('방 참가 중 오류가 발생했습니다.');
    } finally {
      setLoading(false);
    }
  };

  // 관리자: 게임 시작
  const handleStartGame = async () => {
    if (!currentRoom || !isAdmin) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await startIslandGameAction(currentRoom.id, eventModeOption);
      if (res.success && res.room) {
        lastMutationAtRef.current = Date.now();
        setCurrentRoom(res.room);
      } else {
        setErrorMsg(res.error || '게임 시작 실패');
      }
    } catch {
      setErrorMsg('게임 시작 중 오류가 발생했습니다.');
    } finally {
      setLoading(false);
    }
  };

  // 관리자: 다음 라운드 / 게임 종료
  const handleNextRound = async () => {
    if (!currentRoom || !isAdmin) return;
    if (currentRoom.currentRound >= ISLAND_TOTAL_ROUNDS) {
      if (!confirm('12라운드가 모두 완료되었습니다. 최종 순위와 점수를 공개하시겠습니까?')) return;
    } else {
      const pendingCount = players.filter(
        (p) => !p.placedRounds.includes(currentRoom.currentRound)
      ).length;
      if (pendingCount > 0) {
        const proceed = confirm(
          `아직 ${pendingCount}명의 학생이 ${currentRoom.currentRound}라운드 숫자를 배치하지 않았습니다.\n다음 라운드로 넘어가면 미배치 학생은 이번 라운드를 건너뛰게 됩니다. 계속하시겠습니까?`
        );
        if (!proceed) return;
      }
    }

    setLoading(true);
    setErrorMsg('');
    try {
      const res = await nextIslandRoundAction(currentRoom.id);
      if (res.success && res.room) {
        lastMutationAtRef.current = Date.now();
        setCurrentRoom(res.room);
      } else {
        setErrorMsg(res.error || '다음 라운드 진행 실패');
      }
    } catch {
      setErrorMsg('다음 라운드 진행 중 오류가 발생했습니다.');
    } finally {
      setLoading(false);
    }
  };

  // 관리자: 일시정지 / 재개
  const handleTogglePause = async () => {
    if (!currentRoom || !isAdmin) return;
    setLoading(true);
    try {
      const res = await togglePauseIslandRoomAction(currentRoom.id);
      if (res.success && res.room) {
        lastMutationAtRef.current = Date.now();
        setCurrentRoom(res.room);
      } else {
        setErrorMsg(res.error || '일시정지 전환 실패');
      }
    } catch {
      setErrorMsg('일시정지 전환 중 오류가 발생했습니다.');
    } finally {
      setLoading(false);
    }
  };

  // 관리자: 리셋
  const handleResetGame = async () => {
    if (!currentRoom || !isAdmin) return;
    if (!confirm('게임을 초기화하고 처음(대기실)부터 다시 시작하시겠습니까?')) return;
    setLoading(true);
    try {
      const res = await resetIslandRoomAction(currentRoom.id);
      if (res.success && res.room) {
        lastMutationAtRef.current = Date.now();
        setCurrentRoom(res.room);
        setSelectedPlayerForView(null);
        setMyPlayer(null);
      } else {
        setErrorMsg(res.error || '리셋 실패');
      }
    } catch {
      setErrorMsg('리셋 중 오류가 발생했습니다.');
    } finally {
      setLoading(false);
    }
  };

  // 현재 라운드 정보 계산
  const currentRound = currentRoom?.currentRound || 0;
  const currentDrawnNumber =
    currentRoom && currentRound > 0 ? currentRoom.revealedNumbers[currentRound - 1] ?? null : null;

  const isGoldenRoundNow =
    currentRoom !== null && currentRound > 0 && currentRoom.goldenRound === currentRound;

  const isTileMoveRoundNow =
    currentRoom !== null && currentRound > 0 && currentRoom.tileMoveRound === currentRound;

  // 학생: 이번 라운드에서 타일 이동 이벤트를 아직 진행해야 하는지 판단
  const myTiles = myPlayer?.tiles || Array(16).fill(null);
  const myPlacedCount = myTiles.filter((t) => t !== null && t !== undefined).length;
  const hasEmptySlot = myTiles.some((t) => t === null || t === undefined);
  const isTileMoveWindowOpen =
    isTileMoveRoundNow &&
    currentRoom?.status === 'playing' &&
    !currentRoom.isPaused &&
    remainingSeconds > 0 &&
    myPlayer !== null &&
    myPlayer.tileMoveDoneRound !== currentRound &&
    myPlacedCount > 0 &&
    hasEmptySlot;

  const hasPlacedCurrentRound =
    myPlayer !== null && currentRound > 0 && myPlayer.placedRounds.includes(currentRound);

  // 내 게임판 실시간 점수 분석
  const myScoreBreakdown = useMemo(() => evaluateIslandBoard(myTiles), [myTiles]);

  // 학생: 숫자 타일 배치 확정
  const handleConfirmPlacement = async (slotIdx: number) => {
    if (!currentRoom || !myPlayer) return;
    if (currentRoom.isPaused) {
      alert('현재 선생님이 게임을 일시정지했습니다.');
      return;
    }
    if (hasPlacedCurrentRound) {
      alert(`이미 ${currentRound}라운드 숫자를 배치하셨습니다!`);
      return;
    }
    if (myTiles[slotIdx] !== null && myTiles[slotIdx] !== undefined) {
      alert('이미 숫자가 배치된 칸입니다.');
      return;
    }

    setLoading(true);
    setErrorMsg('');
    try {
      const pid = getParticipantId();
      const res = await placeIslandTileAction(currentRoom.id, pid, slotIdx);
      if (res.success && res.player) {
        lastMutationAtRef.current = Date.now();
        setMyPlayer(res.player);
        setSelectedSlotIndex(null);
      } else {
        setErrorMsg(res.error || '숫자 배치 실패');
      }
    } catch {
      setErrorMsg('숫자 배치 중 오류가 발생했습니다.');
    } finally {
      setLoading(false);
    }
  };

  // 학생: 타일 이동 확정
  const handleConfirmTileMove = async () => {
    if (!currentRoom || !myPlayer || moveFromIndex === null || moveToIndex === null) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const pid = getParticipantId();
      const res = await moveIslandTileAction(currentRoom.id, pid, moveFromIndex, moveToIndex);
      if (res.success && res.player) {
        lastMutationAtRef.current = Date.now();
        setMyPlayer(res.player);
        setMoveFromIndex(null);
        setMoveToIndex(null);
      } else {
        setErrorMsg(res.error || '타일 이동 실패');
      }
    } catch {
      setErrorMsg('타일 이동 중 오류가 발생했습니다.');
    } finally {
      setLoading(false);
    }
  };

  // 학생: 타일 이동 건너뛰기
  const handleSkipTileMove = async () => {
    if (!currentRoom || !myPlayer) return;
    setLoading(true);
    try {
      const pid = getParticipantId();
      const res = await skipIslandTileMoveAction(currentRoom.id, pid);
      if (res.success && res.player) {
        lastMutationAtRef.current = Date.now();
        setMyPlayer(res.player);
        setMoveFromIndex(null);
        setMoveToIndex(null);
      }
    } catch {
      setErrorMsg('건너뛰기 중 오류가 발생했습니다.');
    } finally {
      setLoading(false);
    }
  };

  // 공동 순위를 포함한 순위표 계산
  const rankedPlayers = useMemo(() => {
    const withBreakdown = players.map((p) => ({
      player: p,
      breakdown: evaluateIslandBoard(p.tiles),
    }));
    withBreakdown.sort((a, b) => b.breakdown.totalScore - a.breakdown.totalScore);

    let currentRank = 1;
    return withBreakdown.map((item, idx) => {
      if (idx > 0 && item.breakdown.totalScore < withBreakdown[idx - 1].breakdown.totalScore) {
        currentRank = idx + 1;
      }
      return { ...item, rank: currentRank };
    });
  }, [players]);

  const currentRoundPlacedCount =
    currentRound > 0
      ? players.filter((p) => p.placedRounds.includes(currentRound)).length
      : 0;

  // 4×4 보드 그리드 렌더링 공용 함수
  const render4x4Grid = (
    tiles: (IslandTile | null)[],
    mode: 'view' | 'place' | 'tile_move'
  ) => {
    const evalInfo = evaluateIslandBoard(tiles);
    const activeRunCellSet = new Set<number>();
    evalInfo.runs.forEach((r) => r.indices.forEach((idx) => activeRunCellSet.add(idx)));

    return (
      <div className="p-4 sm:p-5 bg-gradient-to-br from-teal-50 via-cyan-50 to-sky-50 rounded-[2rem] border-2 border-teal-100 shadow-inner">
        <div className="grid grid-cols-4 gap-2.5 sm:gap-3.5 max-w-[360px] sm:max-w-[400px] mx-auto">
          {Array.from({ length: 16 }).map((_, idx) => {
            const tile = tiles[idx];
            const isEmpty = tile === null || tile === undefined;
            const isSelectedPlace = mode === 'place' && selectedSlotIndex === idx;
            const isMoveSource = mode === 'tile_move' && moveFromIndex === idx;
            const isMoveDest = mode === 'tile_move' && moveToIndex === idx;
            const isInCombo = activeRunCellSet.has(idx);

            const handleClick = () => {
              if (mode === 'view' || currentRoom?.isPaused) return;

              if (mode === 'place') {
                if (isEmpty && !hasPlacedCurrentRound && currentDrawnNumber !== null) {
                  setSelectedSlotIndex(idx);
                }
                return;
              }

              if (mode === 'tile_move') {
                if (!isEmpty) {
                  setMoveFromIndex(idx);
                  if (moveToIndex === idx) setMoveToIndex(null);
                } else if (moveFromIndex !== null) {
                  setMoveToIndex(idx);
                }
              }
            };

            return (
              <button
                key={idx}
                type="button"
                disabled={mode === 'view'}
                onClick={handleClick}
                className={`aspect-square rounded-2xl flex flex-col items-center justify-center relative transition-all duration-200 border-2 select-none ${
                  isMoveSource
                    ? 'bg-rose-100 border-rose-500 ring-4 ring-rose-300/60 scale-105 z-10 cursor-pointer'
                    : isMoveDest
                    ? 'bg-emerald-100 border-emerald-500 ring-4 ring-emerald-300/60 scale-105 z-10 cursor-pointer'
                    : isSelectedPlace
                    ? 'bg-amber-100 border-amber-500 ring-4 ring-amber-300/60 scale-105 z-10 cursor-pointer'
                    : !isEmpty && tile.isGolden
                    ? 'bg-gradient-to-br from-amber-300 via-yellow-400 to-amber-500 text-amber-950 border-yellow-200 shadow-md'
                    : !isEmpty && isInCombo
                    ? 'bg-gradient-to-br from-teal-500 to-emerald-600 text-white border-teal-300 shadow-md'
                    : !isEmpty
                    ? 'bg-gradient-to-br from-sky-500 to-cyan-600 text-white border-sky-300 shadow-sm'
                    : mode === 'place' && !hasPlacedCurrentRound && currentDrawnNumber !== null
                    ? 'bg-white hover:bg-teal-50 border-teal-200 hover:border-teal-400 hover:scale-105 cursor-pointer shadow-sm'
                    : mode === 'tile_move' && moveFromIndex !== null
                    ? 'bg-emerald-50/70 hover:bg-emerald-100 border-dashed border-emerald-400 cursor-pointer'
                    : 'bg-white/80 border-cyan-100'
                }`}
              >
                <span
                  className={`text-[10px] font-bold absolute top-1 left-1.5 ${
                    !isEmpty
                      ? tile.isGolden
                        ? 'text-amber-900/70'
                        : 'text-white/70'
                      : 'text-gray-300'
                  }`}
                >
                  {idx + 1}
                </span>

                {!isEmpty ? (
                  <>
                    <span className="text-2xl sm:text-3xl font-black leading-none mt-1">
                      {tile.value}
                    </span>
                    {tile.isGolden && (
                      <span className="text-[9px] font-black bg-white/80 text-amber-800 px-1.5 py-0.2 rounded-full mt-0.5 shadow-sm">
                        ✨황금
                      </span>
                    )}
                    {isInCombo && !tile.isGolden && (
                      <span className="text-[9px] font-bold text-emerald-100 mt-0.5">연속</span>
                    )}
                  </>
                ) : (
                  <span className="text-xs font-bold text-gray-300">
                    {isSelectedPlace ? '선택!' : isMoveDest ? '이동!' : ''}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div className="w-full max-w-4xl mx-auto flex flex-col gap-8 animate-fade-in py-4">
      {/* ── 상단 배너 헤더 ── */}
      <div className="bg-gradient-to-r from-teal-500 via-cyan-500 to-sky-500 rounded-[2.5rem] p-8 text-white shadow-xl flex flex-col sm:flex-row items-center justify-between gap-6 relative overflow-hidden">
        <div className="absolute -top-12 -right-12 w-48 h-48 bg-white/10 rounded-full blur-2xl pointer-events-none" />
        <div className="flex items-center gap-4 z-10">
          <div className="w-16 h-16 bg-white/20 backdrop-blur-md rounded-2xl flex items-center justify-center text-3xl shadow-inner border border-white/30">
            🏝️
          </div>
          <div>
            <div className="flex items-center gap-2 mb-1 flex-wrap">
              <span className="px-3 py-0.5 bg-white/20 backdrop-blur-md rounded-full text-xs font-bold border border-white/30">
                실시간 전략 보드게임 · 개인전
              </span>
              {isAdmin && (
                <span className="px-2.5 py-0.5 bg-amber-400 text-amber-950 rounded-full text-xs font-black">
                  👑 선생님(관리자)
                </span>
              )}
            </div>
            <h2 className="text-3xl font-black tracking-tight">넘버 아일랜드 (NUMBER ISLAND)</h2>
            <p className="text-sm text-cyan-50 mt-1 font-medium">
              4×4 보드에 12개의 숫자를 전략적으로 배치해 연속 조합·황금섬 보너스·빙고를 완성하세요!
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 z-10">
          <button
            onClick={() => setShowRuleModal(true)}
            className="flex items-center gap-1.5 px-4 py-2 bg-white/20 hover:bg-white/30 backdrop-blur-md rounded-full text-sm font-bold transition-all border border-white/30"
          >
            <BookOpen className="w-4 h-4" /> 규칙서 보기
          </button>
          {currentRoom && (
            <button
              onClick={() => {
                setCurrentRoom(null);
                setMyPlayer(null);
                setSelectedPlayerForView(null);
              }}
              className="flex items-center gap-1.5 px-4 py-2 bg-slate-900/35 hover:bg-slate-900/55 backdrop-blur-md rounded-full text-sm font-bold transition-all border border-white/20"
            >
              <ArrowLeft className="w-4 h-4" /> 대기실 나가기
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="bg-red-50 border border-red-200 text-red-600 p-4 rounded-2xl text-center text-sm font-bold animate-fade-in flex items-center justify-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" /> {errorMsg}
        </div>
      )}

      {/* ───── 1. 방 접속 전 (대기실 / 방 입장 / 방 생성) ───── */}
      {!currentRoom && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* 학생: 방 코드 & 닉네임 입력 후 입장 */}
          <div className="bg-white rounded-[2.5rem] p-8 shadow-[0_10px_30px_rgba(181,200,255,0.2)] border border-white flex flex-col justify-between gap-6">
            <div>
              <div className="w-12 h-12 bg-teal-50 text-teal-600 rounded-2xl flex items-center justify-center text-2xl mb-4 font-bold">
                🏝️
              </div>
              <h3 className="text-2xl font-black text-[#2D3748] mb-2">게임 방 참가하기</h3>
              <p className="text-sm text-[#8E9BAE] font-medium mb-6">
                선생님이 알려주신 <strong>방 코드(4자리)</strong>와 <strong>닉네임</strong>을 입력하세요. (최대 {ISLAND_MAX_PLAYERS}명, 시작 후 신규 접속 제한)
              </p>

              <form onSubmit={handleJoinRoom} className="flex flex-col gap-4">
                <div>
                  <label className="text-xs font-bold text-gray-500 mb-1 block">방 코드 (4자리)</label>
                  <input
                    type="text"
                    maxLength={4}
                    placeholder="예: 1234"
                    value={roomCodeInput}
                    onChange={(e) => setRoomCodeInput(e.target.value)}
                    className="w-full px-5 py-3 text-center text-xl font-black tracking-widest bg-[#F8FBFE] border border-gray-200 rounded-2xl focus:outline-none focus:border-teal-400 text-gray-800"
                  />
                </div>

                <div>
                  <label className="text-xs font-bold text-gray-500 mb-1 block">플레이어 닉네임</label>
                  <input
                    type="text"
                    placeholder="닉네임 입력 (예: 홍길동)"
                    value={nicknameInput}
                    onChange={(e) => setNicknameInput(e.target.value)}
                    className="w-full px-5 py-3 text-center font-bold bg-[#F8FBFE] border border-gray-200 rounded-2xl focus:outline-none focus:border-teal-400 text-gray-800"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading || !roomCodeInput.trim()}
                  className="w-full py-4 bg-gradient-to-r from-teal-500 to-sky-500 text-white font-black text-lg rounded-full shadow-lg hover:scale-[1.02] transition-all disabled:opacity-50 mt-2"
                >
                  {loading ? '입장 중...' : '넘버 아일랜드 입장하기 🚀'}
                </button>
              </form>
            </div>
          </div>

          {/* 선생님(관리자): 기존 방 목록 & 새 방 생성 */}
          <div className="flex flex-col gap-6">
            {isAdmin && (
              <div className="bg-white rounded-[2.5rem] p-8 shadow-[0_10px_30px_rgba(181,200,255,0.2)] border border-teal-100 flex flex-col gap-4">
                <div className="flex items-center justify-between border-b pb-3 border-gray-100">
                  <h3 className="text-xl font-black text-gray-800 flex items-center gap-2">
                    <Settings className="w-5 h-5 text-teal-600" />
                    생성된 넘버 아일랜드 방 목록
                  </h3>
                  <button
                    onClick={fetchAdminRoomList}
                    className="p-2 text-gray-400 hover:text-teal-600 hover:bg-teal-50 rounded-full transition-colors"
                    title="목록 새로고침"
                  >
                    <RefreshCw className={`w-4 h-4 ${loadingRoomList ? 'animate-spin' : ''}`} />
                  </button>
                </div>

                <div className="flex flex-col gap-2.5 max-h-60 overflow-y-auto pr-1">
                  {loadingRoomList ? (
                    <p className="text-xs text-gray-400 text-center py-4">방 목록 불러오는 중...</p>
                  ) : adminRoomList.length === 0 ? (
                    <p className="text-xs text-gray-400 text-center py-4">
                      아직 생성된 방이 없습니다. 아래 버튼으로 새 방을 만드세요!
                    </p>
                  ) : (
                    adminRoomList.map((room) => (
                      <div
                        key={room.id}
                        className="flex items-center justify-between p-3.5 bg-[#F8FBFE] rounded-2xl border border-gray-100 hover:border-teal-200 transition-all"
                      >
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 bg-teal-100 text-teal-700 rounded-xl font-black flex items-center justify-center text-sm">
                            {room.room_code}
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-sm text-gray-800">방코드: {room.room_code}</span>
                              {room.status === 'playing' ? (
                                <span className="px-2 py-0.5 bg-red-100 text-red-600 rounded-full text-[10px] font-bold">
                                  진행 중
                                </span>
                              ) : room.status === 'ended' ? (
                                <span className="px-2 py-0.5 bg-gray-100 text-gray-500 rounded-full text-[10px] font-bold">
                                  종료됨
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 bg-green-100 text-green-700 rounded-full text-[10px] font-bold">
                                  대기 중
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-gray-400">
                              라운드: {room.currentRound}/{ISLAND_TOTAL_ROUNDS} ·{' '}
                              {room.created_at ? new Date(room.created_at).toLocaleDateString() : ''}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => handleAdminEnterRoom(room.room_code)}
                            className="px-3.5 py-1.5 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-xs font-bold transition-transform hover:scale-105 shadow-sm flex items-center gap-1"
                          >
                            <Play className="w-3 h-3 fill-current" /> 관리/진행
                          </button>
                          <button
                            onClick={() => handleDeleteRoom(room.id, room.room_code)}
                            className="p-1.5 text-gray-300 hover:text-red-500 hover:bg-red-50 rounded-xl transition-colors"
                            title="방 삭제"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            <div className="bg-gradient-to-br from-teal-500/10 to-sky-500/10 rounded-[2.5rem] p-8 shadow-[0_10px_30px_rgba(181,200,255,0.2)] border border-teal-200/60 flex flex-col justify-between gap-6">
              <div>
                <div className="w-12 h-12 bg-teal-100 text-teal-700 rounded-2xl flex items-center justify-center text-2xl mb-4 font-bold">
                  🏫
                </div>
                <h3 className="text-2xl font-black text-[#2D3748] mb-2">선생님 전용 방 생성</h3>
                <p className="text-sm text-gray-600 font-medium mb-4">
                  최대 {ISLAND_MAX_PLAYERS}명의 학생이 참여하는 4×4 전략 숫자 배치 게임을 시작하세요!
                </p>

                {isAdmin && (
                  <div className="bg-white/80 rounded-2xl p-4 border border-teal-100 flex flex-col gap-2">
                    <span className="text-xs font-black text-teal-800">특별 이벤트 발생 설정</span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setEventModeOption('random')}
                        className={`flex-1 py-2 px-3 rounded-xl text-xs font-bold border transition-all ${
                          eventModeOption === 'random'
                            ? 'bg-teal-600 text-white border-transparent shadow-sm'
                            : 'bg-white text-gray-600 border-gray-200'
                        }`}
                      >
                        🎲 랜덤 (미발생 가능)
                      </button>
                      <button
                        type="button"
                        onClick={() => setEventModeOption('guaranteed')}
                        className={`flex-1 py-2 px-3 rounded-xl text-xs font-bold border transition-all ${
                          eventModeOption === 'guaranteed'
                            ? 'bg-amber-500 text-white border-transparent shadow-sm'
                            : 'bg-white text-gray-600 border-gray-200'
                        }`}
                      >
                        ✨ 두 이벤트 1회씩 보장
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {isAdmin ? (
                <button
                  onClick={handleCreateRoom}
                  disabled={loading}
                  className="w-full py-4 bg-gradient-to-r from-teal-500 to-cyan-600 text-white font-black text-lg rounded-full shadow-lg hover:scale-[1.02] transition-all disabled:opacity-50 flex items-center justify-center gap-2"
                >
                  <Plus className="w-5 h-5" />
                  {loading ? '생성 중...' : '새로운 넘버 아일랜드 방 만들기 ✨'}
                </button>
              ) : (
                <div className="p-4 bg-white/80 rounded-2xl border border-teal-200 text-xs text-teal-800 font-semibold text-center">
                  💡 방 생성을 하려면 관리자 계정(학번 10000)으로 로그인해 주세요.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ───── 2. 방 접속 후 (게임 진행 화면) ───── */}
      {currentRoom && (
        <div className="flex flex-col gap-6">
          {/* 상단 방 상태 바 & 교사 컨트롤 */}
          <div className="bg-white rounded-[2.5rem] p-6 sm:p-7 shadow-[0_10px_30px_rgba(181,200,255,0.2)] border border-white flex flex-col lg:flex-row items-center justify-between gap-5">
            <div className="flex items-center gap-4">
              <div className="w-14 h-14 bg-teal-100 text-teal-800 rounded-2xl flex items-center justify-center font-black text-2xl shadow-inner">
                {currentRoom.room_code}
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs text-gray-400 font-bold uppercase tracking-wider">방 코드</span>
                  {currentRoom.status === 'waiting' ? (
                    <span className="px-2.5 py-0.5 bg-green-100 text-green-700 rounded-full text-[11px] font-black">
                      🟢 대기 중 (학생 입장 가능)
                    </span>
                  ) : currentRoom.status === 'ended' ? (
                    <span className="px-2.5 py-0.5 bg-amber-100 text-amber-800 rounded-full text-[11px] font-black">
                      🏆 게임 종료 · 최종 순위 공개
                    </span>
                  ) : currentRoom.isPaused ? (
                    <span className="px-2.5 py-0.5 bg-rose-100 text-rose-700 rounded-full text-[11px] font-black">
                      ⏸️ 일시정지됨
                    </span>
                  ) : (
                    <span className="px-2.5 py-0.5 bg-red-100 text-red-600 rounded-full text-[11px] font-black flex items-center gap-1">
                      <Lock className="w-3 h-3" /> 게임 진행 중 (ROUND {currentRound}/{ISLAND_TOTAL_ROUNDS})
                    </span>
                  )}
                </div>
                <h4 className="text-xl font-black text-gray-800 mt-1">넘버 아일랜드 실시간 게임</h4>
                <p className="text-xs text-teal-700 font-semibold flex items-center gap-2 mt-0.5">
                  <Users className="w-3.5 h-3.5" /> 참가자: {players.length} / {ISLAND_MAX_PLAYERS}명
                </p>
              </div>
            </div>

            {/* 교사 전용 진행 컨트롤 */}
            {isAdmin && (
              <div className="flex flex-col sm:flex-row items-center gap-3 flex-wrap justify-center">
                {currentRoom.status === 'playing' && (
                  <div className="px-4 py-2 bg-teal-50 border border-teal-100 rounded-2xl text-center">
                    <p className="text-[11px] text-teal-600 font-bold">
                      라운드 {currentRound} 배치 완료
                    </p>
                    <p className="text-sm font-black text-teal-900">
                      {currentRoundPlacedCount}명 / {players.length}명
                    </p>
                  </div>
                )}

                <div className="flex items-center gap-2 flex-wrap justify-center">
                  {currentRoom.status === 'waiting' && (
                    <button
                      onClick={handleStartGame}
                      disabled={loading}
                      className="px-6 py-3 bg-gradient-to-r from-emerald-500 to-teal-600 text-white font-black rounded-full shadow-md hover:scale-105 transition-all text-sm flex items-center gap-2"
                    >
                      <Play className="w-4 h-4 fill-current" /> 게임 시작하기 (1/12 라운드)
                    </button>
                  )}

                  {currentRoom.status === 'playing' && (
                    <>
                      <button
                        onClick={handleTogglePause}
                        disabled={loading}
                        className={`px-4 py-3 font-black rounded-full shadow-sm text-sm flex items-center gap-1.5 transition-all ${
                          currentRoom.isPaused
                            ? 'bg-emerald-500 hover:bg-emerald-600 text-white'
                            : 'bg-amber-100 hover:bg-amber-200 text-amber-900'
                        }`}
                      >
                        {currentRoom.isPaused ? (
                          <>
                            <Play className="w-4 h-4 fill-current" /> 재개하기
                          </>
                        ) : (
                          <>
                            <Pause className="w-4 h-4" /> 일시정지
                          </>
                        )}
                      </button>

                      <button
                        onClick={handleNextRound}
                        disabled={loading}
                        className="px-6 py-3 bg-gradient-to-r from-teal-500 to-sky-600 text-white font-black rounded-full shadow-md hover:scale-105 transition-all text-sm flex items-center gap-1.5"
                      >
                        <Sparkles className="w-4 h-4" />
                        {currentRound < ISLAND_TOTAL_ROUNDS
                          ? `다음 숫자 공개 (${currentRound + 1}/${ISLAND_TOTAL_ROUNDS})`
                          : '12라운드 종료 · 순위 공개 🏆'}
                      </button>
                    </>
                  )}

                  <button
                    onClick={handleResetGame}
                    className="p-3 bg-gray-100 text-gray-500 hover:text-red-500 hover:bg-red-50 rounded-full transition-colors"
                    title="게임 리셋"
                  >
                    <RefreshCw className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* 교사 전용: 예정 이벤트 미리보기 바 */}
          {isAdmin && currentRoom.status === 'playing' && (
            <div className="bg-white rounded-2xl px-5 py-3 border border-teal-100 shadow-sm flex items-center justify-between flex-wrap gap-2 text-xs font-bold">
              <span className="text-gray-600">📌 [선생님 확인용] 이번 게임 특별 이벤트 일정:</span>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="px-3 py-1 bg-amber-50 text-amber-800 border border-amber-200 rounded-full">
                  ✨ 황금섬:{' '}
                  {currentRoom.goldenRound ? `${currentRoom.goldenRound}라운드` : '미발생'}
                </span>
                <span className="px-3 py-1 bg-rose-50 text-rose-800 border border-rose-200 rounded-full">
                  🔀 타일 이동:{' '}
                  {currentRoom.tileMoveRound ? `${currentRoom.tileMoveRound}라운드` : '미발생'}
                </span>
              </div>
            </div>
          )}

          {/* ── 전광판: 이번 라운드 숫자 & 특별 이벤트 배너 ── */}
          <div className="bg-gradient-to-br from-slate-900 via-teal-950 to-slate-900 rounded-[2.5rem] p-6 sm:p-8 text-white shadow-2xl flex flex-col items-center justify-center text-center gap-4 relative overflow-hidden border border-slate-800">
            {currentRoom.isPaused && (
              <div className="w-full max-w-xl bg-rose-500/20 border-2 border-rose-400 rounded-2xl px-4 py-3 text-rose-200 font-black text-sm animate-pulse">
                ⏸️ 선생님이 게임을 일시정지했습니다. 재개될 때까지 잠시 기다려 주세요!
              </div>
            )}

            {/* 특별 이벤트 알림 배너 */}
            {isGoldenRoundNow && (
              <div className="w-full max-w-xl bg-gradient-to-r from-amber-500/30 via-yellow-400/30 to-amber-500/30 border-2 border-amber-300 rounded-2xl px-5 py-3 flex items-center justify-center gap-2 text-amber-200 font-black text-sm shadow-lg animate-fade-in">
                <Sparkles className="w-5 h-5 text-amber-300 shrink-0" />
                <span>
                  ✨ 황금섬 이벤트 발동! 이번 라운드 숫자 타일은 <strong>황금 타일</strong>입니다 (포함 조합마다 +2점 보너스)!
                </span>
              </div>
            )}

            {isTileMoveRoundNow && (
              <div className="w-full max-w-xl bg-gradient-to-r from-rose-500/30 via-pink-500/30 to-rose-500/30 border-2 border-rose-300 rounded-2xl px-5 py-3 flex flex-col sm:flex-row items-center justify-between gap-2 text-rose-100 font-black text-sm shadow-lg animate-fade-in">
                <div className="flex items-center gap-2">
                  <ArrowRightLeft className="w-5 h-5 text-rose-300 shrink-0" />
                  <span>
                    🔀 타일 이동 이벤트! 이미 배치한 타일 1개를 빈칸으로 이동할 수 있습니다.
                  </span>
                </div>
                <span className="px-3 py-1 bg-rose-600 text-white rounded-full text-xs font-black flex items-center gap-1 shrink-0">
                  <Clock className="w-3.5 h-3.5" />
                  {remainingSeconds > 0 ? `${remainingSeconds}초 남음` : '이동 시간 종료'}
                </span>
              </div>
            )}

            <p className="text-xs text-cyan-300 font-bold tracking-widest uppercase">
              ROUND {currentRound} / {ISLAND_TOTAL_ROUNDS}
            </p>

            {/* 이번 라운드 공개 숫자 */}
            <div
              className={`w-28 h-28 sm:w-32 sm:h-32 rounded-3xl flex flex-col items-center justify-center shadow-2xl border-4 transition-all ${
                isGoldenRoundNow
                  ? 'bg-gradient-to-br from-amber-300 via-yellow-400 to-amber-500 text-amber-950 border-yellow-100 shadow-[0_0_50px_rgba(251,191,36,0.65)] animate-bounce'
                  : 'bg-gradient-to-br from-teal-400 to-cyan-500 text-slate-950 border-teal-200 shadow-[0_0_40px_rgba(45,212,191,0.45)]'
              }`}
            >
              <span className="text-5xl sm:text-6xl font-black leading-none">
                {currentDrawnNumber !== null ? currentDrawnNumber : '❓'}
              </span>
              {isGoldenRoundNow && (
                <span className="text-[11px] font-black bg-white/80 text-amber-900 px-2 py-0.5 rounded-full mt-1">
                  ✨ 황금 타일
                </span>
              )}
            </div>

            <p className="text-xs sm:text-sm text-slate-300 font-medium">
              {currentRoom.status === 'waiting'
                ? '선생님이 게임을 시작할 때까지 대기해 주세요.'
                : currentRoom.status === 'ended'
                ? '12라운드가 모두 종료되었습니다! 아래에서 최종 순위와 점수를 확인하세요.'
                : currentDrawnNumber !== null
                ? `이번 라운드 숫자 [ ${currentDrawnNumber} ] (을)를 4×4 게임판의 빈칸에 배치하세요!`
                : '잠시만 기다려 주세요.'}
            </p>

            {/* 지금까지 공개된 숫자 히스토리 */}
            <div className="w-full flex items-center justify-center gap-2 flex-wrap mt-1 bg-slate-800/60 p-3 rounded-2xl border border-slate-700">
              <span className="text-xs text-slate-400 font-bold mr-1">공개된 숫자:</span>
              {currentRoom.revealedNumbers.length === 0 ? (
                <span className="text-xs text-slate-500">아직 없음</span>
              ) : (
                currentRoom.revealedNumbers.map((n, idx) => {
                  const roundNo = idx + 1;
                  const wasGolden = currentRoom.goldenRound === roundNo;
                  const isLatest = roundNo === currentRound;
                  return (
                    <span
                      key={idx}
                      title={`${roundNo}라운드${wasGolden ? ' (황금 타일)' : ''}`}
                      className={`w-8 h-8 rounded-xl text-xs font-black flex items-center justify-center border ${
                        wasGolden
                          ? 'bg-amber-400 text-amber-950 border-yellow-200 shadow-md'
                          : isLatest
                          ? 'bg-teal-400 text-slate-950 border-teal-200 scale-110 shadow-md'
                          : 'bg-teal-400/20 text-teal-200 border-teal-400/40'
                      }`}
                    >
                      {n}
                      {wasGolden && <span className="text-[9px] ml-0.5">★</span>}
                    </span>
                  );
                })
              )}
            </div>
          </div>

          {/* ── 학생 화면: 개인 4×4 보드 & 점수 분석 ── */}
          {!isAdmin && myPlayer && (
            <div className="bg-white rounded-[2.5rem] p-6 sm:p-8 shadow-[0_12px_40px_rgba(199,206,234,0.3)] border border-white flex flex-col gap-6">
              <div className="flex flex-col sm:flex-row items-center justify-between border-b pb-4 border-gray-100 gap-4">
                <div>
                  <h3 className="text-xl font-black text-gray-800 flex items-center gap-2">
                    <Grid3X3 className="w-5 h-5 text-teal-600" />
                    {myPlayer.student_name} 님의 4×4 넘버 아일랜드
                  </h3>
                  <p className="text-xs text-gray-500 mt-1">
                    배치한 숫자: <strong>{myPlacedCount} / 12개</strong> · 남은 빈칸:{' '}
                    <strong>{16 - myPlacedCount}칸</strong> (최종 4칸 빈칸)
                  </p>
                </div>

                {/* 실시간 예상 점수 배지 */}
                <div className="flex items-center gap-3 flex-wrap justify-center">
                  <div className="px-4 py-2 bg-gradient-to-r from-teal-500 to-emerald-500 text-white rounded-2xl shadow-md flex items-center gap-2">
                    <Trophy className="w-5 h-5" />
                    <div>
                      <p className="text-[10px] uppercase font-bold opacity-90">현재 예상 점수</p>
                      <p className="text-lg font-black leading-none">{myScoreBreakdown.totalScore}점</p>
                    </div>
                  </div>
                </div>
              </div>

              {/* 타일 이동 이벤트 진행 패널 (20초 창이 열려있을 때 우선 표시) */}
              {isTileMoveWindowOpen ? (
                <div className="bg-rose-50 border-2 border-rose-300 rounded-3xl p-5 flex flex-col gap-4 animate-fade-in">
                  <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                    <div>
                      <h4 className="text-base font-black text-rose-900 flex items-center gap-2">
                        <ArrowRightLeft className="w-5 h-5 text-rose-600" />
                        타일 이동 이벤트 진행 중! ({remainingSeconds}초 남음)
                      </h4>
                      <p className="text-xs text-rose-700 mt-0.5">
                        ① 이미 놓인 숫자 타일을 클릭한 뒤 ➔ ② 이동할 빈칸을 클릭하세요! (타일 1개만 이동 가능)
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleSkipTileMove}
                      disabled={loading}
                      className="px-4 py-2 bg-white hover:bg-gray-100 text-gray-700 border border-gray-200 rounded-full text-xs font-black flex items-center gap-1 shrink-0"
                    >
                      <SkipForward className="w-3.5 h-3.5" /> 이동 안 하고 건너뛰기
                    </button>
                  </div>

                  {render4x4Grid(myTiles, 'tile_move')}

                  <div className="flex items-center justify-center gap-3">
                    {moveFromIndex !== null && moveToIndex !== null ? (
                      <button
                        type="button"
                        onClick={handleConfirmTileMove}
                        disabled={loading}
                        className="px-6 py-3 bg-gradient-to-r from-rose-500 to-pink-600 text-white font-black rounded-full shadow-lg hover:scale-105 transition-all text-sm flex items-center gap-2"
                      >
                        <Check className="w-4 h-4" />
                        {moveFromIndex + 1}번 칸 타일 ➔ {moveToIndex + 1}번 칸으로 이동 확정!
                      </button>
                    ) : (
                      <span className="text-xs font-bold text-rose-700">
                        {moveFromIndex === null
                          ? '👉 1단계: 이동할 기존 숫자 타일을 클릭하세요.'
                          : `👉 2단계: ${moveFromIndex + 1}번 칸 타일을 옮길 빈칸을 클릭하세요.`}
                      </span>
                    )}
                  </div>
                </div>
              ) : (
                <>
                  {/* 일반 숫자 배치 4×4 게임판 */}
                  {render4x4Grid(
                    myTiles,
                    currentRoom.status === 'playing' && !hasPlacedCurrentRound ? 'place' : 'view'
                  )}

                  {/* 배치 확정 버튼 및 라운드 안내 */}
                  {currentRoom.status === 'playing' && (
                    <div className="flex flex-col items-center gap-3">
                      {hasPlacedCurrentRound ? (
                        <div className="bg-emerald-50 border border-emerald-200 p-3.5 rounded-2xl w-full text-center text-xs text-emerald-800 font-bold flex items-center justify-center gap-1.5">
                          <Check className="w-4 h-4 text-emerald-600" />
                          {currentRound}라운드 숫자 [ {currentDrawnNumber} ] 배치를 완료했습니다! 선생님이 다음 숫자를 공개할 때까지 기다려 주세요. ⏳
                        </div>
                      ) : selectedSlotIndex !== null ? (
                        <button
                          type="button"
                          onClick={() => handleConfirmPlacement(selectedSlotIndex)}
                          disabled={loading || currentRoom.isPaused}
                          className="px-7 py-3.5 bg-gradient-to-r from-emerald-500 to-teal-600 text-white font-black rounded-full text-sm sm:text-base shadow-lg hover:scale-105 transition-all flex items-center gap-2 animate-pulse"
                        >
                          <Check className="w-5 h-5" />
                          {selectedSlotIndex + 1}번 칸에 숫자 [{currentDrawnNumber}]
                          {isGoldenRoundNow ? ' ✨(황금)' : ''} 배치 확정!
                        </button>
                      ) : (
                        <div className="bg-amber-50 border border-amber-200 p-3.5 rounded-2xl w-full text-center text-xs text-amber-900 font-bold">
                          🔔 {currentRound}라운드 숫자 [ {currentDrawnNumber} ] (을)를 배치할 빈칸을 클릭해 주세요!
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}

              {/* 실시간 점수 3가지 항목 상세 내역 + 빙고 현황 */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-[#F8FBFE] p-5 rounded-3xl border border-gray-100">
                {/* ① 메인 점수 */}
                <div className="bg-white p-4 rounded-2xl border border-gray-100 shadow-sm flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-gray-700">① 메인 점수 (연속 조합)</span>
                    <span className="text-sm font-black text-teal-600">
                      {myScoreBreakdown.mainScore}점
                    </span>
                  </div>
                  {myScoreBreakdown.runs.length === 0 ? (
                    <p className="text-[11px] text-gray-400">
                      가로/세로 3칸 이상 연속(오름·내림차순) 조합이 아직 없습니다.
                    </p>
                  ) : (
                    <div className="flex flex-col gap-1">
                      {myScoreBreakdown.runs.map((r, i) => (
                        <div
                          key={i}
                          className="text-[11px] font-bold text-gray-600 flex items-center justify-between bg-teal-50/70 px-2.5 py-1 rounded-lg"
                        >
                          <span>
                            {r.direction} {r.lineIndex}줄 ({r.values.join('-')})
                          </span>
                          <span className="text-teal-700 font-black">+{r.baseScore}점</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* ② 황금섬 보너스 */}
                <div className="bg-white p-4 rounded-2xl border border-gray-100 shadow-sm flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-gray-700">② 황금섬 보너스</span>
                    <span className="text-sm font-black text-amber-500">
                      +{myScoreBreakdown.goldenBonus}점
                    </span>
                  </div>
                  <p className="text-[11px] text-gray-500 leading-relaxed">
                    황금 타일이 포함된 유효한 메인 점수 조합마다 <strong>+2점</strong>이 추가됩니다.
                  </p>
                  <div className="mt-auto text-[11px] font-bold text-amber-700">
                    적용된 조합:{' '}
                    {myScoreBreakdown.runs.filter((r) => r.hasGolden).length}개
                  </div>
                </div>

                {/* ③ 빙고 현황 */}
                <div className="bg-white p-4 rounded-2xl border border-gray-100 shadow-sm flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-gray-700">③ 빙고 현황</span>
                    <span className="text-sm font-black text-indigo-600">
                      {myScoreBreakdown.bingoCount}줄 (+{myScoreBreakdown.bingoScore}점)
                    </span>
                  </div>
                  <p className="text-[11px] text-gray-400">
                    3줄 완성 시 5점 · 4줄 이상 완성 시 10점 (최대 10점)
                  </p>
                  {myScoreBreakdown.completedBingoLines.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-1">
                      {myScoreBreakdown.completedBingoLines.map((b, i) => (
                        <span
                          key={i}
                          className="px-2 py-0.5 bg-indigo-50 text-indigo-700 rounded-lg text-[10px] font-black border border-indigo-100"
                        >
                          {b.label}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ── 게임 종료: 최종 순위표 및 시상대 (학생 & 관리자 모두 공개) ── */}
          {currentRoom.status === 'ended' && (
            <div className="bg-white rounded-[2.5rem] p-6 sm:p-8 shadow-2xl border-2 border-amber-300 flex flex-col gap-6 animate-fade-in">
              <div className="flex items-center justify-between border-b pb-4 border-gray-100 flex-wrap gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 bg-gradient-to-br from-amber-400 to-orange-500 text-white rounded-2xl flex items-center justify-center text-2xl shadow-md">
                    🏆
                  </div>
                  <div>
                    <h3 className="text-2xl font-black text-gray-800">
                      넘버 아일랜드 최종 순위 발표!
                    </h3>
                    <p className="text-xs text-gray-500 font-semibold">
                      메인 점수 + 황금섬 보너스 + 빙고 점수를 합산한 최종 결과입니다. (동점자 공동 순위)
                    </p>
                  </div>
                </div>
              </div>

              {rankedPlayers.length === 0 ? (
                <p className="text-sm text-gray-400 text-center py-6">참가한 학생이 없습니다.</p>
              ) : (
                <div className="flex flex-col gap-3">
                  {rankedPlayers.map(({ player, breakdown, rank }) => {
                    const medals: Record<number, string> = { 1: '🥇', 2: '🥈', 3: '🥉' };
                    const isMe = !isAdmin && myPlayer?.student_id === player.student_id;

                    return (
                      <div
                        key={player.student_id}
                        onClick={() => isAdmin && setSelectedPlayerForView(player)}
                        className={`p-4 sm:p-5 rounded-3xl border-2 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 transition-all ${
                          isAdmin ? 'cursor-pointer hover:border-teal-300' : ''
                        } ${
                          rank === 1
                            ? 'bg-gradient-to-r from-amber-50 via-yellow-50 to-orange-50 border-amber-400 shadow-md'
                            : isMe
                            ? 'bg-teal-50/70 border-teal-300'
                            : 'bg-[#F8FBFE] border-gray-100'
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <span
                            className={`w-10 h-10 rounded-2xl flex items-center justify-center font-black text-base ${
                              rank === 1
                                ? 'bg-amber-400 text-slate-950 shadow'
                                : rank <= 3
                                ? 'bg-teal-100 text-teal-800'
                                : 'bg-gray-200 text-gray-600'
                            }`}
                          >
                            {medals[rank] || `${rank}위`}
                          </span>
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-black text-base text-gray-800">
                                {player.student_name}
                              </span>
                              {isMe && (
                                <span className="px-2 py-0.5 bg-teal-600 text-white rounded-full text-[10px] font-black">
                                  나
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-gray-500 mt-0.5">
                              메인 <strong>{breakdown.mainScore}점</strong> + 황금섬{' '}
                              <strong>{breakdown.goldenBonus}점</strong> + 빙고({breakdown.bingoCount}줄){' '}
                              <strong>{breakdown.bingoScore}점</strong>
                            </p>
                          </div>
                        </div>

                        <div className="text-right self-end sm:self-center">
                          <span className="text-2xl font-black text-amber-600">
                            {breakdown.totalScore}
                          </span>
                          <span className="text-xs font-bold text-gray-500 ml-1">점</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ── 관리자 관전 화면: 특정 학생의 4×4 게임판 실시간 확인 ── */}
          {isAdmin && selectedPlayerForView && (
            <div className="bg-gradient-to-br from-teal-50 to-sky-50 rounded-[2.5rem] p-6 sm:p-8 border-2 border-teal-200 shadow-xl flex flex-col gap-4 animate-fade-in">
              <div className="flex items-center justify-between border-b pb-3 border-teal-200">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 bg-teal-600 text-white rounded-xl flex items-center justify-center font-bold">
                    <Eye className="w-5 h-5" />
                  </div>
                  <div>
                    <h4 className="text-lg font-black text-teal-950">
                      [실시간 보드 관전] {selectedPlayerForView.student_name} 학생
                    </h4>
                    {(() => {
                      const info = evaluateIslandBoard(selectedPlayerForView.tiles);
                      return (
                        <p className="text-xs text-teal-700 font-semibold">
                          총점 <strong>{info.totalScore}점</strong> (메인 {info.mainScore} + 황금{' '}
                          {info.goldenBonus} + 빙고 {info.bingoScore} [{info.bingoCount}줄])
                        </p>
                      );
                    })()}
                  </div>
                </div>
                <button
                  onClick={() => setSelectedPlayerForView(null)}
                  className="px-4 py-1.5 bg-white text-teal-700 hover:bg-teal-100 rounded-full text-xs font-bold border border-teal-200"
                >
                  관전 닫기 ✕
                </button>
              </div>

              {render4x4Grid(selectedPlayerForView.tiles, 'view')}
            </div>
          )}

          {/* ── 관리자 실시간 참가자 제출 현황 & 순위표 ── */}
          {isAdmin && (
            <div className="bg-white rounded-[2.5rem] p-6 sm:p-8 shadow-[0_12px_40px_rgba(199,206,234,0.3)] border border-white flex flex-col gap-6">
              <div className="flex flex-col sm:flex-row items-center justify-between border-b pb-4 border-gray-100 gap-4">
                <div className="flex items-center gap-2 bg-[#F0F4FF] p-1.5 rounded-full">
                  <button
                    onClick={() => setAdminViewTab('status')}
                    className={`px-5 py-2 rounded-full text-sm font-bold transition-all ${
                      adminViewTab === 'status'
                        ? 'bg-gradient-to-r from-teal-500 to-emerald-600 text-white shadow-md'
                        : 'text-gray-500 hover:text-gray-800'
                    }`}
                  >
                    📋 배치 완료 현황 ({currentRoundPlacedCount}/{players.length}명)
                  </button>
                  <button
                    onClick={() => setAdminViewTab('score')}
                    className={`px-5 py-2 rounded-full text-sm font-bold transition-all ${
                      adminViewTab === 'score'
                        ? 'bg-gradient-to-r from-amber-400 to-orange-500 text-white shadow-md'
                        : 'text-gray-500 hover:text-gray-800'
                    }`}
                  >
                    🏆 실시간 점수 순위표
                  </button>
                </div>

                <span className="text-xs text-teal-600 font-semibold">
                  💡 학생 카드를 클릭하면 해당 학생의 4×4 게임판을 실시간으로 볼 수 있습니다.
                </span>
              </div>

              {adminViewTab === 'status' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                  {players.length === 0 ? (
                    <p className="text-sm text-gray-400 text-center py-6 col-span-full">
                      아직 접속한 학생이 없습니다.
                    </p>
                  ) : (
                    players
                      .slice()
                      .sort((a, b) => a.student_name.localeCompare(b.student_name))
                      .map((p) => {
                        const placedCount = p.tiles.filter((x) => x !== null && x !== undefined).length;
                        const isRoundDone =
                          currentRound > 0 && p.placedRounds.includes(currentRound);

                        return (
                          <div
                            key={p.student_id}
                            onClick={() => setSelectedPlayerForView(p)}
                            className={`p-4 rounded-2xl border transition-all flex items-center justify-between cursor-pointer hover:border-teal-300 hover:shadow-md ${
                              selectedPlayerForView?.student_id === p.student_id
                                ? 'bg-teal-100 border-teal-400 ring-2 ring-teal-300'
                                : isRoundDone
                                ? 'bg-emerald-50/50 border-emerald-200'
                                : 'bg-amber-50/40 border-amber-200'
                            }`}
                          >
                            <div className="flex items-center gap-3">
                              <div
                                className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-black ${
                                  isRoundDone
                                    ? 'bg-emerald-500 text-white'
                                    : 'bg-amber-200 text-amber-900'
                                }`}
                              >
                                {isRoundDone ? <Check className="w-5 h-5" /> : '⏳'}
                              </div>
                              <div>
                                <p className="font-bold text-sm text-gray-800 flex items-center gap-1.5">
                                  {p.student_name}
                                  <Eye className="w-3.5 h-3.5 text-teal-500" />
                                </p>
                                <p className="text-[11px] text-gray-400">
                                  배치 타일: {placedCount}/12
                                </p>
                              </div>
                            </div>

                            <div>
                              {currentRound === 0 ? (
                                <span className="px-2.5 py-1 bg-gray-100 text-gray-600 rounded-full text-xs font-bold">
                                  대기 중
                                </span>
                              ) : isRoundDone ? (
                                <span className="px-2.5 py-1 bg-emerald-100 text-emerald-700 rounded-full text-xs font-black">
                                  배치 완료
                                </span>
                              ) : (
                                <span className="px-2.5 py-1 bg-amber-100 text-amber-800 rounded-full text-xs font-black animate-pulse">
                                  배치 중
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })
                  )}
                </div>
              )}

              {adminViewTab === 'score' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                  {rankedPlayers.length === 0 ? (
                    <p className="text-sm text-gray-400 text-center py-6 col-span-full">
                      아직 접속한 학생이 없습니다.
                    </p>
                  ) : (
                    rankedPlayers.map(({ player, breakdown, rank }) => {
                      const medals: Record<number, string> = { 1: '🥇', 2: '🥈', 3: '🥉' };
                      return (
                        <div
                          key={player.student_id}
                          onClick={() => setSelectedPlayerForView(player)}
                          className={`p-4 rounded-2xl border transition-all flex items-center justify-between cursor-pointer hover:border-teal-300 hover:shadow-md ${
                            selectedPlayerForView?.student_id === player.student_id
                              ? 'bg-teal-100 border-teal-400 ring-2 ring-teal-300'
                              : rank <= 3
                              ? 'bg-gradient-to-r from-amber-50 to-orange-50 border-amber-200'
                              : 'bg-[#F8FBFE] border-gray-100'
                          }`}
                        >
                          <div className="flex items-center gap-3">
                            <span
                              className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-black ${
                                rank <= 3
                                  ? 'bg-gradient-to-r from-amber-400 to-orange-400 text-white shadow-sm'
                                  : 'bg-gray-200 text-gray-600'
                              }`}
                            >
                              {medals[rank] || rank}
                            </span>
                            <div>
                              <p className="font-bold text-sm text-gray-800 flex items-center gap-1.5">
                                {player.student_name}
                                <Eye className="w-3.5 h-3.5 text-teal-500" />
                              </p>
                              <p className="text-[11px] text-gray-400">
                                메인 {breakdown.mainScore} · 황금 {breakdown.goldenBonus} · 빙고{' '}
                                {breakdown.bingoScore}
                              </p>
                            </div>
                          </div>

                          <div className="text-right">
                            <span className="text-xl font-black text-amber-600">
                              {breakdown.totalScore}
                            </span>
                            <span className="text-xs text-gray-400 ml-0.5 font-bold">점</span>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ───── 모달: 넘버 아일랜드 규칙 안내서 ───── */}
      {showRuleModal && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fade-in">
          <div className="bg-white rounded-[2.5rem] shadow-2xl max-w-2xl w-full p-6 sm:p-8 flex flex-col gap-5 max-h-[85vh] overflow-hidden">
            <div className="flex items-center justify-between border-b pb-3">
              <h3 className="text-xl font-black text-gray-800 flex items-center gap-2">
                <BookOpen className="w-5 h-5 text-teal-500" />
                🏝️ 넘버 아일랜드 (NUMBER ISLAND) 규칙 안내서
              </h3>
              <button
                onClick={() => setShowRuleModal(false)}
                className="p-2 hover:bg-gray-100 rounded-full"
              >
                <X className="w-5 h-5 text-gray-400" />
              </button>
            </div>

            <div className="overflow-y-auto pr-2 flex flex-col gap-4 text-xs sm:text-sm text-gray-700 leading-relaxed">
              <div>
                <h4 className="font-black text-base text-teal-700 mb-1">1. 게임 진행</h4>
                <ul className="list-disc list-inside space-y-1">
                  <li>4×4 게임판(총 16칸)에 12라운드 동안 공개되는 <strong>1~9 숫자 타일 12개</strong>를 배치합니다. (최종 4칸은 빈칸)</li>
                  <li>1~9 숫자는 최대 3회까지 중복 등장할 수 있으며, 모든 참가자에게 같은 순서로 공개됩니다.</li>
                  <li>배치 시간 제한은 없으며, 선생님이 다음 라운드로 넘어가면 미배치 학생은 해당 라운드를 건너뛰게 됩니다.</li>
                </ul>
              </div>

              <div>
                <h4 className="font-black text-base text-teal-700 mb-1">2. 점수 획득 방법 (3가지)</h4>
                <ul className="list-disc list-inside space-y-1">
                  <li>
                    <strong>① 메인 점수 (가로/세로 연속 조합):</strong> 오름차순(3-4-5)과 내림차순(8-7-6) 모두 인정하며, 대각선은 메인 점수에서 제외됩니다.
                    <br />
                    <span className="text-teal-700 font-bold">
                      → 2칸: 0점 / 3칸 연속: {MAIN_RUN_SCORES[3]}점 / 4칸 연속: {MAIN_RUN_SCORES[4]}점
                    </span>{' '}
                    (한 줄에서는 가장 긴 연속 조합 1개만 인정)
                  </li>
                  <li>
                    <strong>② 황금섬 보너스 (+2점):</strong> 황금 타일이 포함된 유효한 메인 점수 조합마다 <strong>+2점</strong>을 추가합니다.
                  </li>
                  <li>
                    <strong>③ 빙고 추가 점수:</strong> 숫자 크기/순서 무관하게 4칸을 모두 채우면 빙고 인정 (가로 4 + 세로 4 + 대각선 2 = 총 10줄).
                    <br />
                    <span className="text-indigo-700 font-bold">
                      → 0~2줄: 0점 / 3줄: 5점 / 4줄 이상: 10점 (최대 10점)
                    </span>
                  </li>
                </ul>
              </div>

              <div>
                <h4 className="font-black text-base text-teal-700 mb-1">3. 특별 이벤트 (각 최대 1회, 동시 발생 없음)</h4>
                <ul className="list-disc list-inside space-y-1">
                  <li>
                    <strong>이벤트 A. 타일 이동:</strong> 라운드 시작 시 <strong>20초</strong> 안에 이미 배치된 숫자 타일 1개를 선택해 빈칸으로 이동할 수 있습니다.
                  </li>
                  <li>
                    <strong>이벤트 B. 황금섬:</strong> 특정 라운드의 숫자 타일이 <strong>✨ 황금 타일</strong>로 지정되어 추가 점수를 노릴 수 있습니다.
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

