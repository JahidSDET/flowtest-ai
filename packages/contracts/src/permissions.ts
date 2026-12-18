export const ROLES = ['OWNER', 'ADMIN', 'QA_ENGINEER', 'VIEWER'] as const;
export type Role = (typeof ROLES)[number];

/** Mirrors the "Role permissions" table in the implementation plan. */
const MATRIX = {
  'install.manage': ['OWNER'],
  'org.settings': ['OWNER', 'ADMIN'],
  'members.manage': ['OWNER', 'ADMIN'],
  'projects.write': ['OWNER', 'ADMIN', 'QA_ENGINEER'],
  'projects.archive': ['OWNER', 'ADMIN'],
  'projects.video': ['OWNER', 'ADMIN'],
  'projects.delete': ['OWNER', 'ADMIN'],
  'environments.manage': ['OWNER', 'ADMIN', 'QA_ENGINEER'],
  'secrets.view': ['OWNER', 'ADMIN'],
  'tests.write': ['OWNER', 'ADMIN', 'QA_ENGINEER'],
  'tests.export': ['OWNER', 'ADMIN', 'QA_ENGINEER', 'VIEWER'],
  'runs.start': ['OWNER', 'ADMIN', 'QA_ENGINEER'],
  'content.read': ['OWNER', 'ADMIN', 'QA_ENGINEER', 'VIEWER'],
  'audit.view': ['OWNER', 'ADMIN'],
  'git.manage': ['OWNER', 'ADMIN'],
  'git.push': ['OWNER', 'ADMIN', 'QA_ENGINEER'],
  /** Writing, testing and publishing custom steps and checks: their code runs on the worker. */
  'custom.manage': ['OWNER', 'ADMIN'],
} as const satisfies Record<string, readonly Role[]>;

export type Action = keyof typeof MATRIX;
export const ACTIONS = Object.keys(MATRIX) as Action[];

export function can(role: Role, action: Action): boolean {
  return (MATRIX[action] as readonly Role[]).includes(role);
}

/**
 * Who may change whom. Owners can do anything. Admins can manage non-Owners and
 * can never create an Owner. Everyone else cannot manage members.
 */
export function canChangeMemberRole(actor: Role, current: Role, next: Role): boolean {
  if (!can(actor, 'members.manage')) return false;
  if (actor === 'OWNER') return true;
  return current !== 'OWNER' && next !== 'OWNER';
}

export function canRemoveMember(actor: Role, target: Role): boolean {
  if (!can(actor, 'members.manage')) return false;
  return actor === 'OWNER' || target !== 'OWNER';
}

export function canInviteRole(actor: Role, invited: Role): boolean {
  if (!can(actor, 'members.manage')) return false;
  return actor === 'OWNER' || invited !== 'OWNER';
}

export const ROLE_LABELS: Record<Role, string> = {
  OWNER: 'Owner',
  ADMIN: 'Admin',
  QA_ENGINEER: 'QA Engineer',
  VIEWER: 'Viewer',
};
