import type { LiveEvent } from '@/domain/models'
import type { LiveEvents } from '@/domain/repositories'

/** One EventSource per subscriber on /api/events; the browser reconnects by itself. */
export class EventSourceLiveEvents implements LiveEvents {
  /** Same origin: the sign-in cookie goes along. */
  private readonly url = '/api/events'
  subscribe(onEvent: (e: LiveEvent) => void, onStatus?: (connected: boolean) => void) {
    const es = new EventSource(this.url)
    es.onmessage = (m) => {
      try {
        onEvent(JSON.parse(m.data) as LiveEvent)
      } catch {
        // ignore malformed frames
      }
    }
    es.onopen = () => onStatus?.(true)
    es.onerror = () => onStatus?.(false)
    return () => es.close()
  }
}

/** In-memory events for tests and local mode. */
export class LocalLiveEvents implements LiveEvents {
  private readonly subs = new Set<(e: LiveEvent) => void>()
  subscribe(onEvent: (e: LiveEvent) => void, onStatus?: (connected: boolean) => void) {
    this.subs.add(onEvent)
    onStatus?.(true)
    return () => void this.subs.delete(onEvent)
  }
  emit(e: LiveEvent) {
    for (const s of this.subs) s(e)
  }
}
