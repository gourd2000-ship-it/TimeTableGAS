export type Role = 'admin' | 'teacher' | 'specialist';
export interface Principal { active: boolean; roles: Role[]; classIds: string[] }
export function assertAction(user: Principal, mode: 'homeroom' | 'management', classId: string, locked: boolean) {
  if (!user.active) throw new Error('비활성 계정입니다.');
  if (mode === 'management') { if (!user.roles.includes('admin')) throw new Error('담당자 권한이 필요합니다.'); return; }
  if (!user.roles.includes('teacher') || !user.classIds.includes(classId)) throw new Error('학급 편집 권한이 없습니다.');
  if (locked) throw new Error('교담 수업은 직접 편집할 수 없습니다.');
}
export function requireAdministrator(users: Principal[]) { if (!users.some(x => x.active && x.roles.includes('admin'))) throw new Error('운영 담당자가 한 명 이상 필요합니다.'); }
