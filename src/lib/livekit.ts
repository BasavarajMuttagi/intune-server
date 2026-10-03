import { AccessToken, RoomServiceClient } from 'livekit-server-sdk'
import { RoomAgentDispatch, RoomConfiguration } from '@livekit/protocol'
import { serializeSessionMetadata, dispatchVoiceSession } from '@mastra/livekit'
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
  agentName?: string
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
    canUpdateOwnMetadata: true,
    roomAdmin: params.isAgent ?? false,
  })

  if (!params.isAgent) {
    const agentName = params.agentName || 'interview-agent'
    at.roomConfig = new RoomConfiguration({
      agents: [
        new RoomAgentDispatch({
          agentName,
          metadata: serializeSessionMetadata({
            agentId: 'interviewer',
            threadId: params.roomName,
            resourceId: params.participantIdentity,
            requestContext: params.metadata,
          }),
        }),
      ],
    })
  }

  return await at.toJwt()
}

/**
 * Explicitly dispatch a Mastra agent into the LiveKit room
 */
export async function dispatchAgentToRoom(params: {
  roomName: string
  agentName?: string
  agentId?: string
  resourceId?: string
  requestContext?: Record<string, unknown>
}) {
  try {
    const dispatch = await dispatchVoiceSession({
      roomName: params.roomName,
      agentName: params.agentName || 'interview-agent',
      metadata: {
        agentId: params.agentId || 'interviewer',
        threadId: params.roomName,
        resourceId: params.resourceId,
        requestContext: params.requestContext,
      },
    })
    return dispatch
  } catch (error: any) {
    console.warn(`[LiveKit] Agent dispatch warning for ${params.roomName}:`, error?.message || error)
    return null
  }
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

