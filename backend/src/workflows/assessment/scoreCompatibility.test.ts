import { describe, expect, it } from 'vitest';
import { withAssessmentZeroScores } from './scoreCompatibility.js';
import type { AssessmentDocument } from './sourceMapping.js';

describe('legacy assessment score compatibility', () => {
  const document: AssessmentDocument = {
    personRecordId: 'recPerson', month: '2026-09', employee: { name: '本地验收', employeeNo: '', department: '测试', position: '测试', hireDate: null },
    items: [{ recordId: 'recItem', name: '任务', dimension: '业务考核', rule: '完成项目', weight: 1, maxScore: 120, target: null, actual: null, dataScore: null, evaluationScore: null, totalScore: null, weightedScore: null, note: null }],
    finalScore: null, businessScore: null, abilityScore: null, weightTotal: 1, readyToArchive: false,
    issues: ['最终加权分数尚未生成', '“任务”尚未评分', '“任务”缺少加权分']
  };
  it('projects blank totals to zero without changing persisted snapshots', () => {
    const projected = withAssessmentZeroScores(document);
    expect(projected).toMatchObject({ finalScore: 0, readyToArchive: true, issues: [] });
    expect(projected.items[0]).toMatchObject({ totalScore: 0, weightedScore: 0, target: null, actual: null });
    expect(document.finalScore).toBeNull(); expect(document.items[0]!.totalScore).toBeNull();
  });
  it('preserves identity, weight and nonzero-score missing-weight blockers', () => {
    const projected = withAssessmentZeroScores({ ...document, items: [{ ...document.items[0]!, totalScore: 60 }], issues: [...document.issues, '权重合计不是 100%', '月度汇总缺少人员关联或员工编号，不能正式归档'] });
    expect(projected.readyToArchive).toBe(false);
    expect(projected.issues).toEqual(['“任务”缺少加权分', '权重合计不是 100%', '月度汇总缺少人员关联或员工编号，不能正式归档']);
  });
  it('does not let a zero-score item clear a same-name nonzero item blocker', () => {
    const projected = withAssessmentZeroScores({ ...document, items: [
      { ...document.items[0]!, weight: 0.5 },
      { ...document.items[0]!, recordId: 'recSecond', weight: 0.5, totalScore: 60 }
    ] });
    expect(projected.readyToArchive).toBe(false);
    expect(projected.issues).toContain('“任务”缺少加权分');
  });

  it('blocks inconsistent source weighted scores without overwriting them', () => {
    const projected = withAssessmentZeroScores({ ...document, items: [{ ...document.items[0]!, weightedScore: 12 }] });
    expect(projected.readyToArchive).toBe(false);
    expect(projected.issues).toContain('“任务”总分与加权分不一致');
    expect(projected.items[0]!.weightedScore).toBe(12);
  });

});
