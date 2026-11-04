/**
 * Lazy routes for the chat page (`/`). Mounted from app.routes.ts.
 *
 * The route-level providers give the chat page its ngx-markdown setup
 * (marked + highlight.js, see app.highlight.ts), so none of it ships in the
 * initial bundle.
 */

import type { Routes } from '@angular/router';

import { provideChatMarkdown } from '../../app.highlight';
import { ChatPageComponent } from './chat.component';

export const CHAT_ROUTES: Routes = [
  {
    path: '',
    component: ChatPageComponent,
    providers: [provideChatMarkdown()],
  },
];
