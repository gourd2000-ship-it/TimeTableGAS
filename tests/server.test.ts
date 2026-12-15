import { afterEach, expect, it, vi } from 'vitest';
import { getBootstrap, getTimetable, getSheetHomeroom, saveSheetHomeroom, seedTestSource } from '../src/server/index';
afterEach(() => vi.unstubAllGlobals());
it('allows a registered teacher to read another class while hiding account data', () => {
  vi.stubGlobal('Session', { getActiveUser: () => ({ getEmail: () => 'teacher@example.test' }) });
  vi.stubGlobal('PropertiesService', { getScriptProperties: () => ({ getProperty: (key: string) => key === 'DATA_MODE' ? 'fixture' : JSON.stringify([{ email: 'teacher@example.test', role: 'teacher', classIds: ['3-1'], active: true }]) }) });
  const result = getTimetable('3-2');
  expect(result.ok).toBe(true);
  expect(JSON.stringify(result)).not.toContain('teacher@example.test');
});
it('returns no fixture data for an unidentified caller', () => {
  vi.stubGlobal('Session', { getActiveUser: () => ({ getEmail: () => '' }) });
  expect(getBootstrap().ok).toBe(false);
});
it('keeps spreadsheet writes disabled unless the test operator explicitly enables them', () => {
  vi.stubGlobal('Session', { getActiveUser: () => ({ getEmail: () => 'teacher@example.test' }) });
  vi.stubGlobal('PropertiesService', { getScriptProperties: () => ({ getProperty: (key: string) => key === 'ACCOUNTS_JSON' ? JSON.stringify([{ email: 'teacher@example.test', role: 'teacher', classIds: ['3-1'], active: true }]) : '' }) });
  expect(saveSheetHomeroom({ id: 'r', classId: '3-1', baseVersion: 0, classRevision: '', changes: [] }).ok).toBe(false);
});
it('does not access the source for an unidentified spreadsheet user', () => {
  vi.stubGlobal('Session', { getActiveUser: () => ({ getEmail: () => '' }) });
  const open = vi.fn(); vi.stubGlobal('SpreadsheetApp', { openById: open });
  expect(getSheetHomeroom('3-1').ok).toBe(false); expect(open).not.toHaveBeenCalled();
});
it('does not allow a non-administrator to seed the test spreadsheet', () => {
  vi.stubGlobal('Session', { getActiveUser: () => ({ getEmail: () => 'teacher@example.test' }) });
  vi.stubGlobal('PropertiesService', { getScriptProperties: () => ({ getProperty: () => JSON.stringify([{ email: 'teacher@example.test', role: 'teacher', classIds: ['3-1'], active: true }]) }) });
  const open = vi.fn(); vi.stubGlobal('SpreadsheetApp', { openById: open });
  expect(() => seedTestSource()).toThrow(); expect(open).not.toHaveBeenCalled();
});
