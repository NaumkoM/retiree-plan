import { beforeEach, vi } from 'vitest';

// The published tax figures follow the calendar (see governmentFigures), so every test starts on a
// fixed 2026 day. A test of another year passes the year or sets the date itself.
const pinDate = () => vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-01T12:00:00Z') });
pinDate();
beforeEach(() => { pinDate(); });
