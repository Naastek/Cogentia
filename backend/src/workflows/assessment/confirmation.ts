import { createHash } from 'node:crypto';
import type { AssessmentDocument, AssessmentItem } from './sourceMapping.js';
import { withAssessmentZeroScores } from './scoreCompatibility.js';

// The token represents what the employee is asked to sign. Source record IDs,
// API ordering, sync timestamps, integration revisions and print CSS are not content.
function printableItem(item: AssessmentItem) {
  return {
    dimension: item.dimension, name: item.name, rule: item.rule,
    maxScore: item.maxScore, weight: item.weight, target: item.target,
    actual: item.actual, dataScore: item.dataScore,
    evaluationScore: item.evaluationScore, totalScore: item.totalScore,
    weightedScore: item.weightedScore, note: item.note, output: item.output ?? null
  };
}

export function assessmentContentFingerprint(source: AssessmentDocument): string {
  const doc = withAssessmentZeroScores(source);
  const items = doc.items.map(printableItem).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  const content = {
    month: doc.month,
    employee: { name: doc.employee.name, employeeNo: doc.employee.employeeNo, department: doc.employee.department, position: doc.employee.position, hireDate: doc.employee.hireDate },
    items,
    finalScore: doc.finalScore, businessScore: doc.businessScore,
    abilityScore: doc.abilityScore, weightTotal: doc.weightTotal
  };
  return createHash('sha256').update(JSON.stringify(content)).digest('hex');
}

export function assessmentContentVersion(revision: number, fingerprint: string): string {
  return `v${revision}-${fingerprint}`;
}
