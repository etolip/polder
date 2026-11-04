/**
 * Providers every TestBed gets (angular.json `test.options.providersFile`):
 * Transloco with the English catalog, so components render real texts.
 */

import type { EnvironmentProviders, Provider } from '@angular/core';

import { provideI18nTesting } from './testing/i18n-testing';

const providers: (Provider | EnvironmentProviders)[] = [provideI18nTesting()];

export default providers;
