interface Named { id: string; name: string }
interface Data { lessons: { id: string; subjectId: string }[]; subjects: Named[]; classes: Named[]; teachers: Named[]; lessonClasses: { lessonId: string; classId: string }[]; lessonTeachers: { lessonId: string; teacherId: string }[] }
function index<T extends { id: string }>(items: T[]) {
  const map = new Map<string, T>(); for (const item of items) { if (!item.id || map.has(item.id)) throw new Error('중복되거나 비어 있는 ID입니다.'); map.set(item.id, item); } return map;
}
export function assembleLessons(data: Data) {
  const lessons = index(data.lessons), subjects = index(data.subjects), classes = index(data.classes), teachers = index(data.teachers);
  const classLinks = new Map<string, Named[]>(), teacherLinks = new Map<string, Named[]>(); const seen = new Set<string>();
  for (const row of data.lessonClasses) {
    const key = JSON.stringify(['class', row.lessonId, row.classId]);
    if (seen.has(key) || !lessons.has(row.lessonId) || !classes.has(row.classId)) throw new Error('학급 연결이 중복되었거나 대상이 없습니다.');
    seen.add(key); classLinks.set(row.lessonId, [...(classLinks.get(row.lessonId) ?? []), classes.get(row.classId)!]);
  }
  for (const row of data.lessonTeachers) {
    const key = JSON.stringify(['teacher', row.lessonId, row.teacherId]);
    if (seen.has(key) || !lessons.has(row.lessonId) || !teachers.has(row.teacherId)) throw new Error('교사 연결이 중복되었거나 대상이 없습니다.');
    seen.add(key); teacherLinks.set(row.lessonId, [...(teacherLinks.get(row.lessonId) ?? []), teachers.get(row.teacherId)!]);
  }
  return data.lessons.map(lesson => {
    const subject = subjects.get(lesson.subjectId); const cs = classLinks.get(lesson.id) ?? []; const ts = teacherLinks.get(lesson.id) ?? [];
    if (!subject || !cs.length || !ts.length) throw new Error('수업의 과목, 학급 또는 교사가 없습니다.');
    return { ...lesson, subject, classes: cs, teachers: ts };
  });
}
