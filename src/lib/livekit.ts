import { AccessToken, RoomServiceClient } from 'livekit-server-sdk'
import 'dotenv/config'

const livekitHost = process.env.LIVEKIT_URL!
const apiKey = process.env.LIVEKIT_API_KEY!
const apiSecret = process.env.LIVEKIT_API_SECRET!

// Convert ws:// or wss:// to http:// or https:// for RoomServiceClient if needed
const httpHost = livekitHost.replace('ws://', 'http://').replace('wss://', 'https://')

export const roomServiceClient = new RoomServiceClient(httpHost, apiKey, apiSecret)

/**
 * Creates an authorized LiveKit participant token for the candidate or agent
 */
export async function createLiveKitToken(params: {
  roomName: string
  participantIdentity: string
  participantName?: string
  metadata?: Record<string, unknown>
  isAgent?: boolean
}): Promise<string> {
  const at = new AccessToken(apiKey, apiSecret, {
    identity: params.participantIdentity,
    name: params.participantName || params.participantIdentity,
    metadata: params.metadata ? JSON.stringify(params.metadata) : undefined,
    ttl: '2h',
  })

  at.addGrant({
    roomJoin: true,
    room: params.roomName,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
    roomAdmin: params.isAgent ?? false,
  })

  return await at.toJwt()
}

/**
 * Ensures a LiveKit room exists with metadata
 */
export async function createLiveKitRoom(roomName: string, metadata?: Record<string, unknown>) {
  try {
    const room = await roomServiceClient.createRoom({
      name: roomName,
      emptyTimeout: 10 * 60, // 10 minutes timeout
      maxParticipants: 4,
      metadata: metadata ? JSON.stringify(metadata) : undefined,
    })
    return room
  } catch (error: any) {
    // Return room handle if already exists
    return { name: roomName }
  }
}

/**
 * Tears down a LiveKit room
 */
export async function deleteLiveKitRoom(roomName: string) {
  try {
    await roomServiceClient.deleteRoom(roomName)
  } catch (error: any) {
    console.warn(`[LiveKit] Room cleanup ${roomName}:`, error?.message || error)
  }
}
