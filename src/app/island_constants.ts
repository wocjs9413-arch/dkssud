export const ISLAND_CREATOR_TAG = 'island_10000';
export const ISLAND_MAX_PLAYERS = 25;
export const ISLAND_TOTAL_ROUNDS = 12;
export const ISLAND_TILE_MOVE_DURATION_MS = 20_000;

export interface IslandTile {
  value: number; // 1 ~ 9
  isGolden: boolean;
  round: number; // 배치된 라운드 (1 ~ 12)
}

export type IslandEventMode = 'random' | 'guaranteed';

export interface IslandLineRun {
  direction: '가로' | '세로';
  lineIndex: number; // 1 ~ 4
  length: 3 | 4;
  values: number[];
  indices: number[];
  baseScore: number; // 3칸=3점, 4칸=7점
  hasGolden: boolean;
  goldenBonus: number; // 황금 타일 포함 시 +2점
}

export interface IslandScoreBreakdown {
  mainScore: number;
  goldenBonus: number;
  bingoScore: number;
  totalScore: number;
  runs: IslandLineRun[];
  bingoCount: number;
  completedBingoLines: { label: string; indices: number[] }[];
}

export const BINGO_LINES: { label: string; indices: number[] }[] = [
  { label: '가로 1줄', indices: [0, 1, 2, 3] },
  { label: '가로 2줄', indices: [4, 5, 6, 7] },
  { label: '가로 3줄', indices: [8, 9, 10, 11] },
  { label: '가로 4줄', indices: [12, 13, 14, 15] },
  { label: '세로 1줄', indices: [0, 4, 8, 12] },
  { label: '세로 2줄', indices: [1, 5, 9, 13] },
  { label: '세로 3줄', indices: [2, 6, 10, 14] },
  { label: '세로 4줄', indices: [3, 7, 11, 15] },
  { label: '대각선 ↘', indices: [0, 5, 10, 15] },
  { label: '대각선 ↙', indices: [3, 6, 9, 12] },
];

export const MAIN_RUN_SCORES: Record<number, number> = {
  1: 0,
  2: 0,
  3: 3,
  4: 7,
};

export function getBingoScore(bingoCount: number): number {
  if (bingoCount >= 4) return 10;
  if (bingoCount === 3) return 5;
  return 0;
}

/**
 * 1~9 숫자 중 최대 3회까지만 중복 허용하여 총 12개의 무작위 숫자 시퀀스를 생성합니다.
 */
export function generateIslandSequence(): number[] {
  const counts: Record<number, number> = {};
  for (let n = 1; n <= 9; n++) counts[n] = 0;

  const result: number[] = [];
  while (result.length < 12) {
    const candidate = Math.floor(Math.random() * 9) + 1;
    if (counts[candidate] < 3) {
      counts[candidate]++;
      result.push(candidate);
    }
  }

  // Fisher-Yates 셔플
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }

  return result;
}

/**
 * 4x4 라인(4칸)에서 오름차순(+1) 또는 내림차순(-1)으로 가장 긴 연속 조합(3칸 또는 4칸)을 추출합니다.
 * 4칸짜리 줄에서는 길이 3 이상인 연속 조합이 최대 1개만 존재하므로 중복 계산을 원천 방지합니다.
 */
function findLongestConsecutiveRunInLine(
  board: (IslandTile | null)[],
  indices: number[],
  direction: '가로' | '세로',
  lineIndex: number
): IslandLineRun | null {
  for (const step of [1, -1] as const) {
    let start = 0;
    while (start < indices.length) {
      const startTile = board[indices[start]];
      if (!startTile) {
        start++;
        continue;
      }

      let end = start;
      while (end + 1 < indices.length) {
        const currTile = board[indices[end]];
        const nextTile = board[indices[end + 1]];
        if (!currTile || !nextTile) break;
        if (nextTile.value - currTile.value === step) {
          end++;
        } else {
          break;
        }
      }

      const len = end - start + 1;
      if (len >= 3) {
        const runIndices = indices.slice(start, end + 1);
        const runTiles = runIndices.map((idx) => board[idx]!);
        const hasGolden = runTiles.some((t) => t.isGolden);
        return {
          direction,
          lineIndex,
          length: len as 3 | 4,
          values: runTiles.map((t) => t.value),
          indices: runIndices,
          baseScore: MAIN_RUN_SCORES[len] || 0,
          hasGolden,
          goldenBonus: hasGolden ? 2 : 0,
        };
      }

      start = end + 1;
    }
  }

  return null;
}

/**
 * 4×4 넘버 아일랜드 게임판 점수 계산:
 * 1) 메인 점수: 가로/세로 3칸 연속(3점), 4칸 연속(7점), 줄당 최장 조합 1개만 인정
 * 2) 황금섬 보너스: 황금 타일이 포함된 유효 메인 점수 조합마다 +2점
 * 3) 빙고 점수: 가로4 + 세로4 + 대각선2 = 10줄 중 완성된 줄이 3줄(5점), 4줄 이상(10점)
 */
export function evaluateIslandBoard(board: (IslandTile | null)[]): IslandScoreBreakdown {
  const runs: IslandLineRun[] = [];

  // 가로 4줄
  for (let r = 0; r < 4; r++) {
    const rowIndices = [r * 4, r * 4 + 1, r * 4 + 2, r * 4 + 3];
    const run = findLongestConsecutiveRunInLine(board, rowIndices, '가로', r + 1);
    if (run) runs.push(run);
  }

  // 세로 4줄
  for (let c = 0; c < 4; c++) {
    const colIndices = [c, c + 4, c + 8, c + 12];
    const run = findLongestConsecutiveRunInLine(board, colIndices, '세로', c + 1);
    if (run) runs.push(run);
  }

  const mainScore = runs.reduce((acc, r) => acc + r.baseScore, 0);
  const goldenBonus = runs.reduce((acc, r) => acc + r.goldenBonus, 0);

  // 빙고 판정 (가로 4 + 세로 4 + 대각선 2 = 총 10줄)
  const completedBingoLines = BINGO_LINES.filter((line) =>
    line.indices.every((idx) => board[idx] !== null && board[idx] !== undefined)
  );
  const bingoCount = completedBingoLines.length;
  const bingoScore = getBingoScore(bingoCount);

  return {
    mainScore,
    goldenBonus,
    bingoScore,
    totalScore: mainScore + goldenBonus + bingoScore,
    runs,
    bingoCount,
    completedBingoLines,
  };
}

