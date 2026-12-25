import { setProviders } from '@kestrel/core';
import { createAiProvider } from './ai';
import { GoogleGmailProvider } from './google';
import { KrispApiProvider } from './krisp';
import { ClamAvScanner } from './clamav';

export * from './ai';
export * from './google';
export * from './krisp';
export * from './clamav';

/** Install the real providers (web and worker processes). Tests install mocks instead. */
export function installProviders() {
  setProviders({ ai: createAiProvider(), google: new GoogleGmailProvider(), krisp: new KrispApiProvider(), scanner: new ClamAvScanner() });
}
