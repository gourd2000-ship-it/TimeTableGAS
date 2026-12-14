// In-memory model for tests. Real Drive ACL and inherited permissions are not represented here.
export interface PublicationModel { link: string; published: Map<string, string>; parentPrivate: boolean; allowlisted: boolean; revokeOk: boolean }
export async function publish(store: PublicationModel, key: string, file: string) {
  if (!store.parentPrivate || !store.allowlisted || !key || !file) throw new Error('공유 범위 또는 게시 대상을 확인하세요.');
  const existing = store.published.get(key);
  if (existing && existing !== file) throw new Error('같은 게시 작업에 다른 파일을 지정할 수 없습니다.');
  store.published.set(key, file); store.link = file;
  return { file, status: store.revokeOk ? 'published' as const : 'revoke-required' as const };
}
