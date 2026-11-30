// Vitest for the web app's logic: pure functions, in Node, with no DOM; the browser is e2e/'s.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    // One time zone for every run, so dates read the same on any machine; due-date.test.ts tries others.
    env: { TZ: 'UTC' },
  },
});
