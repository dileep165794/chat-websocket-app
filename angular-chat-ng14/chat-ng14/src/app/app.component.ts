import { Component } from '@angular/core';

@Component({
  selector:    'app-root',
  templateUrl: './app.component.html',
  styleUrls:   ['./app.component.scss'],
})
export class AppComponent {
  // Router renders ChatRoomComponent via <router-outlet>.
  // ChatRoomComponent reads its own roomId from ActivatedRoute directly.
}
