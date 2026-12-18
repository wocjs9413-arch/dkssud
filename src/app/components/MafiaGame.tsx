'use client';

import { useState, useEffect, useRef } from 'react';
import {
  createMafiaRoomAction,
  joinMafiaRoomAction,
  leaveMafiaRoomAction,
  startMafiaGameAction,
  submitMafiaNightAction,
  advanceMafiaPhaseAction,
  submitMafiaVoteAction,
  sendMafiaChatAction,
  resetMafiaRoomAction,
  deleteMafiaRoomAction,
  MafiaRoomPublic,
} from '@/app/mafia_actions';
import {
  MAFIA_MIN_PLAYERS,
  MAFIA_MAX_PLAYERS,
  ROLE_INFO,
  getMafiaRoleBreakdown,
} from '@/app/mafia_constants';
import { StudentUser } from '@/app/actions';
import {
  Users,
  Crown,
  LogOut,
  Plus,
  Play,
  RefreshCw,
  Send,
  BookOpen,
  X,
  AlertCircle,
  Check,
  Clock,
  Moon,
  Sun,
  Vote,
  Skull,
  Shield,
  Search,
  Trophy,
  MessageCircle,
  Trash2,
} from 'lucide-react';

interface MafiaGameProps {
  currentUser: StudentUser | null;
}

interface OpenRoomSummary {
  id: string;
  room_code: string;
  status: string;
  playerCount: number;
  hostName: string;
  created_at?: string;
}

export default function MafiaGame({ currentUser }: MafiaGameProps) {
  const [roomCodeInput, setRoomCodeInput] = useState('');
  const [nicknameInput, setNicknameInput] = useState(currentUser?.name || '');
  const [discussSeconds, setDiscussSeconds] = useState<number>(90);

  const [currentRoom, setCurrentRoom] = useState<MafiaRoomPublic | null>(null);
  const [openRooms, setOpenRooms] = useState<OpenRoomSummary[]>([]);
  const [loadingOpenRooms, setLoadingOpenRooms] = useState(false);

  const [chatInput, setChatInput] = useState('');
  const [clockOffsetMs, setClockOffsetMs] = useState<number>(0);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);

  const [showRuleModal, setShowRuleModal] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [guestId, setGuestId] = useState<string>('guest_pending');

  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const lastMutationAtRef = useRef<number>(0);
  const isAdmin = currentUser?.student_id === '10000';

  useEffect(() => {
    if (typeof window !== 'undefined') {
      let saved = localStorage.getItem('mafia_guest_id');
      if (!saved) {
        saved = `guest_${Math.floor(1000 + Math.random() * 9000)}`;
        localStorage.setItem('mafia_guest_id', saved);
      }
      setGuestId(saved);
    }
  }, []);

  useEffect(() => {
    if (currentUser?.name && !nicknameInput) {
      setNicknameInput(currentUser.name);
    }
  }, [currentUser, nicknameInput]);

  const myId = currentUser ? currentUser.student_id : guestId;

  // 열려있는 방 목록 불러오기 (Route Handler로 비차단 조회)
  const fetchOpenRooms = async () => {
    setLoadingOpenRooms(true);
    try {
      const res = await fetch('/api/game-poll?game=mafia_open', { cache: 'no-store' });
      const json = await res.json();
      if (json.success && json.rooms) {
        setOpenRooms(json.rooms);
      }
    } catch {
      // ignore transient network error
    } finally {
      setLoadingOpenRooms(false);
    }
  };

  useEffect(() => {
    if (!currentRoom) {
      fetchOpenRooms();
    }
  }, [currentRoom]);

  // 실시간 방 상태 동기화 (Route Handler + 순차 setTimeout -> 버튼 클릭 Server Action을 절대 막지 않음)
  useEffect(() => {
    if (!currentRoom?.room_code || myId === 'guest_pending') return;

    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    const roomCode = currentRoom.room_code;

    const poll = async () => {
      const reqStartedAt = Date.now();
      try {
        const res = await fetch(
          `/api/game-poll?game=mafia&code=${encodeURIComponent(roomCode)}&playerId=${encodeURIComponent(myId)}`,
          { cache: 'no-store' }
        );
        const json = await res.json();
        if (cancelled) return;
        if (json.success && json.room) {
          // 직전 버튼 조작 응답보다 오래된 폴링 결과는 덮어쓰지 않음
          if (reqStartedAt >= lastMutationAtRef.current) {
            setCurrentRoom(json.room);
            setClockOffsetMs(json.room.serverNow - Date.now());
          }
        } else if (!json.success && json.error?.includes('존재하지')) {
          setCurrentRoom(null);
        }
      } catch {
        // ignore transient polling error
      } finally {
        if (!cancelled) {
          timerId = setTimeout(poll, 1200);
        }
      }
    };

    timerId = setTimeout(poll, 1200);
    return () => {
      cancelled = true;
      if (timerId) clearTimeout(timerId);
    };
  }, [currentRoom?.room_code, myId]);

  // 단계 남은 시간 타이머
  useEffect(() => {
    if (!currentRoom?.phaseEndsAt) {
      setRemainingSeconds(0);
      return;
    }
    const update = () => {
      if (!currentRoom?.phaseEndsAt) {
        setRemainingSeconds(0);
        return;
      }
      const diff = currentRoom.phaseEndsAt - (Date.now() + clockOffsetMs);
      setRemainingSeconds(diff > 0 ? Math.ceil(diff / 1000) : 0);
    };
    update();
    const t = setInterval(update, 250);
    return () => clearInterval(t);
  }, [currentRoom?.phaseEndsAt, clockOffsetMs]);

  // 새 채팅 자동 스크롤
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [currentRoom?.chats.length]);

  const applyMutationRoom = (room: MafiaRoomPublic) => {
    lastMutationAtRef.current = Date.now();
    setCurrentRoom(room);
    setClockOffsetMs(room.serverNow - Date.now());
  };

  // 방 만들기 (생성자가 1순위 방장이 됨)
  const handleCreateRoom = async () => {
    if (myId === 'guest_pending') return;
    const nickname = nicknameInput.trim() || currentUser?.name || '';
    if (!nickname) {
      setErrorMsg('방 생성 전 사용할 닉네임(이름)을 입력해 주세요!');
      return;
    }
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await createMafiaRoomAction(myId, nickname, discussSeconds);
      if (res.success && res.room) {
        applyMutationRoom(res.room);
      } else {
        setErrorMsg(res.error || '방 생성에 실패했습니다.');
      }
    } catch {
      setErrorMsg('방 생성 요청 중 네트워크 오류가 발생했습니다.');
    } finally {
      setLoading(false);
    }
  };

  // 방 입장하기
  const handleJoinRoom = async (targetCode?: string) => {
    if (myId === 'guest_pending') return;
    const code = (targetCode ?? roomCodeInput).trim();
    if (!code) {
      setErrorMsg('방 코드 4자리를 입력해 주세요.');
      return;
    }
    const nickname = nicknameInput.trim() || currentUser?.name || '';
    if (!nickname) {
      setErrorMsg('닉네임을 입력해 주세요.');
      return;
    }

    setLoading(true);
    setErrorMsg('');
    try {
      const res = await joinMafiaRoomAction(code, myId, nickname);
      if (res.success && res.room) {
        applyMutationRoom(res.room);
      } else {
        setErrorMsg(res.error || '방 입장에 실패했습니다.');
      }
    } catch {
      setErrorMsg('방 입장 요청 중 네트워크 오류가 발생했습니다.');
    } finally {
      setLoading(false);
    }
  };

  // 방 나가기 (남은 인원 중 가장 먼저 들어온 사람이 자동으로 새 방장 승계)
  const handleLeaveRoom = async () => {
    if (!currentRoom) return;
    setLoading(true);
    try {
      await leaveMafiaRoomAction(currentRoom.id, myId);
      setCurrentRoom(null);
      setErrorMsg('');
    } catch {
      setErrorMsg('방 나가기 처리 중 오류가 발생했습니다.');
    } finally {
      setLoading(false);
    }
  };

  // 관리자 방 삭제
  const handleDeleteOpenRoom = async (roomId: string, code: string) => {
    if (!confirm(`방 코드 [ ${code} ] 마피아 방을 삭제하시겠습니까?`)) return;
    setLoading(true);
    try {
      await deleteMafiaRoomAction(roomId, myId);
      await fetchOpenRooms();
    } finally {
      setLoading(false);
    }
  };

  // 방장: 게임 시작
  const handleStartGame = async () => {
    if (!currentRoom) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await startMafiaGameAction(currentRoom.id, myId, discussSeconds);
      if (res.success && res.room) {
        applyMutationRoom(res.room);
      } else {
        setErrorMsg(res.error || '게임 시작 실패');
      }
    } catch {
      setErrorMsg('게임 시작 요청 중 오류가 발생했습니다.');
    } finally {
      setLoading(false);
    }
  };

  // 밤 행동 선택
  const handleNightAction = async (targetStudentId: string) => {
    if (!currentRoom) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await submitMafiaNightAction(currentRoom.id, myId, targetStudentId);
      if (res.success && res.room) {
        applyMutationRoom(res.room);
      } else {
        setErrorMsg(res.error || '행동 선택 실패');
      }
    } catch {
      setErrorMsg('밤 행동 처리 중 오류가 발생했습니다.');
    } finally {
      setLoading(false);
    }
  };

  // 방장: 단계 넘기기
  const handleAdvancePhase = async () => {
    if (!currentRoom) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await advanceMafiaPhaseAction(currentRoom.id, myId);
      if (res.success && res.room) {
        applyMutationRoom(res.room);
      } else {
        setErrorMsg(res.error || '단계 진행 실패');
      }
    } catch {
      setErrorMsg('단계 전환 중 오류가 발생했습니다.');
    } finally {
      setLoading(false);
    }
  };

  // 낮 투표
  const handleVote = async (targetId: string | 'SKIP') => {
    if (!currentRoom) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await submitMafiaVoteAction(currentRoom.id, myId, targetId);
      if (res.success && res.room) {
        applyMutationRoom(res.room);
      } else {
        setErrorMsg(res.error || '투표 실패');
      }
    } catch {
      setErrorMsg('투표 요청 중 오류가 발생했습니다.');
    } finally {
      setLoading(false);
    }
  };

  // 채팅 전송
  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentRoom || !chatInput.trim()) return;
    const text = chatInput;
    setChatInput('');
    try {
      const res = await sendMafiaChatAction(currentRoom.id, myId, text);
      if (res.success && res.room) {
        applyMutationRoom(res.room);
      } else if (res.error) {
        setErrorMsg(res.error);
      }
    } catch {
      setErrorMsg('채팅 전송 중 오류가 발생했습니다.');
    }
  };

  // 방장: 대기실로 리셋
  const handleResetToWaiting = async () => {
    if (!currentRoom) return;
    setLoading(true);
    try {
      const res = await resetMafiaRoomAction(currentRoom.id, myId);
      if (res.success && res.room) {
        applyMutationRoom(res.room);
      } else {
        setErrorMsg(res.error || '리셋 실패');
      }
    } catch {
      setErrorMsg('대기실 복귀 중 오류가 발생했습니다.');
    } finally {
      setLoading(false);
    }
  };

  const me = currentRoom?.players.find((p) => p.student_id === myId) ?? null;
  const isHost = currentRoom !== null && currentRoom.hostStudentId === myId;
  const hostPlayer = currentRoom?.players.find((p) => p.isHost) ?? null;

  return (
    <div className="w-full max-w-4xl mx-auto flex flex-col gap-6 animate-fade-in py-4">
      {/* ── 상단 배너 ── */}
      <div className="bg-gradient-to-r from-slate-800 via-indigo-900 to-rose-900 rounded-[2.5rem] p-7 sm:p-8 text-white shadow-xl flex flex-col sm:flex-row items-center justify-between gap-5 relative overflow-hidden">
        <div className="absolute -top-12 -right-12 w-48 h-48 bg-rose-500/20 rounded-full blur-2xl pointer-events-none" />
        <div className="flex items-center gap-4 z-10">
          <div className="w-16 h-16 bg-white/15 backdrop-blur-md rounded-2xl flex items-center justify-center text-3xl shadow-inner border border-white/25">
            🕵️
          </div>
          <div>
            <div className="flex items-center gap-2 mb-1 flex-wrap">
              <span className="px-3 py-0.5 bg-white/15 backdrop-blur-md rounded-full text-xs font-bold border border-white/25">
                ☕ 쉬는시간 미니게임
              </span>
              <span className="px-2.5 py-0.5 bg-rose-500/80 text-white rounded-full text-xs font-bold">
                최소 {MAFIA_MIN_PLAYERS}명 ~ {MAFIA_MAX_PLAYERS}명
              </span>
            </div>
            <h2 className="text-3xl font-black tracking-tight">마피아 게임 (MAFIA) 🌙</h2>
            <p className="text-sm text-indigo-100 mt-1 font-medium">
              누구나 방을 만들고, 방장이 나가면 가장 먼저 들어온 친구가 자동으로 방장이 됩니다!
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 z-10">
          <button
            onClick={() => setShowRuleModal(true)}
            className="flex items-center gap-1.5 px-4 py-2 bg-white/15 hover:bg-white/25 backdrop-blur-md rounded-full text-sm font-bold transition-all border border-white/25"
          >
            <BookOpen className="w-4 h-4" /> 게임 규칙
          </button>
          {currentRoom && (
            <button
              onClick={handleLeaveRoom}
              disabled={loading}
              className="flex items-center gap-1.5 px-4 py-2 bg-rose-600/80 hover:bg-rose-600 rounded-full text-sm font-bold transition-all border border-rose-400/50"
            >
              <LogOut className="w-4 h-4" /> 방 나가기
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="bg-red-50 border border-red-200 text-red-600 p-4 rounded-2xl text-center text-sm font-bold animate-fade-in flex items-center justify-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" /> {errorMsg}
        </div>
      )}

      {/* ───── 1. 방 접속 전 로비 ───── */}
      {!currentRoom && (
        <div className="flex flex-col gap-6">
          {/* 공통 닉네임 입력 바 */}
          <div className="bg-white rounded-[2rem] p-6 shadow-[0_10px_30px_rgba(181,200,255,0.2)] border border-white flex flex-col sm:flex-row items-center gap-4">
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-2xl">🙋</span>
              <span className="font-black text-gray-800">내 닉네임 설정:</span>
            </div>
            <input
              type="text"
              maxLength={12}
              placeholder="사용할 이름 또는 닉네임을 입력하세요"
              value={nicknameInput}
              onChange={(e) => setNicknameInput(e.target.value)}
              className="flex-1 w-full px-5 py-3 bg-[#F8FBFE] border border-gray-200 rounded-2xl font-bold text-gray-800 focus:outline-none focus:border-indigo-400"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* 방 코드로 참가 */}
            <div className="bg-white rounded-[2.5rem] p-8 shadow-[0_10px_30px_rgba(181,200,255,0.2)] border border-white flex flex-col justify-between gap-6">
              <div>
                <div className="w-12 h-12 bg-indigo-50 text-indigo-600 rounded-2xl flex items-center justify-center text-2xl mb-4 font-bold">
                  🔑
                </div>
                <h3 className="text-2xl font-black text-[#2D3748] mb-2">방 코드로 입장하기</h3>
                <p className="text-sm text-[#8E9BAE] font-medium mb-6">
                  친구가 만든 방 코드 4자리를 입력하고 들어가세요!
                </p>

                <div className="flex flex-col gap-4">
                  <input
                    type="text"
                    maxLength={4}
                    placeholder="방 코드 4자리 (예: 1234)"
                    value={roomCodeInput}
                    onChange={(e) => setRoomCodeInput(e.target.value)}
                    className="w-full px-5 py-3.5 text-center text-xl font-black tracking-widest bg-[#F8FBFE] border border-gray-200 rounded-2xl focus:outline-none focus:border-indigo-400 text-gray-800"
                  />
                  <button
                    type="button"
                    onClick={() => handleJoinRoom()}
                    disabled={loading || !roomCodeInput.trim()}
                    className="w-full py-4 bg-gradient-to-r from-indigo-600 to-purple-600 text-white font-black text-lg rounded-full shadow-lg hover:scale-[1.02] transition-all disabled:opacity-50"
                  >
                    {loading ? '입장 중...' : '마피아 방 참가하기 🚀'}
                  </button>
                </div>
              </div>
            </div>

            {/* 새 방 만들기 (누구나 방장이 될 수 있음) */}
            <div className="bg-gradient-to-br from-rose-500/10 to-indigo-500/10 rounded-[2.5rem] p-8 shadow-[0_10px_30px_rgba(181,200,255,0.2)] border border-rose-200/60 flex flex-col justify-between gap-6">
              <div>
                <div className="w-12 h-12 bg-rose-100 text-rose-700 rounded-2xl flex items-center justify-center text-2xl mb-4 font-bold">
                  👑
                </div>
                <h3 className="text-2xl font-black text-[#2D3748] mb-2">새 마피아 방 만들기</h3>
                <p className="text-sm text-gray-600 font-medium mb-4">
                  방을 만들면 자동으로 <strong>1번 입장(방장)</strong>이 됩니다. 방장이 나가면 남아있는 사람 중 가장 먼저 들어온 사람이 방장이 됩니다!
                </p>

                <div className="bg-white/80 rounded-2xl p-4 border border-rose-100 flex flex-col gap-2">
                  <span className="text-xs font-black text-gray-700">낮 토론 시간 설정</span>
                  <div className="grid grid-cols-4 gap-1.5">
                    {[
                      { label: '60초', val: 60 },
                      { label: '90초', val: 90 },
                      { label: '120초', val: 120 },
                      { label: '무제한', val: 0 },
                    ].map((opt) => (
                      <button
                        key={opt.val}
                        type="button"
                        onClick={() => setDiscussSeconds(opt.val)}
                        className={`py-2 rounded-xl text-xs font-bold border transition-all ${
                          discussSeconds === opt.val
                            ? 'bg-rose-600 text-white border-transparent shadow-sm'
                            : 'bg-white text-gray-600 border-gray-200'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={handleCreateRoom}
                disabled={loading}
                className="w-full py-4 bg-gradient-to-r from-rose-600 to-indigo-700 text-white font-black text-lg rounded-full shadow-lg hover:scale-[1.02] transition-all disabled:opacity-50 flex items-center justify-center gap-2"
              >
                <Plus className="w-5 h-5" />
                {loading ? '생성 중...' : '새 방 만들고 방장 되기 ✨'}
              </button>
            </div>
          </div>

          {/* 열려있는 마피아 방 목록 */}
          <div className="bg-white rounded-[2.5rem] p-6 sm:p-8 shadow-[0_10px_30px_rgba(181,200,255,0.2)] border border-white flex flex-col gap-4">
            <div className="flex items-center justify-between border-b pb-3 border-gray-100">
              <h3 className="text-lg font-black text-gray-800 flex items-center gap-2">
                <Users className="w-5 h-5 text-indigo-600" />
                현재 열려있는 쉬는시간 마피아 방
              </h3>
              <button
                onClick={fetchOpenRooms}
                className="p-2 text-gray-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-full transition-colors"
                title="새로고침"
              >
                <RefreshCw className={`w-4 h-4 ${loadingOpenRooms ? 'animate-spin' : ''}`} />
              </button>
            </div>

            {loadingOpenRooms ? (
              <p className="text-xs text-gray-400 text-center py-6">방 목록을 불러오는 중...</p>
            ) : openRooms.length === 0 ? (
              <p className="text-xs text-gray-400 text-center py-6">
                현재 열려있는 방이 없습니다. 위에서 새 방을 만들어 보세요!
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {openRooms.map((r) => (
                  <div
                    key={r.id}
                    className="flex items-center justify-between p-4 bg-[#F8FBFE] rounded-2xl border border-gray-100 hover:border-indigo-200 transition-all"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-11 h-11 bg-indigo-100 text-indigo-800 rounded-xl font-black flex items-center justify-center text-sm">
                        {r.room_code}
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-black text-sm text-gray-800">
                            👑 방장: {r.hostName}
                          </span>
                          {r.status === 'waiting' ? (
                            <span className="px-2 py-0.5 bg-green-100 text-green-700 rounded-full text-[10px] font-bold">
                              대기 중
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 bg-rose-100 text-rose-700 rounded-full text-[10px] font-bold">
                              진행 중
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-gray-400 mt-0.5">
                          인원: {r.playerCount} / {MAFIA_MAX_PLAYERS}명
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {r.status === 'waiting' && (
                        <button
                          onClick={() => handleJoinRoom(r.room_code)}
                          disabled={loading}
                          className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-sm transition-transform hover:scale-105"
                        >
                          바로 입장
                        </button>
                      )}
                      {isAdmin && (
                        <button
                          onClick={() => handleDeleteOpenRoom(r.id, r.room_code)}
                          className="p-1.5 text-gray-300 hover:text-red-500 hover:bg-red-50 rounded-xl"
                          title="방 삭제 (관리자)"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ───── 2. 방 접속 후 (대기실 / 게임 진행 화면) ───── */}
      {currentRoom && (
        <div className="flex flex-col gap-6">
          {/* 상단 방 정보 + 방장 컨트롤 */}
          <div className="bg-white rounded-[2.5rem] p-6 shadow-[0_10px_30px_rgba(181,200,255,0.2)] border border-white flex flex-col md:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="w-14 h-14 bg-indigo-100 text-indigo-800 rounded-2xl flex items-center justify-center font-black text-2xl shadow-inner">
                {currentRoom.room_code}
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-2.5 py-0.5 bg-amber-100 text-amber-900 rounded-full text-xs font-black flex items-center gap-1">
                    <Crown className="w-3.5 h-3.5 text-amber-600" />
                    방장: {hostPlayer?.student_name || '없음'} {isHost && '(나)'}
                  </span>
                  <span className="px-2.5 py-0.5 bg-indigo-50 text-indigo-700 rounded-full text-xs font-bold">
                    {currentRoom.phase === 'waiting' && '🟢 대기실'}
                    {currentRoom.phase === 'night' && `🌙 ${currentRoom.round}일차 밤`}
                    {currentRoom.phase === 'day_discuss' && `☀️ ${currentRoom.round}일차 낮 토론`}
                    {currentRoom.phase === 'day_vote' && `🗳️ ${currentRoom.round}일차 투표`}
                    {currentRoom.phase === 'ended' && '🏆 게임 종료'}
                  </span>
                  {currentRoom.phaseEndsAt && (
                    <span className="px-2.5 py-0.5 bg-rose-100 text-rose-700 rounded-full text-xs font-black flex items-center gap-1">
                      <Clock className="w-3 h-3" /> {remainingSeconds}초
                    </span>
                  )}
                </div>
                <p className="text-xs text-gray-500 font-semibold mt-1">
                  참가자 {currentRoom.players.length}명 · 생존{' '}
                  {currentRoom.players.filter((p) => p.isAlive).length}명
                </p>
              </div>
            </div>

            {/* 방장 전용 버튼 */}
            {isHost && (
              <div className="flex items-center gap-2 flex-wrap justify-center">
                {currentRoom.phase === 'waiting' && (
                  <button
                    onClick={handleStartGame}
                    disabled={loading || currentRoom.players.length < MAFIA_MIN_PLAYERS}
                    className="px-6 py-3 bg-gradient-to-r from-emerald-500 to-teal-600 text-white font-black rounded-full shadow-md hover:scale-105 transition-all disabled:opacity-40 text-sm flex items-center gap-2"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    게임 시작 ({currentRoom.players.length}/{MAFIA_MIN_PLAYERS}명+)
                  </button>
                )}

                {currentRoom.phase === 'night' && (
                  <button
                    onClick={handleAdvancePhase}
                    disabled={loading}
                    className="px-5 py-2.5 bg-amber-500 hover:bg-amber-600 text-white font-black rounded-full shadow-md text-xs sm:text-sm flex items-center gap-1.5"
                  >
                    <Sun className="w-4 h-4" /> 밤 마감하고 아침 밝히기
                  </button>
                )}

                {currentRoom.phase === 'day_discuss' && (
                  <button
                    onClick={handleAdvancePhase}
                    disabled={loading}
                    className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-black rounded-full shadow-md text-xs sm:text-sm flex items-center gap-1.5"
                  >
                    <Vote className="w-4 h-4" /> 토론 마치고 투표 시작하기
                  </button>
                )}

                {currentRoom.phase === 'day_vote' && (
                  <button
                    onClick={handleAdvancePhase}
                    disabled={loading}
                    className="px-5 py-2.5 bg-rose-600 hover:bg-rose-700 text-white font-black rounded-full shadow-md text-xs sm:text-sm flex items-center gap-1.5"
                  >
                    <Check className="w-4 h-4" /> 투표 즉시 마감하기
                  </button>
                )}

                {currentRoom.phase === 'ended' && (
                  <button
                    onClick={handleResetToWaiting}
                    disabled={loading}
                    className="px-6 py-3 bg-gradient-to-r from-indigo-600 to-purple-600 text-white font-black rounded-full shadow-md hover:scale-105 transition-all text-sm flex items-center gap-1.5"
                  >
                    <RefreshCw className="w-4 h-4" /> 대기실로 돌아가기 (한 판 더!)
                  </button>
                )}
              </div>
            )}
          </div>

          {/* 사회자 공지 전광판 */}
          <div
            className={`rounded-[2rem] p-5 sm:p-6 text-white shadow-lg flex flex-col sm:flex-row items-center justify-between gap-4 border ${
              currentRoom.phase === 'night'
                ? 'bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 border-indigo-800'
                : currentRoom.phase === 'ended'
                ? 'bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500 border-amber-300'
                : 'bg-gradient-to-r from-sky-600 via-indigo-600 to-purple-600 border-indigo-400'
            }`}
          >
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 bg-white/15 rounded-2xl flex items-center justify-center text-2xl shrink-0">
                {currentRoom.phase === 'night' ? (
                  <Moon className="w-6 h-6 text-amber-300" />
                ) : currentRoom.phase === 'ended' ? (
                  <Trophy className="w-6 h-6 text-yellow-200" />
                ) : (
                  <Sun className="w-6 h-6 text-yellow-200" />
                )}
              </div>
              <p className="text-sm sm:text-base font-bold leading-snug">
                {currentRoom.lastAnnouncement}
              </p>
            </div>
          </div>

          {/* 내 비밀 직업 카드 (게임 시작 후 표시) */}
          {me && currentRoom.phase !== 'waiting' && currentRoom.myRole && (
            <div className="bg-white rounded-[2rem] p-5 sm:p-6 shadow-md border-2 border-indigo-100 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <div className="w-14 h-14 bg-indigo-50 rounded-2xl flex items-center justify-center text-3xl border border-indigo-100">
                  {ROLE_INFO[currentRoom.myRole].emoji}
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-bold text-gray-400">나의 역할</span>
                    <span
                      className={`px-3 py-0.5 rounded-full text-xs font-black border ${
                        ROLE_INFO[currentRoom.myRole].badgeClass
                      }`}
                    >
                      {ROLE_INFO[currentRoom.myRole].label} ({ROLE_INFO[currentRoom.myRole].team})
                    </span>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-xs font-black ${
                        me.isAlive
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-gray-200 text-gray-600'
                      }`}
                    >
                      {me.isAlive ? '❤️ 생존 중' : '💀 사망 (관전)'}
                    </span>
                  </div>
                  <p className="text-xs text-gray-600 mt-1 font-medium">
                    {ROLE_INFO[currentRoom.myRole].description}
                  </p>
                </div>
              </div>

              {/* 경찰 조사 기록 */}
              {currentRoom.myRole === 'police' && currentRoom.myPoliceFindings.length > 0 && (
                <div className="bg-blue-50 border border-blue-200 rounded-2xl p-3 text-xs flex flex-col gap-1 w-full sm:w-auto">
                  <span className="font-black text-blue-900 flex items-center gap-1">
                    <Search className="w-3.5 h-3.5" /> 내 경찰 조사 기록
                  </span>
                  {currentRoom.myPoliceFindings.map((f, idx) => (
                    <div key={idx} className="font-bold text-blue-800">
                      {f.round}일차 [{f.targetName}]:{' '}
                      <span className={f.isMafia ? 'text-rose-600 font-black' : 'text-emerald-700'}>
                        {f.isMafia ? '⭕ 마피아입니다!' : '❌ 마피아가 아닙니다.'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 참가자 그리드 (대기실 순서 & 밤/낮/투표 타겟 선택 공용) */}
          <div className="bg-white rounded-[2.5rem] p-6 sm:p-8 shadow-[0_10px_30px_rgba(181,200,255,0.2)] border border-white flex flex-col gap-4">
            <div className="flex items-center justify-between flex-wrap gap-2 border-b pb-3 border-gray-100">
              <h3 className="text-lg font-black text-gray-800 flex items-center gap-2">
                <Users className="w-5 h-5 text-indigo-500" />
                참가자 목록 ({currentRoom.players.length}명)
              </h3>

              {currentRoom.phase === 'waiting' && (
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs text-amber-700 font-bold bg-amber-50 px-3 py-1 rounded-full">
                    👑 입장 순서대로 가장 먼저 남은 사람이 방장을 맡습니다
                  </span>
                  {(() => {
                    const targetCount = Math.max(MAFIA_MIN_PLAYERS, currentRoom.players.length);
                    const b = getMafiaRoleBreakdown(targetCount);
                    return (
                      <span className="text-xs text-indigo-700 font-bold bg-indigo-50 px-3 py-1 rounded-full">
                        {targetCount}명 기준 직업: 🔫마피아 {b.mafia} · 🕵️경찰 {b.police} · 💉의사 {b.doctor} · 🧑‍🌾시민 {b.citizen}
                      </span>
                    );
                  })()}
                </div>
              )}

              {currentRoom.phase === 'day_vote' && me?.isAlive && (
                <button
                  onClick={() => handleVote('SKIP')}
                  disabled={loading}
                  className={`px-4 py-1.5 rounded-full text-xs font-black border transition-all ${
                    currentRoom.myVoteTarget === 'SKIP'
                      ? 'bg-slate-700 text-white border-transparent'
                      : 'bg-gray-100 hover:bg-gray-200 text-gray-700 border-gray-200'
                  }`}
                >
                  {currentRoom.myVoteTarget === 'SKIP' ? '✓ 기권 선택됨' : '투표 기권하기'}
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
              {currentRoom.players.map((p, idx) => {
                const isMe = p.student_id === myId;
                const roleMeta = p.role ? ROLE_INFO[p.role] : null;
                const canNightTarget =
                  currentRoom.phase === 'night' &&
                  me?.isAlive &&
                  p.isAlive &&
                  (currentRoom.myRole === 'mafia' ||
                    currentRoom.myRole === 'doctor' ||
                    (currentRoom.myRole === 'police' && !me.nightActed && !isMe));

                const isMyNightChoice =
                  currentRoom.phase === 'night' && currentRoom.myNightTarget === p.student_id;

                const canVoteTarget =
                  currentRoom.phase === 'day_vote' && me?.isAlive && p.isAlive;
                const isMyVoteChoice =
                  currentRoom.phase === 'day_vote' && currentRoom.myVoteTarget === p.student_id;

                return (
                  <div
                    key={p.student_id}
                    className={`p-4 rounded-2xl border-2 transition-all flex flex-col justify-between gap-3 ${
                      !p.isAlive
                        ? 'bg-gray-100 border-gray-200 opacity-65'
                        : isMyNightChoice || isMyVoteChoice
                        ? 'bg-rose-50 border-rose-400 ring-2 ring-rose-200'
                        : isMe
                        ? 'bg-indigo-50/70 border-indigo-300'
                        : 'bg-[#F8FBFE] border-gray-100'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <span className="w-7 h-7 rounded-full bg-white border border-gray-200 text-xs font-black text-gray-500 flex items-center justify-center">
                          {p.isAlive ? idx + 1 : <Skull className="w-4 h-4 text-gray-400" />}
                        </span>
                        <div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-black text-sm text-gray-800">
                              {p.student_name}
                            </span>
                            {isMe && (
                              <span className="px-1.5 py-0.5 bg-indigo-600 text-white rounded text-[10px] font-black">
                                나
                              </span>
                            )}
                            {p.isHost && (
                              <span className="px-1.5 py-0.5 bg-amber-400 text-amber-950 rounded text-[10px] font-black flex items-center gap-0.5">
                                <Crown className="w-2.5 h-2.5" /> 방장
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-gray-400">
                            {currentRoom.phase === 'waiting'
                              ? `입장 순서 #${p.joinOrder}`
                              : p.isAlive
                              ? '생존'
                              : '사망'}
                          </p>
                        </div>
                      </div>

                      {/* 역할 배지 (게임 중에는 본인/동료마피아/종료 시 공개) */}
                      {roleMeta && (
                        <span
                          className={`px-2.5 py-1 rounded-xl text-[11px] font-black border ${roleMeta.badgeClass}`}
                        >
                          {roleMeta.emoji} {roleMeta.label}
                        </span>
                      )}
                    </div>

                    {/* 밤 행동 버튼 / 투표 버튼 / 상태 배지 */}
                    {canNightTarget && (
                      <button
                        type="button"
                        onClick={() => handleNightAction(p.student_id)}
                        disabled={loading}
                        className={`w-full py-2 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-1 ${
                          isMyNightChoice
                            ? 'bg-rose-600 text-white shadow'
                            : currentRoom.myRole === 'mafia'
                            ? 'bg-rose-100 hover:bg-rose-200 text-rose-800'
                            : currentRoom.myRole === 'police'
                            ? 'bg-blue-100 hover:bg-blue-200 text-blue-800'
                            : 'bg-emerald-100 hover:bg-emerald-200 text-emerald-800'
                        }`}
                      >
                        {currentRoom.myRole === 'mafia' && (
                          <>
                            <Skull className="w-3.5 h-3.5" />
                            {isMyNightChoice ? '습격 대상 선택됨' : '습격 지목하기'}
                          </>
                        )}
                        {currentRoom.myRole === 'police' && (
                          <>
                            <Search className="w-3.5 h-3.5" /> 조사하기
                          </>
                        )}
                        {currentRoom.myRole === 'doctor' && (
                          <>
                            <Shield className="w-3.5 h-3.5" />
                            {isMyNightChoice ? '치료 대상 선택됨' : '치료하기'}
                          </>
                        )}
                      </button>
                    )}

                    {canVoteTarget && (
                      <button
                        type="button"
                        onClick={() => handleVote(p.student_id)}
                        disabled={loading}
                        className={`w-full py-2 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-1 ${
                          isMyVoteChoice
                            ? 'bg-rose-600 text-white shadow'
                            : 'bg-indigo-100 hover:bg-indigo-200 text-indigo-800'
                        }`}
                      >
                        <Vote className="w-3.5 h-3.5" />
                        {isMyVoteChoice ? '✓ 투표 선택됨' : '마피아로 투표하기'}
                      </button>
                    )}

                    {currentRoom.phase === 'day_vote' && !canVoteTarget && p.isAlive && (
                      <div className="text-[11px] font-bold text-right">
                        {p.hasVoted ? (
                          <span className="text-emerald-600">✅ 투표 완료</span>
                        ) : (
                          <span className="text-amber-600">⏳ 투표 고민 중</span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* 실시간 채팅 & 로그 창 */}
          <div className="bg-white rounded-[2.5rem] p-6 shadow-[0_10px_30px_rgba(181,200,255,0.2)] border border-white flex flex-col gap-3">
            <div className="flex items-center justify-between border-b pb-2.5 border-gray-100">
              <h4 className="text-base font-black text-gray-800 flex items-center gap-2">
                <MessageCircle className="w-4 h-4 text-indigo-500" />
                실시간 대화 & 게임 기록
              </h4>
              <span className="text-[11px] text-gray-400 font-semibold">
                {currentRoom.phase === 'night' && me?.role === 'mafia' && me.isAlive
                  ? '🔫 밤 마피아 비밀 채팅 모드'
                  : !me?.isAlive && currentRoom.phase !== 'waiting' && currentRoom.phase !== 'ended'
                  ? '👻 유령 관전 채팅 모드'
                  : '💬 전체 공개 채팅'}
              </span>
            </div>

            <div className="h-52 overflow-y-auto bg-[#F8FBFE] rounded-2xl p-4 flex flex-col gap-2 border border-gray-100">
              {currentRoom.chats.map((msg) => (
                <div
                  key={msg.id}
                  className={`text-xs sm:text-sm leading-relaxed ${
                    msg.channel === 'system'
                      ? 'text-indigo-700 font-bold bg-indigo-50/80 px-3 py-1.5 rounded-xl'
                      : msg.channel === 'mafia'
                      ? 'text-rose-700 font-semibold bg-rose-50 px-3 py-1.5 rounded-xl'
                      : msg.channel === 'ghost'
                      ? 'text-gray-500 italic bg-gray-100 px-3 py-1.5 rounded-xl'
                      : 'text-gray-700'
                  }`}
                >
                  {msg.channel !== 'system' && (
                    <span className="font-black mr-1.5">
                      {msg.channel === 'mafia' ? '🔫 [마피아] ' : msg.channel === 'ghost' ? '👻 ' : ''}
                      {msg.senderName}:
                    </span>
                  )}
                  <span>{msg.text}</span>
                </div>
              ))}
              <div ref={chatEndRef} />
            </div>

            <form onSubmit={handleSendChat} className="flex items-center gap-2">
              <input
                type="text"
                placeholder={
                  currentRoom.phase === 'night' && me?.isAlive && me?.role !== 'mafia'
                    ? '밤에는 마피아만 비밀 채팅을 할 수 있습니다...'
                    : '대화 내용을 입력하세요...'
                }
                disabled={currentRoom.phase === 'night' && me?.isAlive && me?.role !== 'mafia'}
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                className="flex-1 px-4 py-3 bg-[#F8FBFE] border border-gray-200 rounded-2xl text-sm font-medium focus:outline-none focus:border-indigo-400 disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={
                  !chatInput.trim() ||
                  (currentRoom.phase === 'night' && me?.isAlive && me?.role !== 'mafia')
                }
                className="px-5 py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-2xl flex items-center gap-1.5 text-sm disabled:opacity-40"
              >
                <Send className="w-4 h-4" /> 전송
              </button>
            </form>
          </div>
        </div>
      )}

      {/* ───── 마피아 게임 규칙 모달 ───── */}
      {showRuleModal && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fade-in">
          <div className="bg-white rounded-[2.5rem] shadow-2xl max-w-xl w-full p-6 sm:p-8 flex flex-col gap-4 max-h-[85vh] overflow-hidden">
            <div className="flex items-center justify-between border-b pb-3">
              <h3 className="text-xl font-black text-gray-800 flex items-center gap-2">
                <BookOpen className="w-5 h-5 text-indigo-600" />
                🕵️ 쉬는시간 마피아 게임 규칙
              </h3>
              <button
                onClick={() => setShowRuleModal(false)}
                className="p-2 hover:bg-gray-100 rounded-full"
              >
                <X className="w-5 h-5 text-gray-400" />
              </button>
            </div>

            <div className="overflow-y-auto pr-1 flex flex-col gap-4 text-xs sm:text-sm text-gray-700 leading-relaxed">
              <div>
                <h4 className="font-black text-base text-indigo-700 mb-1">1. 방장 규칙</h4>
                <p>
                  방에서 <strong>가장 먼저 들어온 사람</strong>이 자동으로 <strong>👑 방장</strong>이 됩니다. 기존 방장이 방을 나가면 남아있는 인원 중 가장 먼저 들어왔던 사람이 자동으로 새 방장이 됩니다!
                </p>
              </div>
              <div>
                <h4 className="font-black text-base text-indigo-700 mb-1">2. 직업 소개</h4>
                <ul className="list-disc list-inside space-y-1">
                  <li><strong>🔫 마피아:</strong> 밤마다 시민 1명을 습격합니다. 동료 마피아끼리는 서로 정체를 알고 비밀 채팅이 가능합니다.</li>
                  <li><strong>🕵️ 경찰:</strong> 밤마다 1명을 조사해 마피아 여부를 확인합니다.</li>
                  <li><strong>💉 의사:</strong> 밤마다 1명(자기 자신 포함)을 치료해 마피아의 습격으로부터 살립니다.</li>
                  <li><strong>🧑‍🌾 시민:</strong> 낮 토론과 투표로 마피아를 찾아내 처형합니다.</li>
                </ul>
              </div>
              <div>
                <h4 className="font-black text-base text-indigo-700 mb-1">3. 인원별 직업 비율 (마피아·경찰·의사 최소 1명)</h4>
                <ul className="list-disc list-inside space-y-1">
                  <li><strong>3~5명:</strong> 마피아 1 · 경찰 1 · 의사 1 · 시민 0~2</li>
                  <li><strong>6~10명:</strong> 마피아 2 · 경찰 1 · 의사 1 · 시민 2~6</li>
                  <li><strong>11~16명:</strong> 마피아 3 · 경찰 1 · 의사 1 · 시민 6~11</li>
                </ul>
              </div>
              <div>
                <h4 className="font-black text-base text-indigo-700 mb-1">4. 승리 조건</h4>
                <ul className="list-disc list-inside space-y-1">
                  <li><strong>시민 팀 승리:</strong> 모든 마피아를 투표로 처형하면 승리!</li>
                  <li><strong>마피아 팀 승리:</strong> 살아있는 마피아 수가 시민 팀 수와 같거나 많아지면 승리!</li>
                </ul>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
