import { Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, of } from 'rxjs';
import { catchError, map } from 'rxjs/operators';

import { ChatMessage, SpringPage } from '../models/chat-message.model';
import { environment } from '../../environments/environment';

@Injectable({ providedIn: 'root' })
export class ChatHistoryService {

  private readonly base = environment.apiUrl;

  constructor(private http: HttpClient) {}

  /**
   * Load paginated history for a room from MongoDB via REST.
   * GET /api/rooms/{roomId}/messages?page=0&size=50
   * Returns messages already sorted newest-first by Spring Boot,
   * so we reverse() them before displaying (oldest at top).
   */
  loadHistory(roomId: string, page = 0, size = 50): Observable<ChatMessage[]> {
    const params = new HttpParams()
      .set('page', page.toString())
      .set('size', size.toString());

    return this.http
      .get<SpringPage<ChatMessage>>(`${this.base}/rooms/${roomId}/messages`, { params })
      .pipe(
        map(res => res.content.slice().reverse()), // oldest → newest for display
        catchError(err => {
          console.error('[ChatHistoryService] Failed to load history:', err);
          return of([]); // graceful fallback — show empty, don't crash
        })
      );
  }

  /**
   * Load the next page for infinite-scroll-up (load older messages).
   */
  loadOlderMessages(roomId: string, page: number): Observable<ChatMessage[]> {
    return this.loadHistory(roomId, page, 50);
  }
}
