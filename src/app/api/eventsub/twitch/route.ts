import { handleEventSubMessage } from '@/lib/eventsub/handler'

export async function POST(request: Request): Promise<Response> {
  return handleEventSubMessage(request, new Date())
}
