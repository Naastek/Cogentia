export interface ImportWizardProps {
  templates: Array<{ id: string; name: string; platform: string }>;
  mappingSchema: Array<{ targetField: string; required?: boolean; sourceCandidates?: string[] }>;
  onUpload: (file: File, templateId?: string) => Promise<void>;
  onConfirm: () => Promise<void>;
}
