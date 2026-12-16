import { describe, expect, it } from 'vitest';
import {
  ACTIONS,
  ROLES,
  can,
  canChangeMemberRole,
  canInviteRole,
  canRemoveMember,
} from './permissions.js';

describe('permission matrix', () => {
  it('owners can do everything', () => {
    for (const a of ACTIONS) expect(can('OWNER', a)).toBe(true);
  });
  it('viewers can only read and export', () => {
    expect(ACTIONS.filter((a) => can('VIEWER', a)).sort()).toEqual([
      'content.read',
      'tests.export',
    ]);
  });
  it('QA engineers write tests and projects but cannot archive, see secrets or manage members', () => {
    expect(can('QA_ENGINEER', 'tests.write')).toBe(true);
    expect(can('QA_ENGINEER', 'projects.write')).toBe(true);
    expect(can('QA_ENGINEER', 'projects.archive')).toBe(false);
    expect(can('QA_ENGINEER', 'projects.delete')).toBe(false);
    expect(can('ADMIN', 'projects.delete')).toBe(true);
    expect(can('QA_ENGINEER', 'secrets.view')).toBe(false);
    expect(can('QA_ENGINEER', 'members.manage')).toBe(false);
  });
  it('only owners manage the install', () => {
    expect(ROLES.filter((r) => can(r, 'install.manage'))).toEqual(['OWNER']);
  });
  it('admins cannot touch owners or create owners', () => {
    expect(canChangeMemberRole('ADMIN', 'OWNER', 'VIEWER')).toBe(false);
    expect(canChangeMemberRole('ADMIN', 'VIEWER', 'OWNER')).toBe(false);
    expect(canChangeMemberRole('ADMIN', 'VIEWER', 'QA_ENGINEER')).toBe(true);
    expect(canRemoveMember('ADMIN', 'OWNER')).toBe(false);
    expect(canRemoveMember('ADMIN', 'VIEWER')).toBe(true);
    expect(canInviteRole('ADMIN', 'OWNER')).toBe(false);
    expect(canInviteRole('OWNER', 'OWNER')).toBe(true);
  });
  it('non-managers cannot manage anyone', () => {
    expect(canChangeMemberRole('QA_ENGINEER', 'VIEWER', 'ADMIN')).toBe(false);
    expect(canRemoveMember('VIEWER', 'VIEWER')).toBe(false);
    expect(canInviteRole('QA_ENGINEER', 'VIEWER')).toBe(false);
  });
});
