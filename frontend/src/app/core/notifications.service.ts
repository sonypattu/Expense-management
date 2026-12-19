import { HttpClient } from '@angular/common/http';
import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export interface AppNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  link: string | null;
  read: boolean;
  createdAt: string;
}

/**
 * In-app notifications. Polls every minute while the app is open and visible
 * (WebSocket push replaces polling in a later milestone).
 */
@Injectable({ providedIn: 'root' })
export class NotificationsService {
  private readonly http = inject(HttpClient);
  readonly items = signal<AppNotification[]>([]);
  readonly unread = signal(0);
  private timer: ReturnType<typeof setInterval> | null = null;

  start(destroyRef: DestroyRef, intervalMs = 60_000) {
    void this.refresh();
    this.stop();
    this.timer = setInterval(() => {
      if (document.visibilityState === 'visible') void this.refresh();
    }, intervalMs);
    destroyRef.onDestroy(() => this.stop());
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async refresh() {
    try {
      const res = await firstValueFrom(this.http.get<{ unread: number; items: AppNotification[] }>('/api/v1/notifications'));
      this.items.set(res.items);
      this.unread.set(res.unread);
    } catch {
      /* keep the last known list */
    }
  }

  async markRead(n: AppNotification) {
    if (n.read) return;
    this.items.update((list) => list.map((x) => (x.id === n.id ? { ...x, read: true } : x)));
    this.unread.update((u) => Math.max(0, u - 1));
    try {
      await firstValueFrom(this.http.post(`/api/v1/notifications/${n.id}/read`, {}));
    } catch {
      /* the next refresh corrects the count */
    }
  }

  async markAllRead() {
    this.items.update((list) => list.map((x) => ({ ...x, read: true })));
    this.unread.set(0);
    try {
      await firstValueFrom(this.http.post('/api/v1/notifications/read-all', {}));
    } catch {
      /* the next refresh corrects the count */
    }
  }
}
