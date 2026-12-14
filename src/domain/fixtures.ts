import sample from './sample.json';
export function createFixture() { return JSON.parse(JSON.stringify(sample)) as typeof sample; }
export function createExtraFixtures() {
  return {
    classes26: Array.from({ length: 26 }, (_, i) => ({ id: `class-${i + 1}`, name: `${Math.floor(i / 5) + 1}-${i % 5 + 1}` })),
    sameNameTeachers: [{ id: 't1', name: '김교사' }, { id: 't2', name: '김교사' }],
    jointLesson: { classes: ['3-1', '3-2'], teachers: ['t1', 't2'] },
    invalidBell: { start: 600, end: 590 },
    sixPeriods: Array.from({ length: 5 }, (_, day) => Array.from({ length: 6 }, (_, i) => ({ day, period: i + 1 }))).flat()
  };
}
