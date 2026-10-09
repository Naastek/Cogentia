import type { AssessmentDocument } from './sourceMapping.js';

/** Read compatibility for snapshots created before blank totals meant zero. Never rewrites exports. */
export function withAssessmentZeroScores(document: AssessmentDocument): AssessmentDocument {
  const resolvedIssues = new Set<string>(['最终加权分数尚未生成']);
  const items = document.items.map((item) => {
    const totalScore = item.totalScore ?? 0;
    resolvedIssues.add(`“${item.name}”尚未评分`);
    return { ...item, totalScore, weightedScore: item.weightedScore ?? (totalScore === 0 ? 0 : null) };
  });
  for (const item of items) {
    if (items.every(other => other.name !== item.name || other.weight <= 0 || other.weightedScore !== null)) {
      resolvedIssues.add(`“${item.name}”缺少加权分`);
    }
  }
  const issues = document.issues.filter((issue) => !resolvedIssues.has(issue));
  for (const item of items) {
    if (item.totalScore === 0 && item.weightedScore !== null && item.weightedScore !== 0) {
      const conflict = `“${item.name}”总分与加权分不一致`;
      if (!issues.includes(conflict)) issues.push(conflict);
    }
    const issue = `“${item.name}”缺少加权分`;
    if (item.weight > 0 && item.weightedScore === null && !issues.includes(issue)) issues.push(issue);
  }
  return { ...document, items, finalScore: document.finalScore ?? 0, issues, readyToArchive: issues.length === 0 };
}

/** Current open documents retain unknown scores and cannot archive unfinished scoring. */
export function withAssessmentMissingScores(document: AssessmentDocument): AssessmentDocument {
  const issues = [...document.issues];
  const add = (issue: string) => { if (!issues.includes(issue)) issues.push(issue); };
  if (document.finalScore === null) add('最终加权分数尚未生成');
  for (const item of document.items) {
    if (item.weight > 0 && item.totalScore === null) add(`“${item.name}”尚未评分`);
    if (item.weight > 0 && item.weightedScore === null) add(`“${item.name}”缺少加权分`);
  }
  return { ...document, issues, readyToArchive: issues.length === 0 };
}
