export type WarningCode =
  | 'NO_SOURCES'
  | 'INVALID_CITATIONS'
  | 'INVALID_SOURCE_REFERENCE'
  | 'UNSUPPORTED_DETAIL'
  | 'POSSIBLE_COMMITMENT'
  | 'POSSIBLE_INJECTION'
  | 'ANSWERABILITY_ADJUSTED'
  | 'CONFLICTING_SOURCES'
  | 'INDEX_INCOMPLETE'
  | 'OUTPUT_TRUNCATED';

export interface AnalysisWarning {
  code: WarningCode;
  severity: 'info' | 'warning';
  message: string;
}
