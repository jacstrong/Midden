/**
 * Starting points for written report sections. The prompt is shown as the editor's
 * placeholder rather than inserted as text, so an untouched template leaves nothing behind.
 */
export interface ReportTemplate {
  id: string;
  title: string;
  prompt: string;
}

export const REPORT_TEMPLATES: readonly ReportTemplate[] = [
  {
    id: 'scope',
    title: 'Scope',
    prompt:
      'What was in scope for the investigation: networks, systems, accounts, time window. Note anything explicitly out of scope and why.',
  },
  {
    id: 'narrative',
    title: 'Timeline narrative',
    prompt:
      'Tell the story of the intrusion in plain language, phase by phase: initial access, what the actor did next, and how it was detected.',
  },
  {
    id: 'root-cause',
    title: 'Root cause',
    prompt:
      'How the actor got in and which weakness made it possible. Separate what is confirmed from what is assessed.',
  },
  {
    id: 'containment',
    title: 'Containment',
    prompt: 'Actions taken to stop the spread, when they were taken, and by whom.',
  },
  {
    id: 'eradication',
    title: 'Eradication & recovery',
    prompt:
      'How persistence and tooling were removed, how systems were restored, and how restoration was verified.',
  },
  {
    id: 'impact',
    title: 'Impact',
    prompt:
      'What was affected: data accessed or taken, service disruption, accounts compromised, regulatory or reporting obligations.',
  },
  {
    id: 'recommendations',
    title: 'Recommendations',
    prompt: 'Prioritised changes that would prevent or detect a repeat. Name an owner for each.',
  },
  {
    id: 'lessons',
    title: 'Lessons learned',
    prompt: 'What went well in the response, what slowed it down, and what to change next time.',
  },
];

const BY_ID = new Map(REPORT_TEMPLATES.map((t) => [t.id, t]));

export const reportTemplate = (id: string): ReportTemplate | undefined => BY_ID.get(id);
