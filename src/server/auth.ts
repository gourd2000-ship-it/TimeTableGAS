export interface Account { email: string; role: 'admin' | 'teacher' | 'specialist'; roles?: ('admin' | 'teacher' | 'specialist')[]; classIds: string[]; active: boolean }
export function authorize(email: string, users: Account[]): Account {
  const normalized = email.trim().toLowerCase();
  const user = normalized && users.find(x => x.active && x.email.trim().toLowerCase() === normalized);
  if (!user) throw new Error('등록된 계정을 확인할 수 없습니다.');
  return user;
}
