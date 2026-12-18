import { NextRequest, NextResponse } from 'next/server';
import { getMafiaRoomAction, getOpenMafiaRoomsAction } from '@/app/mafia_actions';
import { getIslandRoomAction } from '@/app/island_actions';
import { getAuctionRoomAction } from '@/app/auction_actions';
import { getStreamsRoomAction } from '@/app/streams_actions';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const game = searchParams.get('game');
  const code = searchParams.get('code') || '';
  const playerId = searchParams.get('playerId') || undefined;

  const noStoreHeaders = {
    'Cache-Control': 'no-store, no-cache, must-revalidate',
  };

  try {
    switch (game) {
      case 'mafia': {
        if (!code) {
          return NextResponse.json({ success: false, error: 'Missing code' }, { status: 400, headers: noStoreHeaders });
        }
        const res = await getMafiaRoomAction(code, playerId);
        return NextResponse.json(res, { headers: noStoreHeaders });
      }
      case 'mafia_open': {
        const res = await getOpenMafiaRoomsAction();
        return NextResponse.json(res, { headers: noStoreHeaders });
      }
      case 'island': {
        if (!code) {
          return NextResponse.json({ success: false, error: 'Missing code' }, { status: 400, headers: noStoreHeaders });
        }
        const res = await getIslandRoomAction(code, playerId);
        return NextResponse.json(res, { headers: noStoreHeaders });
      }
      case 'auction': {
        if (!code) {
          return NextResponse.json({ success: false, error: 'Missing code' }, { status: 400, headers: noStoreHeaders });
        }
        const res = await getAuctionRoomAction(code);
        return NextResponse.json(res, { headers: noStoreHeaders });
      }
      case 'streams': {
        if (!code) {
          return NextResponse.json({ success: false, error: 'Missing code' }, { status: 400, headers: noStoreHeaders });
        }
        const res = await getStreamsRoomAction(code);
        return NextResponse.json(res, { headers: noStoreHeaders });
      }
      default:
        return NextResponse.json({ success: false, error: 'Unknown game' }, { status: 400, headers: noStoreHeaders });
    }
  } catch (e) {
    console.error('game-poll route error:', e);
    return NextResponse.json({ success: false, error: 'Polling error' }, { status: 500, headers: noStoreHeaders });
  }
}
