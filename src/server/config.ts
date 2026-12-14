export interface Environment { testSource?: string; prodSource?: string; testFolder?: string; prodFolder?: string }
export function validateEnvironment(config: Environment): asserts config is Required<Environment> {
  const values = [config.testSource, config.prodSource, config.testFolder, config.prodFolder];
  if (values.some(value => !value?.trim())) throw new Error('시험 및 운영 환경의 파일과 폴더 설정이 필요합니다.');
  if (new Set(values.map(value => value!.trim())).size !== values.length) throw new Error('시험과 운영 환경의 파일 및 폴더는 서로 달라야 합니다.');
}
