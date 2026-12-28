import { Component, OnInit, ChangeDetectionStrategy, ChangeDetectorRef } from '@angular/core';
import { Router } from '@angular/router';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../environments/environment';

@Component({
  selector:        'app-landing',
  templateUrl:     './landing.component.html',
  styleUrls:       ['./landing.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LandingComponent implements OnInit {

  username:    string  = '';
  error:       string  = '';
  checking:    boolean = false;

  constructor(
    private router: Router,
    private http:   HttpClient,
    private cdr:    ChangeDetectorRef,
  ) {}

  ngOnInit(): void {
    // If user already has a name stored, skip the landing page
    const stored = sessionStorage.getItem('chat_userId');
    if (stored) {
      this.router.navigate(['/choose']);
    }
  }

  get isValid(): boolean {
    return this.username.trim().length >= 3;
  }

  onInput(): void {
    this.error = '';
    this.cdr.markForCheck();
  }

  joinChat(): void {
    if (!this.isValid) {
      this.error = 'Name must be at least 3 characters.';
      this.cdr.markForCheck();
      return;
    }

    const name = this.username.trim().toLowerCase().replace(/\s+/g, '_');
    // The name is used in message addresses, where * ? / have special meanings
    if (!/^[a-z0-9_]{3,20}$/.test(name)) {
      this.error = 'Use only letters, numbers and _ (3-20 characters).';
      this.cdr.markForCheck();
      return;
    }
    this.checking = true;
    this.error    = '';
    this.cdr.markForCheck();

    // Check against online users via REST
    this.http.get<string[]>(`${environment.apiUrl}/rooms/general/online`)
      .subscribe({
        next: (onlineUsers: string[]) => {
          const taken = onlineUsers.map(u => u.toLowerCase()).includes(name);
          if (taken) {
            this.error    = `"${name}" is already taken. Choose a different name.`;
            this.checking = false;
            this.cdr.markForCheck();
          } else {
            // Save to sessionStorage — unique per tab
            sessionStorage.setItem('chat_userId', name);
            this.checking = false;
            this.router.navigate(['/choose']);
          }
        },
        error: () => {
          // If REST fails, still allow joining (graceful fallback)
          sessionStorage.setItem('chat_userId', name);
          this.checking = false;
          this.router.navigate(['/choose']);
        }
      });
  }

  onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') this.joinChat();
  }
}
