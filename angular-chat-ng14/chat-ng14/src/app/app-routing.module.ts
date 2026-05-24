import { NgModule }             from '@angular/core';
import { RouterModule, Routes } from '@angular/router';

import { LandingComponent }    from './landing/landing.component';
import { ChooseComponent }     from './choose/choose.component';
import { ChatRoomComponent }   from './chat-room/chat-room.component';
import { VideoCallComponent }  from './video-call/video-call.component';

const routes: Routes = [
  { path: '',           component: LandingComponent },   // name entry screen
  { path: 'choose',    component: ChooseComponent },     // chat vs video choice
  { path: 'room/:id',  component: ChatRoomComponent },   // chat room
  { path: 'video',     component: VideoCallComponent },  // video call
  { path: '**',        redirectTo: '' },
];

@NgModule({
  imports: [RouterModule.forRoot(routes)],
  exports: [RouterModule],
})
export class AppRoutingModule {}
