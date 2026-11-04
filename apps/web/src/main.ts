/**
 * Angular bootstrap (standalone APIs).
 *
 * Application-wide providers, zoneless change detection included, live in
 * `app.config.ts` so they can be swapped per environment without touching
 * this entry point; lazy feature routes may add their own.
 */

import { bootstrapApplication } from '@angular/platform-browser';

import { AppComponent } from './app/app.component';
import { appConfig } from './app/app.config';

bootstrapApplication(AppComponent, appConfig).catch((err) => {
  console.error(err);
});
