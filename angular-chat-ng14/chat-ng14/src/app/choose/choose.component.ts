import { Component, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { Router } from '@angular/router';
import { ChatService } from '../services/chat.service';

@Component({
  selector:        'app-choose',
  templateUrl:     './choose.component.html',
  styleUrls:       ['./choose.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChooseComponent implements OnInit {

  username: string = '';

  constructor(private router: Router, private chat: ChatService) {}

  ngOnInit(): void {
    const stored = sessionStorage.getItem('chat_userId');
    if (!stored) {
      // No name set — send back to landing
      this.router.navigate(['/']);
      return;
    }
    this.username = stored;
  }

  goToChat(): void {
    this.router.navigate(['/room/general']);
  }

  goToVideo(): void {
    this.router.navigate(['/video']);
  }

  logout(): void {
    this.chat.reset();   // close the socket opened under the old name
    sessionStorage.removeItem('chat_userId');
    this.router.navigate(['/']);
  }
}
