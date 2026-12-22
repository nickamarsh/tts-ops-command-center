// Default brands and first-run demo tasks for the task tracker.
// Brands are only seeded when the database is first created. After that the brands table is the
// source of truth and is edited through PATCH /api/brands (or the settings panel).

export type BrandSeed = {
  id: string; name: string; status: 'active' | 'paused' | 'churned'; is_internal?: boolean;
  contacts?: string; slack_channels?: string; aliases?: string; notes?: string;
};

export const DEFAULT_BRANDS: BrandSeed[] = [
  { id: '1st-phorm', name: '1st Phorm', status: 'active', aliases: 'first phorm' },
  { id: 'alpha-lion', name: 'Alpha Lion', status: 'active' },
  { id: 'every-man-jack', name: 'Every Man Jack', status: 'active', aliases: 'emj' },
  { id: 'ritual', name: 'Ritual', status: 'active' },
  {
    id: 'hint', name: 'Hint', status: 'active', aliases: 'hint water',
    contacts: 'Bonnie Opdyke, Jamie Gasparella', slack_channels: '#ctc_hint, #internal_hint',
    notes: 'Hint Water. Launched Dec 2026.',
  },
  {
    id: 'internal-admin', name: 'Internal/Admin', status: 'active', is_internal: true,
    aliases: 'internal, admin, ctc, tbar, ctc / tbar',
    notes: 'Strategist channel, team admin, tools, accounts. Fallback for unknown or churned brands sent through the API.',
  },
  { id: 'dole', name: 'Dole', status: 'paused' },
  { id: 'biotrust', name: 'BioTRUST', status: 'churned', aliases: 'bio trust' },
];

type SeedInput = Record<string, unknown>;
export type SeedTarget = { createTask(input: SeedInput): { task: { id: number } | null } };

/** Demo tasks from the original brief. Only runs on a brand-new database. */
export function seedTasks(target: SeedTarget, today: string) {
  const make = (input: SeedInput) => target.createTask(input).task!.id;

  const hintLaunch = make({
    type: 'initiative', title: 'Hint December launch', brand: 'Hint', source: 'manual',
    notes: 'Hint Water launched Dec 2026. Client contacts: Bonnie Opdyke, Jamie Gasparella. Slack: #ctc_hint (client), #internal_hint (internal).',
  });
  make({
    title: 'Reply to Bonnie: where to put ~$10K extra December budget and whether to test ad spend',
    brand: 'Hint', priority: 'High', due: today, source: 'slack:#ctc_hint', initiative_id: hintLaunch,
    notes: 'Bonnie Opdyke asked where the ~$10K of extra December budget should go and whether to test ad spend. Amount is approximate.',
  });
  make({
    title: 'Confirm the contest accrual in December (possible 12/28 start)',
    brand: 'Hint', priority: 'High', source: 'manual', initiative_id: hintLaunch,
    notes: 'Start date not confirmed: possibly 12/28.',
  });
  make({
    title: 'Answer Bonnie\u2019s questions on creator quality, approval criteria and pacing against 300\u2013400 samples a month',
    brand: 'Hint', priority: 'Med', source: 'slack:#ctc_hint', initiative_id: hintLaunch,
    notes: 'Bonnie Opdyke asked about creator quality, approval criteria, and pacing against 300\u2013400 samples a month.',
  });

  make({
    title: 'Confirm retainer draft-approval process and update the creative brief',
    brand: 'Ritual', priority: 'Med', source: 'manual', notes: 'Contact: Fiona.',
  });
  make({
    title: 'Pay out creators as funds land in Cruva',
    brand: 'Ritual', priority: 'Med', status: 'Pending', waiting_on: 'Client deposit', source: 'manual',
    notes: 'Pay out as funds land in Cruva. Waiting on the client deposit.',
  });

  make({ title: 'Change the Harry Potter ROAS target back to 3', brand: 'Every Man Jack', priority: 'Med', source: 'manual' });
  make({ title: 'Apply the cologne brief changes', brand: 'Every Man Jack', priority: 'Med', source: 'manual' });

  make({
    title: 'Answer the question on the sampling cap (3,000 products a month)',
    brand: '1st Phorm', priority: 'Med', source: 'manual',
  });

  make({
    title: 'Get an extension on the contest payout',
    brand: 'Alpha Lion', priority: 'Med', status: 'Pending', waiting_on: 'Euka', source: 'manual',
  });

  make({
    title: 'Move TikTok logins to the 1Password vault',
    brand: 'Internal/Admin', priority: 'Med', status: 'Complete', source: 'manual',
  });
}
